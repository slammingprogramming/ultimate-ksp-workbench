// SPDX-License-Identifier: AGPL-3.0-or-later
/* Best settings tab: the calculators that pick the settings for you. Wheels (spring, damper, brake, steering limiter), take-off (rotation speed and pitch), servos (speed, motor limit,
 * damping) and staging (the delta-v split that makes the lightest rocket), plus a map of every other optimiser in the app and where to find it. The craft are the ones imported on the
 * Aircraft tab. Uses js/optimize.js, js/chassis.js, js/aero.js, js/robotics.js and js/staging.js. */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Craft = window.KSPCraft;
  const Aero = window.KSPAero;
  const Ch = window.KSPChassis;
  const Rb = window.KSPRobotics;
  const St = window.KSPStaging;
  const h = App.h;

  const f1 = (x) => (isFinite(x) ? x.toFixed(1) : '–');
  const f2 = (x) => (isFinite(x) ? x.toFixed(2) : '–');
  const f0 = (x) => (isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');
  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const num = (value, onChange, o) => {
    const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: 'any', size: (o && o.size) || 6, 'aria-label': (o && o.label) || 'number' });
    i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); });
    return i;
  };
  const select = (options, value, onChange, label) => {
    const s = h('select', { 'aria-label': label || 'choice' }, options.map((o) => h('option', { value: o[0], text: o[1] })));
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((t) => h('th', { text: t })))),
    h('tbody', {}, rows.map((r) => h('tr', { class: r.best ? 'best' : '' }, r.cells.map((c) => h('td', { text: c })))))));
  const kv = (list) => h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, list.filter(Boolean).map((x) => h('tr', {}, h('th', { text: x[0] }), h('td', { text: x[1] }))))));

  /** Every optimiser in the app: where it is and what it picks. */
  const MAP = [
    ['Relay planner', 'planner', 'Where relays go, how many and with which antennas, to keep a link up for the longest (rings, solar relays, pruning, sizing).'],
    ['Antenna finder', 'finder', 'The fewest or lightest antennas that reach a distance.'],
    ['Network plan', 'netplan', 'The cheapest staged relay network for your sites, with the unlocks it needs.'],
    ['Launch windows', 'transfer', 'The departure date and flight time with the least delta-v.'],
    ['Rendezvous', 'rendezvous', 'The wait and the transfer that meet a target; the magnet strength and closing speed that dock.'],
    ['Missions', 'missions', 'Recovery value, delta-v by stage, route legs and windows for a craft.'],
    ['Energy', 'energy', 'Solar, RTG and fuel cell options with batteries sized for the darkest stretch.'],
    ['Landing', 'landing', 'Landing sites ranked by slope, biome, height and what is in reach.'],
    ['Rover routes', 'rover', 'The route (fastest, safest, shortest, balanced) for a slope limit; the wheel sliders (this tab).'],
    ['Aircraft', 'flight', 'Cruise height and speed for range, endurance or speed; ascent guidance search; the route planner (fastest, thriftiest, balanced).'],
    ['Heat', 'heat', 'Radiators and cooling to hold an engine or converter inside its limit.'],
  ];

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.optimize;
    const F = () => App.state.flight;
    const changed = () => { App.saveState(); render(); };
    const entryOf = () => F().crafts[F().sel] || null;
    const bodyOf = (id) => App.world.index.get(id) || { id: id, gm: 6.5138398e10, radius: 200000 };

    function craftCard() {
      const s = S(), fl = F();
      const bodies = App.world.bodies.filter((b) => !b.gas && b.depth > 0);
      if (!bodies.find((b) => b.id === s.body)) s.body = 'Kerbin';
      return h('div', { class: 'card' }, h('h3', {}, 'Craft and world'),
        h('p', { class: 'hint' }, 'The calculators here work on the craft you imported on the Aircraft tab (.craft files, plane, rover, rocket or robotic arm). Pick one and a world; each card below picks the sliders of the game that suit what you tell it.'),
        fl.crafts.length ? h('div', { class: 'row' },
          field('Craft', select(fl.crafts.map((c, i) => [String(i), c.name]), String(fl.sel), (v) => { fl.sel = parseInt(v, 10); changed(); }, 'Craft')),
          field('World', select(bodies.map((b) => [b.id, b.name]), s.body, (v) => { s.body = v; changed(); }, 'World'))) :
          h('div', { class: 'status bad' }, 'No craft yet: import a .craft on the Aircraft tab first.', ' ', h('button', { class: 'btn small', type: 'button', onclick: () => App.activate('flight') }, 'Open the Aircraft tab')));
    }

    // ---- wheels -------------------------------------------------------------------------------------------------------------------
    function wheelsCard(craft, body) {
      const W = S().wheels, res = h('div', {}), st = h('div', { class: 'status' });
      let an = null;
      try { an = Ch.analyse(craft, body, { slope: 0 }); } catch (e) { an = { ok: false, reason: e.message }; }
      if (!an.ok) return h('div', { class: 'card' }, h('h3', {}, 'Wheels: spring, damper, brakes and steering'), h('p', { class: 'hint' }, an.reason));
      const run = () => {
        st.className = 'status'; st.textContent = 'Searching…'; res.replaceChildren(h('span'));
        setTimeout(() => {
          try {
            const o = Ch.optimize(an, { bumpH: W.bumpH, bumpV: W.bumpV, brakeV: W.brakeV, slope: W.slope, turnV: W.turnV, sink: W.sink > 0 ? W.sink : undefined, lift: W.lift });
            st.textContent = '';
            const items = [];
            if (o.ride) {
              const r = o.ride, w = r.was;
              items.push(h('h4', {}, 'Ride'));
              items.push(kv([
                ['Spring strength / damper strength', f2(r.spring) + ' / ' + f2(r.damper) + '   (the sliders on each wheel; ranges 0.05 to 3 and 0.05 to 2)'],
                ['Worst shock to the chassis on a ' + f2(r.bumpH * 100) + ' cm step at ' + f1(r.bumpV) + ' m/s', f1(r.accel) + ' g' + (w ? ' (with the sliders as saved: ' + f1(w.accel) + ' g' + (w.bottoms ? ', bottoms out' : '') + ')' : '') + (r.bottoms ? ', still bottoms out: a stiffer spring or a lower speed is needed' : '')],
                ['Damping ratio', f2(r.zeta) + ' (0.7 to 1 is well damped; under 0.3 bounces)'],
                ['Static sag', Math.round(r.sag * 100) + '% of the travel'],
              ]));
              items.push(table(['Spring', 'Damper', 'Score'], o.ride.top.map((t, i) => ({ best: i === 0, cells: [f2(t.spring), f2(t.damper), f2(t.score)] }))));
            }
            if (o.touchdown) items.push(h('h4', {}, 'Landing gear'), kv([['Sliders for a touchdown at ' + f1(o.touchdown.sink) + ' m/s', 'spring ' + f2(o.touchdown.spring) + ', damper ' + f2(o.touchdown.damper) + ': the gear takes up to ' + f1(o.touchdown.force) + ' times its static load' + (o.touchdown.bottoms ? ', and bottoms out' : '')]]));
            if (o.brake) {
              const b = o.brake;
              items.push(h('h4', {}, 'Brakes'));
              items.push(kv([
                ['Brake slider', b.slider + '%' + (b.gripLimited ? ' (more would only lock the wheels: the grip is the limit)' : '')],
                ['Stop from ' + f1(b.v) + ' m/s' + (b.slope ? ' on ' + b.slope + '° downhill' : ''), f1(b.distance) + ' m, ' + f2(b.decel) + ' m/s² (saved sliders: ' + f1(b.was.distance) + ' m)'],
                b.tipLimit !== null ? ['Tipping limit', f2(b.tipLimit) + ' m/s² nose-over' + (b.tips ? ' (the slider is held under it)' : '')] : null,
              ]));
            }
            if (o.steer) {
              const t = o.steer;
              items.push(h('h4', {}, 'Steering'));
              items.push(kv([
                ['Steering angle limit at ' + f1(t.v) + ' m/s', f1(t.angle) + '° (the game\'s own speed curve allows ' + f1(t.curveAngle) + '°, grip and roll-over ' + f1(t.byGrip) + '°, the wheel up to ' + f1(t.range) + '°); set by ' + t.limitedBy],
                ['Turn', 'radius ' + f1(t.radius) + ' m, side acceleration ' + f2(t.lateral) + ' of ' + f2(t.aLim) + ' m/s² the grip and roll-over allow'],
              ]));
            }
            items.push(h('p', { class: 'hint' }, 'The step is a sine-smooth rise of the ground under one wheel; the chassis over the wheel moves on its spring and damper (the game\'s rates from the part files). The score is the shock plus penalties for bottoming out, the wheel leaving the ground, weak or too strong damping and a spring sitting on its stops. Sliders are searched in the game\'s own steps. Not compared with a drive in the game.'));
            res.replaceChildren(...items);
          } catch (e) { st.className = 'status bad'; st.textContent = 'The search failed: ' + e.message; }
        }, 30);
      };
      return h('div', { class: 'card' }, h('h3', {}, 'Wheels: spring, damper, brakes and steering'),
        h('p', { class: 'hint' }, an.wheels.length + ' wheel(s) of ' + f1(an.mass) + ' t on ' + body.name + '. Tell it the ground you drive on and it finds the sliders.'),
        h('div', { class: 'row' },
          field('Step height m', num(W.bumpH, (v) => { W.bumpH = v === null ? 0.3 : Math.max(0.01, v); changed(); }, { size: 5, label: 'step height' })),
          field('Speed over it m/s', num(W.bumpV, (v) => { W.bumpV = v === null ? 5 : Math.max(0.5, v); changed(); }, { size: 5, label: 'step speed' })),
          field('Brake from m/s', num(W.brakeV, (v) => { W.brakeV = v === null ? 10 : Math.max(1, v); changed(); }, { size: 5, label: 'braking speed' })),
          field('Downhill °', num(W.slope, (v) => { W.slope = v === null ? 0 : v; changed(); }, { size: 4, label: 'slope' })),
          field('Turn at m/s', num(W.turnV, (v) => { W.turnV = v === null ? 5 : Math.max(0.5, v); changed(); }, { size: 4, label: 'turning speed' })),
          field('Touchdown m/s (gear)', num(W.sink, (v) => { W.sink = v === null ? 0 : Math.max(0, v); changed(); }, { size: 4, label: 'sink speed' })),
          h('button', { class: 'btn', type: 'button', onclick: run }, 'Find the best sliders')),
        st, res);
    }

    // ---- take-off -----------------------------------------------------------------------------------------------------------------
    function takeoffCard(craft, body) {
      const T = S().takeoff, res = h('div', {}), st = h('div', { class: 'status' });
      const run = () => {
        st.className = 'status'; st.textContent = 'Searching…'; res.replaceChildren(h('span'));
        setTimeout(() => {
          try {
            const m = Aero.build(craft, { gear: 'down' });
            const r = Aero.bestTakeoff(m, body, { fuel: T.fuel / 100, alt: T.alt, mu: T.mu, maxPitch: T.maxPitch, rate: T.rate });
            if (!r.best) { st.className = 'status bad'; st.textContent = 'The craft does not get off the ground here with these settings.'; return; }
            st.textContent = '';
            res.replaceChildren(
              kv([
                ['Raise the nose at', f0(r.best.rotate) + ' m/s, to ' + r.best.pitch + '°'],
                ['Ground run', f0(r.best.distance) + ' m in ' + f1(r.best.time) + ' s, lifting off at ' + f0(r.best.vRotate) + ' m/s'],
                ['A plain rotation (nose to 8° when the lift would carry the weight)', r.saved ? f0(r.saved.distance) + ' m, lifting off at ' + f0(r.saved.vRotate) + ' m/s' : '–'],
              ]),
              table(['Raise at m/s', 'Pitch °', 'Ground run m', 'Time s', 'Lift-off m/s'], r.rows.map((x, i) => ({ best: i === 0, cells: [f0(x.rotate), f0(x.pitch), f0(x.distance), f1(x.time), f0(x.vRotate)] }))),
              h('p', { class: 'hint' }, 'Full throttle, brakes off, nose level until the speed you see, then raised at ' + T.rate + '° per second. The tail clears the ground only up to a pitch that depends on your craft\'s geometry (set the highest pitch to that); nothing in the files gives it. Compare with the Aircraft tab\'s runway figure.'));
          } catch (e) { st.className = 'status bad'; st.textContent = 'The search failed: ' + e.message; }
        }, 30);
      };
      return h('div', { class: 'card' }, h('h3', {}, 'Take-off: when to rotate and how far'),
        h('div', { class: 'row' },
          field('Propellant %', num(T.fuel, (v) => { T.fuel = v === null ? 100 : Math.max(0, Math.min(100, v)); changed(); }, { size: 4, label: 'takeoff fuel' })),
          field('Runway height m', num(T.alt, (v) => { T.alt = v === null ? 70 : v; changed(); }, { size: 5, label: 'takeoff altitude' })),
          field('Rolling friction', num(T.mu, (v) => { T.mu = v === null ? 0.03 : v; changed(); }, { size: 5, label: 'takeoff friction' })),
          field('Highest pitch °', num(T.maxPitch, (v) => { T.maxPitch = v === null ? 15 : Math.max(3, v); changed(); }, { size: 4, label: 'highest pitch' })),
          field('Rotation rate °/s', num(T.rate, (v) => { T.rate = v === null ? 4 : Math.max(0.5, v); changed(); }, { size: 4, label: 'rotation rate' })),
          h('button', { class: 'btn', type: 'button', onclick: run }, 'Find the shortest run')),
        st, res);
    }

    // ---- servos -------------------------------------------------------------------------------------------------------------------
    function servoCard(craft, body) {
      const V = S().servo, res = h('div', {}), st = h('div', { class: 'status' });
      let rows = [];
      try { rows = Rb.check(craft, Aero.build(craft, {}), body, { fuel: F().fuel }).rows; } catch (e) { rows = []; }
      if (!rows.length) return null;
      if (V.idx >= rows.length) V.idx = 0;
      const row = rows[V.idx];
      if (V.to === null || V.from === null) { V.from = row.soft[0]; V.to = row.soft[1]; }
      const unit = row.kind === 'piston' ? 'm' : '°';
      const run = () => {
        st.className = 'status'; st.textContent = 'Searching…'; res.replaceChildren(h('span'));
        setTimeout(() => {
          try {
            const o = Rb.optimize(row, V.from, V.to, { objective: V.obj, maxTime: V.maxTime });
            if (!o.best) { st.className = 'status bad'; st.textContent = 'No setting moves this load from ' + V.from + unit + ' to ' + V.to + unit + ' without stalling, sagging or overshooting.'; return; }
            st.textContent = '';
            res.replaceChildren(
              kv([
                ['Traverse velocity / motor limit / damping', f0(o.best.rate) + (row.kind === 'piston' ? ' m/s' : ' °/s') + ' / ' + o.best.limit + '% / ' + o.best.damping + '%'],
                ['Move', f2(o.best.time) + ' s, overshoot ' + f2(o.best.overshoot) + unit + ', sag under load ' + f2(Math.abs(o.best.sag)) + unit],
                ['As saved in the craft', f0(o.saved.rate) + ' / ' + o.saved.limit + '% / ' + o.saved.damping + '%: ' + (o.saved.ok ? f2(o.saved.time) + ' s, overshoot ' + f2(o.saved.overshoot) + unit : 'does not reach the target')],
              ]),
              table(['Velocity', 'Limit %', 'Damping %', 'Time s', 'Overshoot'], o.rows.map((x, i) => ({ best: i === 0, cells: [f0(x.rate), String(x.limit), String(x.damping), f2(x.time), f2(x.overshoot)] }))));
          } catch (e) { st.className = 'status bad'; st.textContent = 'The search failed: ' + e.message; }
        }, 30);
      };
      return h('div', { class: 'card' }, h('h3', {}, 'Servos: speed, motor limit and damping'),
        h('div', { class: 'row' },
          field('Servo', select(rows.map((r, i) => [String(i), r.label + ' ' + (i + 1) + ' (' + r.id + ')']), String(V.idx), (v) => { V.idx = parseInt(v, 10); V.from = null; V.to = null; changed(); }, 'Servo')),
          field('From ' + unit, num(V.from, (v) => { V.from = v === null ? row.soft[0] : v; changed(); }, { size: 6, label: 'servo from' })),
          field('To ' + unit, num(V.to, (v) => { V.to = v === null ? row.soft[1] : v; changed(); }, { size: 6, label: 'servo to' })),
          field('Aim for', select([['fast', 'Least time'], ['frugal', 'Weakest motor that makes the time']], V.obj, (v) => { V.obj = v; changed(); }, 'Servo objective')),
          V.obj === 'frugal' ? field('Within s', num(V.maxTime, (v) => { V.maxTime = v === null ? 10 : Math.max(0.5, v); changed(); }, { size: 4, label: 'servo time' })) : null,
          h('button', { class: 'btn', type: 'button', onclick: run }, 'Find the best settings')),
        h('p', { class: 'hint' }, row.label + ' carrying ' + f1(row.movingMass) + ' t, ' + (row.kind === 'piston' ? 'force ' : 'torque ') + f1(row.load) + ' ' + row.unit + ' at the worst point of its travel when the craft sits upright; motor output at the saved sliders ' + f1(row.motor) + ' ' + row.unit + '. A setting is allowed when the load arrives within ' + (row.kind === 'piston' ? '1 cm' : '1°') + ' and overshoots by no more than that.'),
        st, res);
    }

    // ---- staging ------------------------------------------------------------------------------------------------------------------
    function stagingCard() {
      const G = S().staging, res = h('div', {}), st = h('div', { class: 'status' });
      const run = () => {
        st.className = 'status'; st.textContent = ''; res.replaceChildren(h('span'));
        try {
          const stages = G.stages.map((s) => ({ isp: s.isp, eps: s.eps, engine: s.engine, thrust: s.thrust || undefined }));
          const o = St.optimize(stages, G.dv, G.payload);
          if (!o.ok) { st.className = 'status bad'; st.textContent = o.reason; return; }
          const c = G.stages.length ? St.count(stages[stages.length - 1], G.dv, G.payload, 5) : null;
          res.replaceChildren(
            h('p', { class: 'status ok', text: 'Lift-off mass ' + f2(o.best.total) + ' t for a ' + f2(G.payload) + ' t payload' + (o.saving !== null ? ' (' + f1(o.saving * 100) + '% lighter than equal shares of the delta-v)' : '') + '.' }),
            table(['Stage', 'Delta-v m/s', 'Mass ratio', 'Propellant t', 'Dry t', 'Stage t', 'Start mass t', 'TWR'], o.best.rows.map((r, i) => ({ cells: [i === o.best.rows.length - 1 ? (i + 1) + ' (first to fire)' : String(i + 1), f0(r.dv), f2(r.ratio), f2(r.propellant), f2(r.dry), f2(r.mass), f2(r.startMass), r.twr === null ? '–' : f2(r.twr)] }))),
            c ? h('p', { text: 'Number of identical stages like the last one for this delta-v: ' + c.rows.map((r) => r.n + ' → ' + (r.total === null ? 'not possible' : f1(r.total) + ' t')).join(', ') + (c.bestN ? '. Lightest: ' + c.bestN + '.' : '.') }) : null);
        } catch (e) { st.className = 'status bad'; st.textContent = 'The calculation failed: ' + e.message; }
      };
      return h('div', { class: 'card' }, h('h3', {}, 'Staging: split the delta-v for the lightest rocket'),
        h('p', { class: 'hint' }, 'List the stages from the top (fires last) to the bottom (fires first). Engine mass is the fixed part of the stage; structure share is tank mass over tank plus propellant (a KSP tank is 0.11: 1 part dry to 8 of fuel). Add the gravity and drag losses to the delta-v (about 3400 m/s to orbit round Kerbin).'),
        h('div', { class: 'row' },
          field('Delta-v m/s', num(G.dv, (v) => { G.dv = v === null ? 4500 : Math.max(10, v); changed(); }, { size: 6, label: 'staging delta-v' })),
          field('Payload t', num(G.payload, (v) => { G.payload = v === null ? 1 : Math.max(0.001, v); changed(); }, { size: 6, label: 'payload' })),
          h('button', { class: 'btn small', type: 'button', onclick: () => { G.stages.unshift(Object.assign({}, G.stages[0] || { isp: 345, eps: 0.11, engine: 0.5, thrust: 0 })); changed(); } }, 'Add a stage on top'),
          G.stages.length > 1 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { G.stages.shift(); changed(); } }, 'Remove the top stage') : null),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Stage', 'Isp s', 'Structure share', 'Engine mass t', 'Thrust kN (for TWR)'].map((t) => h('th', { text: t })))),
          h('tbody', {}, G.stages.map((s, i) => h('tr', {}, h('td', { text: String(i + 1) + (i === G.stages.length - 1 ? ' (first)' : '') }),
            h('td', {}, num(s.isp, (v) => { s.isp = v === null ? 345 : Math.max(50, v); changed(); }, { size: 5, label: 'Isp ' + (i + 1) })),
            h('td', {}, num(s.eps, (v) => { s.eps = v === null ? 0.11 : Math.min(0.6, Math.max(0.01, v)); changed(); }, { size: 5, label: 'structure share ' + (i + 1) })),
            h('td', {}, num(s.engine, (v) => { s.engine = v === null ? 0 : Math.max(0, v); changed(); }, { size: 5, label: 'engine mass ' + (i + 1) })),
            h('td', {}, num(s.thrust, (v) => { s.thrust = v === null ? 0 : Math.max(0, v); changed(); }, { size: 6, label: 'thrust ' + (i + 1) }))))))),
        h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: run }, 'Find the best split')),
        st, res);
    }

    // ---- the map ------------------------------------------------------------------------------------------------------------------
    function mapCard() {
      return h('div', { class: 'card' }, h('h3', {}, 'Every optimiser in the app'),
        h('p', { class: 'hint' }, 'The cards below are new on this tab; the others live where their data is. Each button opens that tab.'),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Calculator', 'Picks', ''].map((t) => h('th', { text: t })))),
          h('tbody', {}, MAP.map((m) => h('tr', {}, h('td', { text: m[0] }), h('td', { text: m[2] }), h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => App.activate(m[1]) }, 'Open'))))))));
    }

    function render() {
      const s = S();
      const parts = [craftCard()];
      const entry = entryOf();
      if (entry) {
        let craft = null;
        try { craft = Craft.parseCraft(entry.text); } catch (e) { parts.push(h('div', { class: 'status bad', text: 'Could not read that craft: ' + e.message })); }
        if (craft) {
          const body = bodyOf(s.body);
          parts.push(wheelsCard(craft, body));
          if (App.world.index.get(s.body) && window.KSPReentry.hasAtmosphere(s.body)) parts.push(takeoffCard(craft, body));
          const sc = servoCard(craft, body);
          if (sc) parts.push(sc);
        }
      }
      parts.push(stagingCard(), mapCard());
      out.replaceChildren(...parts.filter(Boolean));
    }
    render();
    return { update: render };
  }

  App.registerTab('optimize', 'Best settings', build, 'antennas');
})();
