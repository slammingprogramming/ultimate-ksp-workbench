// SPDX-License-Identifier: AGPL-3.0-or-later
/* Aircraft tab: import a .craft (plane, spaceplane, propeller or rotor craft) and see how it flies on a body with air: the angle of attack and thrust it needs
 * to cruise at an altitude and speed, its slowest and fastest level speed and climb rate at each altitude, the service ceiling, the take-off roll, the cruise
 * range, the ascent to orbit with staging, an unpowered entry, the approach and landing, sideways stability, and the same on every other world with an atmosphere. Uses js/aero.js (the game's own lift, drag, thrust and intake rules). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Data = window.KSPData;
  const Craft = window.KSPCraft;
  const Aero = window.KSPAero;
  const Sim = window.KSPFlightSim;
  const Th = window.KSPThermal;
  const Rb = window.KSPRobotics;
  const h = App.h;

  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const select = (options, value, onChange, label) => {
    const s = h('select', { 'aria-label': label || 'choice' }, options.map((o) => h('option', { value: o[0], text: o[1] })));
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const num = (value, onChange, o) => {
    const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: 'any', size: (o && o.size) || 6, 'aria-label': (o && o.label) || 'number', placeholder: (o && o.placeholder) || '' });
    i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); });
    return i;
  };
  const f1 = (x) => (isFinite(x) ? x.toFixed(1) : '–');
  const f0 = (x) => (isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');
  const km = (x) => (x / 1000).toFixed(x < 10000 ? 1 : 0) + ' km';

  const SVGNS = 'http://www.w3.org/2000/svg';
  /** Altitude (km) and speed (m/s) against time, as two lines in one SVG. */
  function flightChart(samples) {
    const W = 640, H = 220, L = 46, Rr = 52, T = 12, B = 26;
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Altitude and speed against time'); svg.style.width = '100%'; svg.style.maxWidth = '700px';
    const mk = (n, a, txt) => { const e = document.createElementNS(SVGNS, n); for (const k of Object.keys(a)) e.setAttribute(k, a[k]); if (txt !== undefined) e.textContent = txt; svg.appendChild(e); return e; };
    const tMax = Math.max(1, samples[samples.length - 1].t), aMax = Math.max(1, ...samples.map((s) => s.alt)) / 1000, vMax = Math.max(1, ...samples.map((s) => s.vi));
    const x = (t) => L + ((W - L - Rr) * t) / tMax, ya = (a) => H - B - ((H - T - B) * a) / aMax, yv = (v) => H - B - ((H - T - B) * v) / vMax;
    mk('line', { x1: L, y1: H - B, x2: W - Rr, y2: H - B, stroke: 'currentColor', 'stroke-opacity': 0.4 });
    mk('line', { x1: L, y1: T, x2: L, y2: H - B, stroke: 'currentColor', 'stroke-opacity': 0.4 });
    mk('line', { x1: W - Rr, y1: T, x2: W - Rr, y2: H - B, stroke: 'currentColor', 'stroke-opacity': 0.4 });
    mk('polyline', { points: samples.map((s) => x(s.t).toFixed(1) + ',' + ya(s.alt / 1000).toFixed(1)).join(' '), fill: 'none', stroke: '#3b82f6', 'stroke-width': 2 });
    mk('polyline', { points: samples.map((s) => x(s.t).toFixed(1) + ',' + yv(s.vi).toFixed(1)).join(' '), fill: 'none', stroke: '#e07b20', 'stroke-width': 2 });
    mk('text', { x: L - 4, y: T + 8, 'text-anchor': 'end', 'font-size': 11, fill: '#3b82f6' }, aMax.toFixed(0) + ' km');
    mk('text', { x: W - Rr + 4, y: T + 8, 'font-size': 11, fill: '#e07b20' }, Math.round(vMax) + ' m/s');
    mk('text', { x: L, y: H - 8, 'font-size': 11, fill: 'currentColor' }, '0 s');
    mk('text', { x: W - Rr, y: H - 8, 'text-anchor': 'end', 'font-size': 11, fill: 'currentColor' }, Math.round(tMax) + ' s');
    mk('text', { x: (L + W - Rr) / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor' }, 'blue: altitude   orange: speed (inertial)');
    return svg;
  }

  const airBodies = () => App.world.bodies.filter((b) => window.KSPReentry.hasAtmosphere(b.id) && !b.gas);

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const status = h('div', { class: 'status' });
    const F = () => App.state.flight;
    const cache = { model: null, key: '' };
    const changed = () => { App.saveState(); render(); };

    function addFiles(files) {
      const jobs = Array.from(files).filter((f) => /\.craft$/i.test(f.name)).map((f) => f.text().then((t) => ({ name: f.name.replace(/\.craft$/i, ''), text: t })));
      if (!jobs.length) { status.className = 'status bad'; status.textContent = 'Pick one or more .craft files (KSP/saves/<save>/Ships/SPH or VAB).'; return; }
      Promise.all(jobs).then((list) => {
        for (const j of list) {
          const c = Craft.parseCraft(j.text);
          if (!c.parts.length) continue;
          F().crafts.push({ id: F().nextId++, name: c.name && !/^#autoLOC/.test(c.name) ? c.name : j.name, text: j.text, flipUp: false });
          F().sel = F().crafts.length - 1;
        }
        if (F().crafts.length > 8) F().crafts = F().crafts.slice(-8);
        F().sel = Math.min(F().sel, F().crafts.length - 1);
        status.className = 'status ok'; status.textContent = list.length + ' craft file(s) read.';
        changed();
      }, () => { status.className = 'status bad'; status.textContent = 'Could not read those files.'; });
    }

    function modelOf(entry) {
      const key = entry.id + '|' + entry.flipUp + '|' + F().fuel + '|' + F().mode + '|' + F().gear + '|' + (F().rpm || '') + '|' + (F().blade === null || F().blade === undefined ? '' : F().blade) + '|' + F().bladeMode;
      if (cache.key === key) return cache.model;
      const craft = Craft.parseCraft(entry.text);
      const o = { fuel: F().fuel, mode: F().mode, gear: F().gear };
      if (F().rpm) o.rpm = F().rpm;
      if (F().blade !== null && F().blade !== undefined) o.blade = F().blade; else if (F().bladeMode !== 'saved') o.blade = 'auto';
      if (entry.flipUp) { const ax = Aero.orientation(craft, {}); o.forward = ax.f; o.up = ax.u.map((x) => -x); }
      const model = Aero.build(craft, o);
      cache.model = model; cache.key = key;
      return model;
    }

    function render() {
      const s = F();
      const entry = s.crafts[s.sel] || null;
      const bodies = airBodies();
      if (!bodies.find((b) => b.id === s.body)) s.body = bodies.length ? bodies[0].id : 'Kerbin';
      const body = App.world.index.get(s.body);
      const file = h('input', { type: 'file', multiple: true, accept: '.craft', 'aria-label': 'KSP craft file for flight', class: 'visually-hidden' });
      file.addEventListener('change', () => { addFiles(file.files); file.value = ''; });
      const parts = [
        h('div', { class: 'card' }, h('h3', {}, 'Aircraft'),
          h('p', { class: 'hint' }, 'Import a plane, spaceplane or rotor craft (.craft from Ships/SPH or Ships/VAB). Lift, drag, jet thrust and air intake follow the rules read from the game; most figures are steady states (trim, envelope, climb, range, take-off); the ascent, entry and landing are simulated in time. See the Aircraft guide for what is and is not modelled.'),
          h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Import .craft…'), file,
            s.crafts.length ? h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => { s.crafts = []; s.sel = 0; cache.key = ''; changed(); } }, 'Forget all') : null),
          status,
          s.crafts.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['', 'Craft', ''].map((t) => h('th', { text: t })))),
            h('tbody', {}, s.crafts.map((c, i) => h('tr', {}, h('td', {}, h('input', { type: 'radio', name: 'flight-craft', checked: i === s.sel, 'aria-label': 'Use ' + c.name, onchange: () => { s.sel = i; changed(); } })),
              h('td', { text: c.name }), h('td', {}, h('button', { class: 'btn small ghost danger', type: 'button', 'aria-label': 'Remove ' + c.name, onclick: () => { s.crafts.splice(i, 1); s.sel = Math.max(0, Math.min(s.sel, s.crafts.length - 1)); cache.key = ''; changed(); } }, '×'))))))) : null),
      ];
      if (!entry) { out.replaceChildren(...parts); return; }
      let model;
      try { model = modelOf(entry); } catch (e) { out.replaceChildren(...parts.concat([h('div', { class: 'status bad', text: 'Could not read that craft: ' + e.message })])); return; }
      const mp = model.mass(), craft = model.craft;
      const wingCoef = model.parts.reduce((a, e) => a + (e.fd.lift || []).filter((l) => !l.disp && l.kind !== 'aero').reduce((x, l) => x + l.coef, 0), 0);
      const engines = model.engines, rotors = model.rotors.filter((r) => r.blades.length);
      parts.push(h('div', { class: 'card' }, h('h3', {}, entry.name),
        h('div', { class: 'row' },
          field('Body', select(bodies.map((b) => [b.id, b.name]), s.body, (v) => { s.body = v; changed(); }, 'Body')),
          field('Propellant carried %', num(Math.round(s.fuel * 100), (v) => { s.fuel = Math.max(0, Math.min(100, v === null ? 100 : v)) / 100; changed(); }, { size: 4, label: 'fuel' })),
          field('Engine mode', select([['atmosphere', 'Air-breathing'], ['closed', 'Closed cycle (own oxidiser)']], s.mode, (v) => { s.mode = v; changed(); }, 'Engine mode')),
          field('Landing gear', select([['up', 'Up'], ['down', 'Down']], s.gear, (v) => { s.gear = v; changed(); }, 'Gear')),
          field('Wing normal points', select([['0', 'as detected'], ['1', 'the other way']], entry.flipUp ? '1' : '0', (v) => { entry.flipUp = v === '1'; changed(); }, 'Up axis'))),
        h('p', { class: 'hint' }, 'Mass ' + f1(mp.mass) + ' t (' + f1(mp.dry) + ' dry, ' + f1(mp.fuel) + ' propellant), ' + model.parts.length + ' parts, lifting surface coefficient ' + f1(wingCoef) + ', ' + engines.length + ' engine(s), ' + model.intakes.length + ' intake(s)' +
          (rotors.length ? ', ' + rotors.length + ' rotor(s) with ' + rotors.reduce((a, r) => a + r.blades.length, 0) + ' blades' : '') + '. Forward axis ' + model.f.map((x) => Math.round(x)).join(',') + ', up ' + model.u.map((x) => Math.round(x)).join(',') + (craft.missing.length ? '. Not in the part list: ' + craft.missing.join(', ') : '') + '.'),
        model.warnings && model.warnings.length ? h('div', { class: 'status bad', text: model.warnings.join(' ') }) : null));

      // ---- steady level flight ----------------------------------------------------------------------------------
      const lv = Aero.level(model, body, s.alt, s.speed, { fuel: s.fuel });
      const cl = lv.ok ? Aero.climb(lv) : null;
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'Level flight'),
        h('div', { class: 'row' }, field('Altitude m', num(s.alt, (v) => { s.alt = Math.max(0, v || 0); changed(); }, { size: 7, label: 'altitude' })), field('Speed m/s', num(s.speed, (v) => { s.speed = Math.max(5, v || 5); changed(); }, { size: 6, label: 'speed' })),
          rotors.length ? field('Blade pitch', select([['auto', 'Best for the speed (variable pitch)'], ['saved', 'As saved in the file']], s.bladeMode, (v) => { s.bladeMode = v; changed(); }, 'Blade pitch mode')) : null,
          rotors.length ? field('Fixed pitch °', num(s.blade, (v) => { s.blade = v; changed(); }, { size: 5, label: 'blade pitch', placeholder: 'mode' })) : null,
          rotors.length ? field('Rotor rpm', num(s.rpm, (v) => { s.rpm = v; changed(); }, { size: 5, label: 'rotor rpm', placeholder: 'limit' })) : null),
        lv.ok ? h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
          ['Angle of attack', f1(lv.alpha) + '°' + (lv.trimmed ? '' : '  (the pitch surfaces cannot hold it: out of trim)')],
          ['Pitch-surface deflection', Math.round(lv.delta * 100) + '% of full'],
          ['Lift / drag', f1(lv.ld) + '   (' + f1(lv.L) + ' / ' + f1(lv.D) + ' kN)'],
          ['Thrust needed / available', f1(lv.thrustNeeded) + ' / ' + f1(lv.thrustAvailable) + ' kN' + (lv.flameout ? '   an engine flames out here' : '')],
          ['Throttle for level flight', lv.thrustAvailable > 0 ? Math.round(lv.throttle * 100) + '%' + (lv.excess < 0 ? '  (not enough thrust)' : '') : 'no thrust'],
          ['Best climb here', cl ? f1(cl.rate) + ' m/s  (' + f1(cl.gamma) + '° path angle)' : '–'],
          ['Pitch stability', lv.stable ? 'stable (nose returns)' : 'unstable (needs a pilot or SAS)'],
          lv.airShare < 1 ? ['Air supply', Math.round(lv.airShare * 100) + '% of what the engines need: add intakes'] : null,
          lv.ec ? ['Rotor motors draw', f1(lv.ec) + ' charge/s' + (model.ecCap > 0 ? ', so the ' + f0(model.ecCap) + ' units on board last ' + f1(model.ecCap / lv.ec / 60) + ' min (nothing recharges them here)' : ', and the craft carries no charge')] : null,
          lv.fuelFlow ? ['Propellant flow at full thrust', (lv.fuelFlow * 1000).toFixed(1) + ' kg/s'] : null,
          ['Mach / dynamic pressure', lv.mach.toFixed(2) + ' / ' + f1(lv.q / 1000) + ' kPa'],
        ].filter(Boolean).map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] }))))))
          : h('div', { class: 'status bad', text: lv.reason }),
      ));


      // ---- pitch stability: the neutral point -----------------------------------------------------------------------
      if (lv.ok) {
        const sb = Aero.stability(model, body, s.alt, s.speed, { fuel: s.fuel });
        if (sb) {
          const row = (name, x) => x ? [name, x.margin === null ? '–' : f1(x.margin * 100) + ' cm behind the centre of mass (' + f1(x.share * 100) + '% of the craft’s length)', x.stable ? 'stable' : 'unstable', f1(x.dM) + ' kN·m per degree'] : [name, '–', '–', '–'];
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Pitch stability (static margin)'),
            h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Propellant', 'Neutral point', 'Verdict', 'Moment per degree of angle of attack'].map((t) => h('th', { text: t })))),
              h('tbody', {}, [row('As set above', sb.full), row('Nearly empty (5%)', sb.empty)].map((r) => h('tr', {}, r.map((x) => h('td', { text: x }))))))),
            h('p', { class: 'hint' }, 'The neutral point is where the change of the aerodynamic force with angle of attack acts. Behind the centre of mass the craft is stable (a gust that raises the nose pushes it back down): the further behind, the stiffer. Ahead of it the craft diverges and needs a pilot or SAS. ' +
              (sb.shift !== null ? 'The centre of mass moves ' + f1(Math.abs(sb.shift) * 100) + ' cm ' + (sb.shift > 0 ? 'back' : 'forward') + ' as the tanks drain. ' : '') +
              'Measured at the trimmed angle of attack for this altitude and speed, from the aerodynamic forces only (engine thrust is left out); a margin of a few percent of the length is typical for a plane that is easy to fly.')));
        }
      }

      // ---- servos (Breaking Ground hinges, pistons, rotation servos) ---------------------------------------------------
      if (Rb) {
        let sv = null;
        try { sv = Rb.check(craft, model, body, { fuel: s.fuel }); } catch (e) { sv = null; }
        if (sv && sv.rows.length) {
          const U = (r) => (r.kind === 'piston' ? ' m' : '°');
          const sweep = (r) => (r.sweepTime === undefined ? '–' : (r.sweepOk ? f1(r.sweepTime) : 'does not get there') + (r.sag && Math.abs(r.sag) > 0.5 ? ', sags ' + f1(Math.abs(r.sag)) + U(r) : ''));
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Servos on ' + body.name + ' (gravity ' + f1(sv.g) + ' m/s²)'),
            h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Servo', 'Kind', 'Axis', 'Holds (craft upright)', 'Load, upright', 'Load, worst attitude', 'Motor output', 'Moving mass t', 'Distance from the axis m', 'Range', 'Top rate', 'Sweep with the load s', 'Charge/s moving'].map((t) => h('th', { text: t })))),
              h('tbody', {}, sv.rows.map((r) => h('tr', { class: r.holds ? '' : 'bad' }, [r.id, r.label, r.axis + ' (craft ' + r.axisCraft.map((v) => f1(v)).join(', ') + ')', r.holds ? 'yes (x' + f1(r.margin) + ')' : 'NO (needs x' + f1(1 / r.margin) + ' the motor)', f1(r.load) + ' ' + r.unit, f1(r.loadWorst) + ' ' + r.unit + (r.holdsWorst ? '' : ' (more than the motor)'), f1(r.motor) + ' ' + r.unit, f1(r.movingMass), f1(r.lever), f0(r.range) + U(r), f1(r.vmax) + (r.kind === 'piston' ? ' m/s' : '°/s'), sweep(r), f1(r.ec)].map((x) => h('td', { text: x }))))))),
            h('p', { class: 'hint', text: 'The axis is the mainAxis of the part file turned by the rotation of the part in the craft file (the saved servo rotation of the stock and saved servos checked agrees with it). Load: the torque (hinges, rotation servos, kN·m) or force (pistons, kN) gravity puts on the servo over its travel with the craft upright; the worst attitude is the weight times the distance of the moving centre of mass from the axis. The motor output is the maximum of the part times the "motor size" and "motor limit" saved in the craft. "Sweep with the load" runs the drive of the game on the joint (spring = 100 × output, damper = 20 × maximum × size × damping, force limited to the output, the target moving at the top rate) with the inertia of the moving parts and gravity; the spring leaves a sag under a steady load. Charge: the rule of the game (rate × output × speed over the reference speed) at the top rate. Not modelled: flex of the joints, aerodynamic loads on the moving side, the springs of the soft limits.' })));
        }
      }

      // ---- performance speeds and cruising altitude ------------------------------------------------------------
      {
        const out = h('div', {}), status = h('div', { class: 'status' });
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Best speeds and cruising altitude'),
          h('p', { class: 'hint', text: 'At each altitude: the stall (slowest level speed), the top speed, the best glide (most lift per drag, engines off), the speed for the longest range (most distance per tonne of propellant) and the longest endurance (least propellant per second). The best cruising altitude is the one with the longest range. It solves level flight at many speeds and altitudes, so it takes some seconds.' }),
          h('button', { class: 'btn', type: 'button', onclick: () => {
            status.className = 'status'; status.textContent = 'Working…';
            setTimeout(() => {
              try {
                const ca = Aero.cruiseAltitudes(model, body, { fuel: s.fuel });
                status.textContent = '';
                const per = (x) => (x ? (x.unit === 't' ? f1(x.perUnit / 1000) + ' km/t' : f1(x.perUnit) + ' m per charge') : '–');
                out.replaceChildren(...[
                  ca.bestRange ? h('p', {}, 'Longest range at ' + km(ca.bestRange.alt) + ' and ' + f0(ca.bestRange.range.V) + ' m/s: ' + per(ca.bestRange.range) + '. Fastest at ' + (ca.fastest ? km(ca.fastest.alt) + ' (' + f0(ca.fastest.vmax) + ' m/s)' : '–') + '.') : h('p', { text: 'No altitude gave sustained level flight.' }),
                  h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Altitude', 'Stall m/s', 'Top m/s', 'Best glide m/s', 'Glide ratio', 'Sink m/s', 'Best range m/s', 'Range', 'Best endurance m/s'].map((t) => h('th', { text: t })))),
                    h('tbody', {}, ca.rows.map((r) => h('tr', { class: ca.bestRange === r ? 'good' : '' }, [km(r.alt), f0(r.stall), r.vmax === null ? '–' : f0(r.vmax), r.glide ? f0(r.glide.V) : '–', r.glide ? f1(r.glide.ld) : '–', r.glide ? f1(r.glide.sink) : '–', r.range ? f0(r.range.V) : '–', per(r.range), r.endurance ? f0(r.endurance.V) : '–'].map((x) => h('td', { text: x }))))))),
                ]);
              } catch (e) { status.className = 'status bad'; status.textContent = 'Could not work it out: ' + e.message; }
            }, 30);
          } }, 'Work out the speeds and altitudes'),
          status, out));
      }

      // ---- sideways stability ----------------------------------------------------------------------------------
      if (lv.ok) {
        const la = Aero.lateral(model, body, s.alt, s.speed, lv.alpha, { fuel: s.fuel });
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Sideways stability and control'),
          h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
            ['Weathercock (yaw) stability', la.yawStable ? 'stable: the nose turns toward the wind (' + f1(la.yawStiffness) + ' kN·m per degree)' : 'unstable: a slip grows (' + f1(la.yawStiffness) + ' kN·m per degree)'],
            ['Dihedral effect (roll with sideslip)', la.dihedralStable ? 'stable: the windward wing rises (' + f1(la.dihedral) + ' kN·m per degree)' : 'unstable or none (' + f1(la.dihedral) + ' kN·m per degree)'],
            ['Control power at full deflection', 'pitch ' + f1(la.authority.pitch) + ', roll ' + f1(la.authority.roll) + ', yaw ' + f1(la.authority.yaw) + ' kN·m'],
            ['Moments of inertia', 'pitch ' + f1(la.inertia.pitch) + ', roll ' + f1(la.inertia.roll) + ', yaw ' + f1(la.inertia.yaw) + ' t·m²'],
            ['Turning rate it can start', 'pitch ' + f0(la.accel.pitch) + ', roll ' + f0(la.accel.roll) + ', yaw ' + f0(la.accel.yaw) + ' °/s² at full deflection'],
            ['Sideslip the rudder can hold', la.sideslipHeld === null ? 'no weathercock stiffness to balance' : f1(la.sideslipHeld) + '°, a crosswind of about ' + f1(la.crosswind) + ' m/s at this speed'],
          ].map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))),
          h('p', { class: 'hint' }, 'From the same part forces as the rest, with a 2° slip. Point masses for inertia (a long tank looks a little easier to turn than it is), no engine torque, no wheels. The turning rate is a ceiling: the game also limits how fast the surfaces move and SAS damps what the pilot asks for.')));
      }

      // ---- turning ---------------------------------------------------------------------------------------------
      if (lv.ok) {
        const tn = Aero.turn(model, body, s.alt, s.speed, { fuel: s.fuel });
        if (tn.ok) {
          const row = (name, x) => [name, f1(x.n) + ' g, ' + f1(x.rate) + ' °/s, radius ' + (x.radius < 1e5 ? f0(x.radius) + ' m' : '–') + ', bank ' + f0(x.bank) + '°'];
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Turning at ' + km(s.alt) + ' and ' + f0(s.speed) + ' m/s'),
            h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
              row('At once (wings at the angle limit, the speed bleeds)', tn.instant),
              row('Holding speed (thrust cancels the extra drag)', tn.sustained),
              ['Roll to 60° of bank', f1(tn.rollTime60) + ' s from the control power (a ceiling: no rate limit, no stick)'],
            ].map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))),
            h('p', { class: 'hint' }, 'A point mass turning in a plane: the load the wings can give at the angle-of-attack limit, the load the engines can hold, and the turn rate and radius that go with each. No structural limit and no pilot.')));
        }
      }

      // ---- flight dynamics: the natural modes --------------------------------------------------------------------
      if (lv.ok) {
        const dy = Aero.dynamics(model, body, s.alt, s.speed, { fuel: s.fuel });
        if (dy.ok) {
          const t1 = (x) => (!isFinite(x) ? '–' : Math.abs(x) > 600 ? 'over 10 min' : f1(Math.abs(x)) + ' s');
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Flight dynamics at ' + km(s.alt) + ' and ' + f0(s.speed) + ' m/s'),
            h('p', { class: dy.stable ? 'status ok' : 'status bad', text: dy.stable ? 'Every natural mode dies away on its own.' : 'At least one mode grows: ' + dy.modes.filter((x) => !x.stable).map((x) => x.type).join(', ') + '. Control (or SAS) has to hold it.' }),
            h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Mode', 'Frequency rad/s', 'Damping ratio', 'Halves or doubles in', ''].map((t) => h('th', { text: t })))),
              h('tbody', {}, dy.modes.map((x) => h('tr', {}, [x.type, f1(x.freq), x.damping >= 1 ? 'no oscillation' : f1(x.damping), (x.stable ? 'halves in ' : 'doubles in ') + t1(x.half), x.stable ? 'stable' : 'UNSTABLE'].map((c) => h('td', { text: c }))))))),
            h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
              dy.response.rollRate === null ? null : ['Full aileron', 'rolls at ' + f0(dy.response.rollRate) + ' °/s after about ' + f1(3 * dy.response.rollTau) + ' s'],
              dy.response.pitchRate === null ? null : ['Full elevator', 'pitches at ' + f0(dy.response.pitchRate) + ' °/s'],
              dy.response.yawRate === null ? null : ['Full rudder', 'yaws at ' + f0(dy.response.yawRate) + ' °/s (before the sideslip it builds pushes back)'],
              ['Derivatives', 'roll damping ' + f1(dy.deriv.Lp) + ', pitch damping ' + f1(dy.deriv.Mq) + ', yaw damping ' + f1(dy.deriv.Nr) + ', weathercock ' + f1(dy.deriv.Nbeta) + ', dihedral ' + f1(dy.deriv.Lbeta) + ' (kN·m per rad or rad/s)'],
            ].filter(Boolean).map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))),
            h('p', { class: 'hint' }, 'Linearised about the level trim of the card above: each part meets the air at the velocity of the craft plus its own turning rate, which gives the damping terms; the modes are the eigenvalues of the resulting equations (short period and phugoid, then roll, spiral and Dutch roll). The phugoid is the usual approximation from the lift-to-drag ratio. Parts are point masses with no products of inertia, and control surfaces are taken at neutral. It says whether a plane is stable and how it settles, not how to fly it.')));
        }
      }

      // ---- hovering on rotors ----------------------------------------------------------------------------------
      const hv = rotors.length ? Aero.hover(model, body, s.alt, { fuel: s.fuel, rpm: s.rpm || undefined }) : null;
      if (hv) {
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Hover at ' + km(s.alt)),
          h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
            ['Weight', f1(hv.weight) + ' kN (' + f1(hv.mass) + ' t)'],
            ['Most the rotors can lift', f1(hv.peakThrust) + ' kN at ' + f1(hv.peakPitch) + '° blade pitch  (thrust/weight ' + (hv.peakThrust / hv.weight).toFixed(2) + ')'],
            ['Blade pitch that hovers', hv.hoverPitch === null ? 'none: the blades cannot lift this much at any pitch' : f1(hv.hoverPitch) + '°  (the craft file has ' + f1(hv.savedPitch) + '°)'],
            hv.atHover ? ['Motor torque needed / given', hv.atHover.rows.map((r) => f1(r.torque) + ' / ' + f0(r.motor)).join('   ') + ' kN·m'] : null,
            hv.atHover ? ['Charge for the motors', f1(hv.atHover.ec) + ' per second'] : null,
          ].filter(Boolean).map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))),
          h('p', { class: 'hint' }, 'Counts the rotors whose axis points up, in still air at the altitude above. Thrust rises with pitch, peaks, then falls as the blades stall; the pitch shown is the lowest that carries the weight. Torque is what the blades ask of the motor at that pitch.')));
      }


      if (hv) {
        const rc = Aero.rotorControl(model, body, s.alt, { fuel: s.fuel, rpm: s.rpm || undefined });
        if (rc) {
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Rotor control at the hover'),
            h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
              ['Rotors that lift', String(rc.rotors)],
              ['Torque on the airframe', rc.balanced ? 'balanced: the counter-rotating rotors cancel (' + f1(rc.net) + ' of ' + f1(rc.total) + ' kN·m)' : 'NOT balanced: ' + f1(rc.net) + ' kN·m is left over (' + Math.round(rc.imbalance * 100) + '% of the total), the craft spins the other way unless a tail rotor, a rudder or counter-rotating blades take it'],
              rc.blades ? ['Blade control at full stick (the game\'s own rule)', ['pitch', 'roll', 'yaw'].map((k) => k + ': ' + (rc.blades.axes[k].mode === 'none' ? 'none' : rc.blades.axes[k].mode + ', ' + f0(rc.blades.axes[k].accel) + ' °/s²')).join('; ') + (rc.blades.rotorsIgnoring ? ' (' + rc.blades.rotorsIgnoring + ' blades have pitch, roll and yaw switched off: propeller and fan blades; they only follow the rotor speed and the blade pitch you set)' : '')] : null,
              ['Roll from ±' + rc.dp + '° of differential pitch', f0(rc.roll.accel) + ' °/s²'],
              ['Pitch from ±' + rc.dp + '° of differential pitch', f0(rc.pitch.accel) + ' °/s²'],
              ['Yaw from ±' + rc.dp + '° of differential pitch', f0(rc.yaw.accel) + ' °/s²'],
              rc.tail ? ['Tail rotor (' + rc.tail.rotors + ' not pointing up)', f1(rc.tail.thrust) + ' kN of thrust at the hover pitch; ±' + rc.dp + '° of its pitch turns the craft at ' + f0(rc.tail.accel) + ' °/s²'] : null,
            ].map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))),
            h('p', { class: 'hint' }, 'The blade pitch of the rotors on one side raised and the other lowered by the same amount (collective stays at the hover pitch). The game does have a cyclic: each helicopter blade turns by its control range x authority x the stick x a share worked out from where the blade is (cyclic when its own torque about the hub beats the offset of the hub from the centre of mass, collective otherwise, none about the axis of the rotor itself); that is the "blade control" row. It has no flapping and no blade stall; a rotor that does not point up is a tail rotor.')));
        }
      }

      if (hv) {
        const re = Aero.rotorEnvelope(model, body, s.alt, { fuel: s.fuel, rpm: s.rpm || undefined });
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Forward flight on rotors at ' + km(s.alt)),
          h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Speed m/s', 'Blade pitch °', 'Nose tilt °', 'Rotor thrust kN', 'Drag kN', 'Motor torque used', 'Charge/s'].map((t) => h('th', { text: t })))),
            h('tbody', {}, re.rows.map((r) => r.ok
              ? h('tr', {}, [f0(r.V), f1(r.pitch), f1(r.alpha), f1(r.thrust), f1(r.drag), Math.round(r.torqueShare * 100) + '%' + (r.torqueShare > 1.001 || r.limited ? ' (rpm held down)' : ''), f1(r.ec)].map((x) => h('td', { text: x })))
              : h('tr', {}, h('td', { text: f0(r.V) }), h('td', { colspan: 6, text: r.reason })))))),
          h('p', { class: 'hint' }, 'Level flight at each speed: the blade pitch (collective) and the forward tilt of the whole craft that carry the weight and balance the drag, rotors at their set speed. ' + (re.vmax ? 'Fastest row that the motors can hold: ' + f0(re.vmax) + ' m/s. ' : '') + 'No flapping or retreating-blade stall, and the cyclic is only counted for control, not for trim, so treat the top speed as an upper bound.')));
      }

      // ---- ascent to orbit ---------------------------------------------------------------------------------------
      {
        const A = s.ascent;
        const res = h('div', {}), st = h('div', { class: 'status' });
        const top = body.atmo || 0;
        const defTarget = Math.round(Math.max(top + 10000, 80000) / 1000);
        const run = (q, kick, maxG) => Sim.simulate(craft, body, { fuel: s.fuel, target: (A.target || defTarget) * 1000, qMax: q * 1000, kick: kick === undefined ? A.kick || 0 : kick, maxG: maxG || A.maxG, start: A.start === 'auto' ? undefined : A.start, gear: s.gear, blade: s.bladeMode === 'saved' ? undefined : 'auto', forward: model.f, up: model.u, stage: A.stage !== false });
        const show = (r, note) => {
          res.replaceChildren(...[
            h('p', { class: r.ok ? 'status ok' : 'status bad', text: (r.ok ? 'In orbit. ' : 'Not in orbit: ' + r.reason + '. ') + 'Orbit ' + km(Math.max(0, r.pe)) + ' × ' + (isFinite(r.ap) ? km(Math.max(0, r.ap)) : 'escape') + (r.pe < 0 ? ' (periapsis below the ground: ' + km(r.pe) + ')' : '') + ', after ' + f0(r.t) + ' s.' + (note ? ' ' + note : '') }),
            h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
              ['Start', r.start === 'pad' ? 'vertical from the pad' : 'runway' + (r.liftoff ? ', lifts off at ' + f0(r.liftoff.V) + ' m/s after ' + f0(r.liftoff.distance) + ' m' : '')],
              r.switchedAt ? ['Engines to closed cycle', 'at ' + km(r.switchedAt.alt) + ', Mach ' + r.switchedAt.mach.toFixed(1) + ', after ' + f0(r.switchedAt.t) + ' s'] : null,
              ['Highest dynamic pressure', f1(r.maxQ.q / 1000) + ' kPa at ' + km(r.maxQ.alt) + ', top Mach ' + r.maxMach.toFixed(1)],
              ['Mass', f1(r.mass0) + ' t → ' + f1(r.mass1) + ' t (' + f1(r.propellantUsed) + ' t of propellant burned' + (r.dropped > 0 ? ', ' + f1(r.dropped) + ' t of stages dropped' : '') + ')'],
              r.stages && r.stages.length ? ['Stages fired', r.stages.map((x) => 'stage ' + x.stage + ' at ' + f0(x.t) + ' s').join(', ')] : null,
              r.warnings && r.warnings.length ? ['Warnings', r.warnings.join(' ')] : null,
              r.trimBad === null ? null : ['Pitch surfaces could not hold the trim', Math.round(r.trimBad * 100) + '% of the flight'],
              ['Events', r.events.map((e) => f0(e.t) + ' s ' + e.what).join('; ') || '–'],
            ].filter(Boolean).map((x) => h('tr', {}, h('th', { text: x[0] }), h('td', { text: x[1] })))))),
            r.samples.length > 2 ? flightChart(r.samples) : null,
          ].filter(Boolean));
        };
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Ascent to orbit on ' + body.name),
          h('div', { class: 'row' },
            field('Orbit altitude km', num(A.target, (v) => { A.target = v; changed(); }, { size: 5, label: 'orbit altitude', placeholder: String(defTarget) })),
            field('Start', select([['auto', 'From the craft type'], ['runway', 'Runway'], ['pad', 'Launch pad']], A.start, (v) => { A.start = v; changed(); }, 'Start')),
            field('Dynamic pressure held kPa', num(A.qMax, (v) => { A.qMax = v || 25; changed(); }, { size: 4, label: 'q limit' })),
            field('Kick-over °', num(A.kick, (v) => { A.kick = v || 0; changed(); }, { size: 4, label: 'kick over angle', placeholder: '0' })),
            field('Acceleration limit g', num(A.maxG, (v) => { A.maxG = v || 3.5; changed(); }, { size: 4, label: 'g limit' })),
            field('Stages', select([['1', 'Follow the stage numbers'], ['0', 'Ignore them (everything burns, nothing drops)']], A.stage === false ? '0' : '1', (v) => { A.stage = v === '1'; changed(); }, 'Staging'))),
          h('div', { class: 'row' },
            h('button', { class: 'btn', type: 'button', onclick: () => { st.className = 'status'; st.textContent = 'Flying…'; setTimeout(() => { try { show(run(A.qMax)); st.textContent = ''; } catch (e) { st.className = 'status bad'; st.textContent = 'The simulation failed: ' + e.message; } }, 30); } }, 'Fly the ascent'),
            h('button', { class: 'btn ghost', type: 'button', onclick: () => {
              const pad = A.start === 'auto' ? /vab/i.test(craft.type || '') : A.start === 'pad';
              const cs = Sim.candidates(pad); let best = null, i = 0;
              const next = () => {
                if (i >= cs.length || (best && best.r.ok && i >= cs.length)) {
                  if (!best) { st.className = 'status bad'; st.textContent = 'None of the settings flew.'; return; }
                  A.qMax = best.c.qMax / 1000; A.kick = best.c.kick; A.maxG = best.c.maxG; App.saveState(); changed();
                  show(best.r, 'Best of ' + cs.length + ' guidance settings: pressure limit ' + A.qMax + ' kPa, kick-over ' + (A.kick ? A.kick + '°' : 'altitude schedule') + ', acceleration limit ' + A.maxG + ' g (kept in the boxes above).'); st.textContent = ''; return;
                }
                const c = cs[i];
                st.className = 'status'; st.textContent = 'Trying ' + (i + 1) + ' of ' + cs.length + ' (' + c.qMax / 1000 + ' kPa' + (c.kick ? ', kick ' + c.kick + '°' : '') + ')…';
                setTimeout(() => { try { const r = run(c.qMax / 1000, c.kick, c.maxG); if (!best || Sim.score(r) > Sim.score(best.r)) best = { c: c, r: r }; } catch (e) { /* skip a failed run */ } i++; next(); }, 20);
              };
              next();
            } }, 'Search the best guidance'), st),
          res,
          h('p', { class: 'hint' }, 'A two-dimensional point-mass flight with the aerodynamics, thrust, intakes and fuel of the sections above; the body turns under it and the launch goes east. The guidance is a simple one (hold the dynamic pressure on the way up, switch a multi-mode engine to its own oxidiser when the air stops helping, coast to the top, burn level), so a good pilot can beat it. Stages fire in the order of the craft file (the next one when every lit engine has run dry, or at once when it only drops spent parts); engines draw from the tanks they can reach, highest priority first; no hot staging. No roll or yaw, no steering loop: the pitch surfaces are assumed to hold the trim, and the share of the flight where they could not is reported.')));
      }


      // ---- parachutes ------------------------------------------------------------------------------------------
      if (craft.parts.some((p) => /parachute/i.test(p.name)) && body.atmo > 0) {
        const pc = Sim.parachute(craft, body, { fuel: s.fuel });
        if (pc.ok) {
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Parachutes on ' + body.name),
            h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Height', 'Speed under the chutes m/s', 'Verdict'].map((t) => h('th', { text: t })))),
              h('tbody', {}, pc.rows.map((r) => h('tr', {}, [km(r.alt), r.speed === null ? '–' : f1(r.speed), r.speed === null ? r.reason : r.speed <= 10 ? 'soft landing (about 10 m/s or less)' : r.speed <= 20 ? 'hard but usually survivable for the pod, legs and engines may break' : 'too fast'].map((x) => h('td', { text: x }))))))),
            h('p', { class: 'hint' }, pc.chutes + ' parachute' + (pc.chutes > 1 ? 's' : '') + ' deployed fully, the whole craft at ' + f1(pc.mass) + ' t (the propellant left is the Fuel setting above). The rest of the craft drag is left out, so the speeds are a little high. Below: the opening sequence of the game flown from a height and speed of your choice. A chute failing above its safe deploy speed (its heat limit) is not modelled.')));
          // the opening sequence: where each chute opens, the load while it opens and the touchdown speed
          const cd = s.chute || (s.chute = { alt: 5000, speed: 150, ground: 0 });
          const op = Sim.chuteOpening(craft, body, { fuel: s.fuel, alt: cd.alt, speed: cd.speed, ground: cd.ground });
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Opening the parachutes on ' + body.name),
            h('p', { class: 'hint' }, 'Every chute is armed at the start of the fall. It opens semi-deployed once the air pressure passes its opening pressure and the craft is moving, and fully deployed below its deploy height (above sea level, or with the ground that close below), as the game does it; the drag moves between the packed, semi and deployed shapes over the animation time. Straight down, drag from the chutes only.'),
            h('div', { class: 'row' }, field('Start height m', num(cd.alt, (v) => { cd.alt = v === null ? 5000 : Math.max(0, v); changed(); }, { size: 7, label: 'Chute start height' })),
              field('Falling speed m/s', num(cd.speed, (v) => { cd.speed = v === null ? 150 : Math.max(0, v); changed(); }, { size: 6, label: 'Chute start speed' })),
              field('Ground height above sea level m', num(cd.ground, (v) => { cd.ground = v === null ? 0 : Math.max(0, v); changed(); }, { size: 6, label: 'Ground height' }))),
            op.ok ? [h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['What happens', 'Height', 'Speed m/s', 'Time s'].map((t) => h('th', { text: t })))),
              h('tbody', {}, op.events.map((e) => h('tr', {}, [e.what, km(e.alt), f1(e.speed), f1(e.t)].map((x) => h('td', { text: x }))))))),
              h('p', { class: op.touchdown > 10 ? 'status bad' : '', text: 'Touchdown at ' + f1(op.touchdown) + ' m/s after ' + f0(op.time) + ' s; the worst load while a chute opens is ' + f1(op.openG) + ' g (the pod and the kerbals take it, parts that hang on the craft may not). ' + (op.touchdown > 10 ? 'Too fast for a soft landing: more or larger chutes, or open higher.' : '') })] : h('p', { class: 'status bad', text: op.reason })));

          // heat on the canopy at the first opening: the game calls a deployment safe, risky or unsafe from the shock temperature at that moment
          const first = op.ok ? op.events.find((e) => /semi-deployed/.test(e.what)) : null;
          const hv = first ? { alt: first.alt, speed: first.speed } : { alt: cd.alt, speed: cd.speed };
          const ch = Sim.chuteHeat(craft, body, hv);
          if (ch.ok) parts.push(h('div', { class: 'card' }, h('h3', {}, 'Heat on the parachutes when they open'),
            h('p', { class: 'hint' }, 'From the game\u2019s ModuleParachute: the canopy is "safe" while the shock temperature stays under 95% of its limit; above that it is "risky" if it would stay under the limit for the next 0.35 s, else "unsafe" (it can burn through). The speeds are the fastest allowed at the height of the first opening (' + km(hv.alt) + ', ' + f0(hv.speed) + ' m/s here). Not modelled: heat the canopy already holds, shielding by other parts.'),
            h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Chute', 'Verdict', 'Shock temperature K', 'Limit K', 'Safe up to m/s', 'Risky up to m/s', 'Safe at the game\u2019s reference (1.05 kg/m3) m/s'].map((t, k) => h('th', { class: k ? 'num' : '', text: t })))),
              h('tbody', {}, ch.rows.map((r) => h('tr', {}, [r.id + (r.count > 1 ? ' x' + r.count : ''), r.status, f0(r.shockTemp), f0(r.limit), r.safeSpeed === null ? '–' : f0(r.safeSpeed), r.riskySpeed === null ? '–' : f0(r.riskySpeed), f0(r.refSpeed)].map((x, k) => h('td', { class: k > 1 ? 'num' : '', text: x }))))))))); 
        }
      }

      // ---- engine heat -------------------------------------------------------------------------------------------
      {
        const Bn = s.burn || (s.burn = { seconds: 120, throttle: 100 }), res = h('div', {});
        const show = () => {
          try {
            const r = Th.burn(model, Bn.seconds, Bn.throttle / 100, { fuel: s.fuel, sun: Bn.sun });
            res.replaceChildren(...[r.engines ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Part', 'Core K', 'Core limit K', 'Skin K'].map((t) => h('th', { text: t })))),
              h('tbody', {}, r.rows.slice(0, 8).map((x) => h('tr', { class: x.fails ? 'bad' : '' }, [x.id, f0(x.peakCore), f0(x.maxT), f0(x.peakSkin)].map((t) => h('td', { text: t }))))))) : h('p', { class: 'hint', text: 'This craft has no engine.' })]);
          } catch (e) { res.replaceChildren(h('p', { class: 'status bad', text: 'Could not work it out: ' + e.message })); }
        };
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Engine heat in a long burn'),
          h('div', { class: 'row' }, field('Burn seconds', num(Bn.seconds, (v) => { Bn.seconds = v === null ? 120 : v; changed(); }, { size: 5, label: 'burn length' })),
            field('Throttle %', num(Bn.throttle, (v) => { Bn.throttle = v === null ? 100 : v; changed(); }, { size: 4, label: 'burn throttle' })),
            field('Sunlight W/m²', num(Bn.sun, (v) => { Bn.sun = v === null ? 0 : v; changed(); }, { size: 6, label: 'sunlight flux', placeholder: '0 = shade' }))),
          (show(), res),
          h('p', { class: 'hint', text: 'In vacuum, every engine burning for that long: the game pushes heatProduction x 0.025 kelvin per second into the engine’s core (more above its Mach limit), and the part loses it by radiation and conduction to its neighbours. Sunlight (a tumbling craft takes a quarter of its area in the light; about 1,414 W/m² at the home world’s orbit, 0 for shade) is added if you give a flux. Engine-plate cooling is not modelled by the game either.' })));
      }

      // ---- entry from orbit ------------------------------------------------------------------------------------
      {
        const D = s.descent, res = h('div', {}), st = h('div', { class: 'status' });
        const top = body.atmo || 0;
        const defOrbit = Math.round(Math.max(80000, top + 10000) / 1000);
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Entry from orbit on ' + body.name),
          h('div', { class: 'row' },
            field('Orbit altitude km', num(D.orbit, (v) => { D.orbit = v; changed(); }, { size: 5, label: 'entry orbit', placeholder: String(defOrbit) })),
            field('Periapsis after the burn km', num(D.pe, (v) => { D.pe = v === null ? 30 : v; changed(); }, { size: 5, label: 'entry periapsis' })),
            field('Propellant left %', num(D.fuel, (v) => { D.fuel = v === null ? 10 : v; changed(); }, { size: 4, label: 'fuel left' })),
            field('Nose-up angle °', num(D.alpha, (v) => { D.alpha = v; changed(); }, { size: 4, label: 'entry angle of attack', placeholder: 'schedule' })),
            field('Which end leads', select([['0', 'The nose (forward axis)'], ['1', 'The tail (heat shield first)']], D.reverse ? '1' : '0', (v) => { D.reverse = v === '1'; changed(); }, 'Leading end'))),
          h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => {
            st.className = 'status'; st.textContent = 'Flying…';
            setTimeout(() => {
              try {
                const r = Sim.descend(craft, body, { orbitAlt: (D.orbit || defOrbit) * 1000, periapsis: D.pe * 1000, fuel: D.fuel / 100, alpha: D.alpha === null ? undefined : D.alpha, stopAlt: D.stop * 1000, forward: D.reverse ? model.f.map((x) => -x) : model.f, up: model.u, gear: 'up' });
                st.textContent = '';
                res.replaceChildren(...[
                  h('p', { class: r.ok ? 'status ok' : 'status bad', text: (r.ok ? 'Down to ' + D.stop + ' km: ' : 'Not a safe entry: ') + r.reason + ', after ' + f0(r.t) + ' s.' }),
                  r.samples.length ? h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
                    ['Highest deceleration', f1(r.peakG) + ' g (lift and drag only)'],
                    ['Highest dynamic pressure', f1(r.peakQ / 1000) + ' kPa, top Mach ' + r.maxMach.toFixed(1)],
                    ['Heating (the game’s model)', 'hottest skin takes ' + f0(r.peakHeat) + ' kW/m² at the peak, ' + f1(r.heatLoad) + ' MJ/m² in all'],
                    ['At the end', f0(r.speedEnd) + ' m/s, Mach ' + r.machEnd.toFixed(2) + ', ' + f0(r.downrangeKm) + ' km along the ground from where it entered the air'],
                    r.trimBad === null ? null : ['Pitch surfaces could not hold the trim', Math.round(r.trimBad * 100) + '% of the entry'],
                  ].filter(Boolean).map((x) => h('tr', {}, h('th', { text: x[0] }), h('td', { text: x[1] })))))) : null,
                  r.thermal && r.thermal.rows.length ? h('div', { class: 'card' }, h('h4', {}, r.thermal.ok ? 'Every part stays inside its limits' : 'Parts over their limits: ' + r.thermal.failing.map((x) => x.id).join(', ')),
                    h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Part', 'Peak skin K', 'Skin limit K', 'Peak core K', 'Core limit K', 'Ablator left'].map((t) => h('th', { text: t })))),
                      h('tbody', {}, r.thermal.rows.slice(0, 12).map((x) => h('tr', { class: x.fails ? 'bad' : '' }, [x.id, f0(x.peakSkin), f0(x.skinMax), f0(x.peakCore), f0(x.maxT), x.ablator ? f0(x.ablator.left) + ' of ' + f0(x.ablator.start) + ' units' : '–'].map((t) => h('td', { text: t })))))))) : null,
                  r.samples.length > 2 ? flightChart(r.samples.map((x) => ({ t: x.t, alt: x.alt, vi: x.V }))) : null,
                ].filter(Boolean));
              } catch (e) { st.className = 'status bad'; st.textContent = 'The simulation failed: ' + e.message; }
            }, 30);
          } }, 'Fly the entry'), st),
          res,
          h('p', { class: 'hint' }, 'An unpowered glide from an orbit whose periapsis you set, at a fixed nose-up angle (or, if the box is empty, 35° at high Mach easing to 10° below Mach 1.5), with the craft\'s own lift and drag. Heating is worked out per part from the game’s own rules (skin and core temperature, radiation, ablative shields, the shock cone of a blunt part shading what is behind it); the craft flies with the nose along the airflow shifted by the angle above, so for a capsule with its heat shield first choose “The tail” as the leading end. No roll (so no bank to steer the range), no plasma blackout (see the Reentry tab for that).')));
      }

      // ---- approach and landing --------------------------------------------------------------------------------
      {
        const Ld = s.landing, res = h('div', {});
        const r = Sim.landing(craft, body, { fuel: Ld.fuel / 100, alt: Ld.alt, brake: Ld.brake, obstacle: Ld.obstacle, forward: model.f, up: model.u });
        res.replaceChildren(...[r.ok ? h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
          ['Stall speed with the gear down', f0(r.vStall) + ' m/s at ' + f0(r.mass * 1000) + ' kg'],
          ['Approach / touchdown speed', f0(r.vApproach) + ' / ' + f0(r.vTouchdown) + ' m/s (1.3 and 1.15 times the stall speed)'],
          ['Glide with the engines idle', r.glideAngle === null ? '–' : f1(r.glideAngle) + '° (lift over drag ' + f1(r.ld) + '), sinking ' + f1(r.sinkRate) + ' m/s on the approach'],
          ['Distance to clear ' + Ld.obstacle + ' m', r.airDistance === null ? '–' : f0(r.airDistance) + ' m'],
          ['Roll-out', f0(r.rollBraking) + ' m with the brakes (' + f1(r.timeBraking) + ' s), ' + f0(r.rollCoasting) + ' m rolling free'],
          ['Runway used in all', r.total === null ? '–' : f0(r.total) + ' m'],
        ].map((x) => h('tr', {}, h('th', { text: x[0] }), h('td', { text: x[1] }))))))
          : h('div', { class: 'status bad', text: r.reason })]);
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Approach and landing on ' + body.name),
          h('div', { class: 'row' },
            field('Propellant left %', num(Ld.fuel, (v) => { Ld.fuel = v === null ? 20 : v; changed(); }, { size: 4, label: 'landing fuel' })),
            field('Runway height m', num(Ld.alt, (v) => { Ld.alt = v === null ? 70 : v; changed(); }, { size: 5, label: 'runway height' })),
            field('Brake friction', num(Ld.brake, (v) => { Ld.brake = v === null ? 0.4 : v; changed(); }, { size: 4, label: 'brake friction' })),
            field('Obstacle m', num(Ld.obstacle, (v) => { Ld.obstacle = v === null ? 15 : v; changed(); }, { size: 4, label: 'obstacle height' }))),
          res,
          h('p', { class: 'hint' }, 'Gear down. The stall speed is the slowest level speed at which the wings can carry the craft within an angle of attack of 20°. The glide uses the lift-to-drag ratio at the approach speed with the engines idle; the roll-out slows the craft with drag and the wheel brakes at the touchdown angle of attack, the wings still carrying part of the weight. A landing in the game also depends on how smoothly the pilot flares and on the gear\'s limits, which are not modelled.')));
      }

      // ---- route planner ---------------------------------------------------------------------------------------
      if (window.KSPAirRouteUI) {
        const bo = { mode: s.mode, forward: model.f, up: model.u };
        if (s.rpm) bo.rpm = s.rpm;
        if (s.blade !== null && s.blade !== undefined) bo.blade = s.blade; else if (s.bladeMode !== 'saved') bo.blade = 'auto';
        parts.push(window.KSPAirRouteUI.card({ craft: craft, body: body, state: s, build: bo, changed: changed }));
      }

      // ---- envelope, take-off, range ---------------------------------------------------------------------------
      const env = Aero.envelope(model, body, { fuel: s.fuel });
      const to = Aero.takeoff(model, body, { fuel: s.fuel, pitch: s.takeoffPitch, mu: s.mu, alt: 70 });
      const cr = Aero.cruise(model, body, s.alt, s.speed, { fuel: s.fuel });
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'Envelope on ' + body.name),
        h('p', { class: 'hint' }, 'Service ceiling ' + (env.ceiling !== null ? km(env.ceiling) : 'none found') + ' (best climb still 0.5 m/s). Speeds are level-flight speeds with the engines at full throttle.'),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Altitude', 'Slowest m/s', 'Fastest m/s', 'Best climb m/s', 'at m/s'].map((t) => h('th', { text: t })))),
          h('tbody', {}, env.rows.filter((r) => r.vmin !== null).map((r) => h('tr', {}, h('td', { text: km(r.alt) }), h('td', { text: f0(r.vmin) }), h('td', { text: r.vmax === null ? '–' : f0(r.vmax) }), h('td', { text: r.best ? f1(r.best.rate) : '–' }), h('td', { text: r.best ? f0(r.best.V) : '–' }))))))));
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'Take-off and range'),
        h('div', { class: 'row' }, field('Runway pitch °', num(s.takeoffPitch, (v) => { s.takeoffPitch = v === null ? 8 : v; changed(); }, { size: 4, label: 'pitch' })), field('Rolling friction', num(s.mu, (v) => { s.mu = v === null ? 0.03 : v; changed(); }, { size: 5, label: 'friction' }))),
        h('p', {}, to ? 'Lifts off after ' + f0(to.distance) + ' m and ' + f1(to.time) + ' s, at ' + f0(to.vRotate) + ' m/s (engines at full throttle, ' + (s.takeoffPitch === undefined ? 8 : s.takeoffPitch) + '° nose-up).' : 'Never lifts off on the runway at that pitch (not enough thrust, or the wings cannot carry it).'),
        h('p', {}, cr ? 'Cruising at ' + km(s.alt) + ' and ' + f0(s.speed) + ' m/s the fuel lasts ' + f0(cr.time / 60) + ' min, ' + f0(cr.range / 1000) + ' km (' + f1(cr.fuelUsed) + ' t burned).' : 'It cannot cruise at that altitude and speed with its starting load.'),
        h('p', { class: 'hint' }, 'Range counts jet propellant only; electric rotors are limited by charge, which the level-flight table gives per second. The ground roll assumes full throttle and a fixed nose angle; real take-offs depend on how the pilot rotates.')));

      // ---- other worlds ----------------------------------------------------------------------------------------
      const cmp = h('div', { class: 'status' });
      const tbl = h('div', {});
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'The same craft on other worlds'),
        h('p', { class: 'hint' }, 'Jets and intakes need oxygen: only Kerbin and Laythe have it. Thin air (Duna) and thick air (Eve) shift the stall speed and the lift a lot.'),
        h('button', { class: 'btn', type: 'button', onclick: () => {
          cmp.className = 'status'; cmp.textContent = 'Working…';
          setTimeout(() => {
            const rows = bodies.map((b) => {
              const e = Aero.envelope(model, b, { fuel: s.fuel });
              const best = e.rows.filter((r) => r.best).sort((x, y) => y.best.rate - x.best.rate)[0] || null;
              const top = e.rows.filter((r) => r.vmax !== null).reduce((m, r) => Math.max(m, r.vmax), 0);
              const g = b.gm / (b.radius * b.radius);
              return [b.name, f1(g), e.rows[0] && e.rows[0].vmin !== null ? f0(e.rows[0].vmin) : 'cannot fly', top ? f0(top) : '–', best ? f1(best.best.rate) : '–', e.ceiling !== null ? km(e.ceiling) : '–'];
            });
            cmp.textContent = '';
            tbl.replaceChildren(h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['World', 'Gravity m/s²', 'Slowest at the ground m/s', 'Fastest m/s', 'Best climb m/s', 'Ceiling'].map((t) => h('th', { text: t })))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((x) => h('td', { text: x }))))))));
          }, 30);
        } }, 'Compare worlds'), cmp, tbl));
      out.replaceChildren(...parts);
    }
    render();
    return { update: render };
  }

  App.registerTab('flight', 'Aircraft', build, 'antennas');
})();
