// SPDX-License-Identifier: AGPL-3.0-or-later
/* Maneuvers tab: gravity assists, aerobraking, how long an orbit lasts in an atmosphere, when to light the engine for a burn, how fast a rocket turns in space, and the delta-v table
 * of the system. Uses js/maneuver.js and js/handling.js (patched conics, a point-mass drag model, reaction-wheel torque over the moment of inertia; the page says what each leaves out). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Man = window.KSPManeuver;
  const Hand = window.KSPHandling;
  const Craft = window.KSPCraft;
  const Lab = window.KSPLab;
  const h = App.h;
  const km = (m) => (m / 1000).toFixed(m / 1000 < 100 ? 1 : 0) + ' km';
  const ms = (v) => (Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US')) + ' m/s';
  const dur = (s) => (!isFinite(s) ? 'for ever' : s < 7200 ? (s / 60).toFixed(0) + ' min' : s < 21600 * 3 ? (s / 3600).toFixed(1) + ' h' : (s / 21600).toFixed(1) + ' days (6 h)');
  let mapCache = null;

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.maneuver;
    const changed = () => { App.saveState(); render(); };
    const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
    const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((t, i) => h('th', { class: i > 0 ? 'num' : '', text: t })))),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.best ? 'best' : '' }, r.cells.map((c, i) => h('td', { class: i > 0 ? 'num' : '', text: c })))))));
    const num = (obj, key, label, size) => {
      const i = h('input', { type: 'text', value: String(obj[key]), size: size || 7, 'aria-label': label, spellcheck: 'false' });
      i.addEventListener('change', () => { const v = parseFloat(i.value.replace(',', '.')); if (isFinite(v)) obj[key] = v; changed(); });
      return i;
    };
    const sel = (value, opts, onChange, label) => { const e = h('select', { 'aria-label': label }, opts.map((o) => h('option', { value: String(o[0]), text: o[1] }))); e.value = String(value); e.addEventListener('change', () => onChange(e.value)); return e; };

    function assistCard(s) {
      const W = App.world, bodies = Array.from(W.index.values()).filter((b) => b.parentBody);
      const a = s.assist;
      if (!W.index.get(a.body) || !W.index.get(a.body).parentBody) a.body = 'Mun';
      const b = W.index.get(a.body), star = b.parentBody, bodyR = b.orbit.a, bodySpeed = Math.sqrt(star.gm / bodyR);
      const f = Man.flyby({ gm: b.gm, radius: b.radius, atmo: b.hasAtmo ? b.atmo : 0, vinf: a.vinf, alt: a.alt * 1000, bodySpeed: bodySpeed, bodyRadius: bodyR, star: star.gm, angle: a.angle });
      const wantRp = Man.periapsisForTurn(b.gm, a.vinf, a.turn);
      const ord = (o) => (o.escape ? 'escape orbit' : o.pe < star.radius ? 'falls into ' + star.name + ' (periapsis inside the planet)' : km(o.pe - star.radius) + ' × ' + km(o.ap - star.radius) + ' above ' + star.name);
      const rows = [
        { cells: ['Before the pass', ms(f.before.speed), ord(f.before.orbit)] },
        { best: f.best === 'left', cells: ['Pass on one side (turns to the left of the arrival)', ms(f.left.speed), ord(f.left.orbit)] },
        { best: f.best === 'right', cells: ['Pass on the other side', ms(f.right.speed), ord(f.right.orbit)] },
      ];
      return h('div', { class: 'card' }, h('h2', { text: 'Gravity assist' }),
        h('p', { class: 'hint', text: 'A pass of a world on a hyperbola turns the craft\'s velocity relative to it and keeps its speed relative to it; seen from the star, the turn adds or removes speed. Give the speed you arrive at relative to the world, how close you pass and the angle between your relative velocity and the world\'s own motion (180° = you meet it head on, 0° = you come up behind it). The world is taken to move on a circle at its orbit\'s size, and the sphere-of-influence hand-over is the game\'s patched-conic one.' }),
        h('div', { class: 'row' }, field('World', sel(a.body, bodies.map((x) => [x.id, x.name]), (v) => { a.body = v; changed(); }, 'Flyby world')),
          field('Speed at infinity m/s', num(a, 'vinf', 'Speed relative to the world', 7)), field('Periapsis altitude km', num(a, 'alt', 'Periapsis altitude', 7)), field('Arrival angle °', num(a, 'angle', 'Arrival angle', 5)),
          field('Turn wanted °', num(a, 'turn', 'Turn wanted', 5))),
        h('p', { text: 'Turn ' + f.turn.toFixed(1) + '° (the most this world gives at this speed: ' + f.maxTurn.toFixed(1) + '° at the lowest safe pass, ' + km(f.minRp - b.radius) + ' up). Speed at periapsis ' + ms(f.periapsisSpeed) + '. ' +
          (f.ok ? '' : 'That periapsis is below the lowest safe one (inside the air or too close to the ground). ') +
          (wantRp === null ? '' : 'A turn of ' + a.turn + '° needs a periapsis at ' + km(wantRp - b.radius) + (wantRp < f.minRp ? ' (too low: the world cannot turn you that far at this speed)' : '') + '.') }),
        table(['Seen from ' + star.name, 'Speed', 'Orbit after'], rows),
        h('p', { class: 'hint', text: 'Best side: ' + (f.gain >= 0 ? 'gains ' : 'loses ') + ms(Math.abs(f.gain)) + (f.gain >= 0 ? '' : ' at most') + ' (the other side changes the speed by ' + ms(f.loss) + '). Not included: a world on an eccentric orbit moves at a different speed and distance from the circle used here; the pass itself is one hyperbola with no n-body effects, as in the game.' }));
    }

    function airCard(s) {
      const W = App.world, wet = Array.from(W.index.values()).filter((b) => b.parentBody && b.hasAtmo);
      const a = s.air;
      if (!wet.some((b) => b.id === a.body)) a.body = 'Kerbin';
      const b = W.index.get(a.body), body = { id: b.id, gm: b.gm, radius: b.radius, atmo: b.atmo };
      const rA = b.radius + a.ap * 1000, rP = b.radius + a.pe * 1000;
      const ab = Man.aerobrake({ body: body, ap: Math.max(rA, rP), pe: Math.min(rA, rP), beta: a.beta, targetAp: b.radius + a.target * 1000, max: 40 });
      const one = Man.periapsisFor(body, Math.max(rA, rP), b.radius + a.target * 1000, a.beta);
      const life = Man.lifetime({ body: body, ap: Math.max(rA, rP), pe: Math.min(rA, rP), beta: a.beta });
      const rows = ab.passes.map((p) => ({ cells: [String(p.n), p.noContact ? 'does not reach the air' : p.crashed ? 'falls into the ground' : km(p.minAlt) + ' up', p.noContact || p.crashed ? '–' : p.peakG.toFixed(2) + ' g', p.noContact || p.crashed ? '–' : p.peakQ.toFixed(1) + ' kPa',
        p.noContact || p.crashed ? '–' : ms(p.dv), p.crashed || p.escaped || p.noContact ? (p.escaped ? 'escapes' : '–') : km(p.pe - b.radius) + ' × ' + km(p.ap - b.radius), p.period ? dur(p.period) : '–'] }));
      return h('div', { class: 'card' }, h('h2', { text: 'Aerobraking and orbit lifetime' }),
        h('p', { class: 'hint', text: 'Drag from the world\'s own air curves (the Reentry tab\'s), with the game\'s law, deceleration = density × speed² / (2 × β), where β is the craft\'s mass divided by drag coefficient × area (kg/m²). One constant β stands in for the game\'s drag cubes, which change with Mach number and with the way the craft points, so use this to choose how deep to aim and how many passes it takes, and the Aircraft tab\'s entry card for the heating. Heavy, compact craft (large β) cut through the air; light, broad ones (small β) brake quickly.' }),
        h('div', { class: 'row' }, field('World', sel(a.body, wet.map((x) => [x.id, x.name]), (v) => { a.body = v; changed(); }, 'Aerobrake world')),
          field('Apoapsis altitude km', num(a, 'ap', 'Apoapsis altitude', 8)), field('Periapsis altitude km', num(a, 'pe', 'Periapsis altitude', 7)), field('β kg/m²', num(a, 'beta', 'Ballistic coefficient', 6)),
          field('Wanted apoapsis km', num(a, 'target', 'Wanted apoapsis altitude', 8))),
        h('p', { text: (one ? (one.enough ? 'Even grazing the top of the air (' + km(one.alt) + ') gives the wanted apoapsis in one pass.' : 'One pass to the wanted apoapsis needs a periapsis near ' + km(one.alt) + '.') : 'One pass cannot reach the wanted apoapsis without hitting the ground: use several shallower ones.') + ' The atmosphere reaches ' + km(b.atmo) + '.' }),
        rows.length ? table(['Pass', 'Lowest point', 'Peak load', 'Peak pressure', 'Speed lost', 'Orbit after (pe × ap)', 'Period'], rows) : null,
        h('p', { class: ab.done ? '' : 'hint', text: ab.done ? 'Done after ' + ab.passes.length + ' passes (' + dur(ab.passes[ab.passes.length - 1].t) + '). The periapsis sinks a little each pass; raise it with a small burn at the apoapsis if the load grows.' : ab.crashed ? 'Falls into the ground on pass ' + ab.passes.length + ': aim higher.' : 'The wanted apoapsis is not reached in ' + ab.passes.length + ' passes.' }),
        h('p', { text: 'How long this orbit lasts at β = ' + a.beta + ': ' + (life.outcome === 'stable' ? 'it never reaches the air, so it lasts for ever.' : life.outcome === 'decays' ? dur(life.seconds) + ' (' + life.orbits + ' orbits) until it falls into the ground.' : 'more than the search limit (' + dur(life.seconds) + ').') }));
    }

    function craftPicker(bb) {
      const F = App.state.flight, crafts = F.crafts || [];
      const file = h('input', { type: 'file', accept: '.craft', 'aria-label': 'KSP craft file for the burn', class: 'visually-hidden' });
      file.addEventListener('change', () => {
        const f = file.files[0];
        if (f) f.text().then((t) => { const c = Craft.parseCraft(t); if (c.parts.length) { F.crafts.push({ id: F.nextId++, name: c.name && !/^#autoLOC/.test(c.name) ? c.name : f.name.replace(/\.craft$/i, ''), text: t, flipUp: false }); if (F.crafts.length > 8) F.crafts = F.crafts.slice(-8); bb.craft = F.crafts[F.crafts.length - 1].id; changed(); } });
        file.value = '';
      });
      const entry = crafts.find((c) => c.id === bb.craft) || null;
      return { entry: entry, controls: [field('Rocket', sel(entry ? entry.id : '', [['', 'choose a craft']].concat(crafts.map((c) => [c.id, c.name])), (v) => { bb.craft = v === '' ? null : +v; changed(); }, 'Craft for the burn')),
        h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Import .craft…'), file] };
    }

    /** Where a craft can keep science data and what the game lets you move between the parts. */
    function storageCard(s) {
      const bb = s.store || (s.store = { craft: null }), pick = craftPicker(bb), entry = pick.entry;
      const head = [h('h2', { text: 'Science storage on a craft' }),
        h('p', { class: 'hint', text: 'Every part that can keep experiment data, with its rules from the part file: how many entries it holds (0 = no limit), whether it takes the same subject twice, whether kerbals must be outside within reach to move data, and whether data can be moved to or from other parts in flight. The Mobile Processing Lab also holds data to process (its storage in Mits).' }),
        h('div', { class: 'row' }, pick.controls)];
      if (!entry) return h('div', { class: 'card' }, head);
      let list;
      try { list = Lab.containers(Craft.parseCraft(entry.text)); } catch (e) { return h('div', { class: 'card' }, head, h('div', { class: 'status bad', text: 'Could not read the craft: ' + e.message })); }
      if (!list.length) return h('div', { class: 'card' }, head, h('p', { text: 'No part of this craft keeps science data.' }));
      const yn = (b) => (b ? 'yes' : 'no');
      const moves = [];
      for (const a of list) for (const b2 of list) if (a !== b2 && a.tout && b2.tin) moves.push(a.name + ' \u2192 ' + b2.name);
      return h('div', { class: 'card' }, head,
        table(['Part', 'Entries', 'Repeats', 'Needs EVA', 'Reach m', 'Moves out', 'Takes moves in', 'Lab storage Mit'], list.map((c) => ({ cells: [c.name, c.cap || 'no limit', yn(c.repeats), yn(c.eva), String(c.range), yn(c.tout), yn(c.tin), c.lab ? String(c.lab) : '\u2013'] }))),
        h('p', { text: moves.length ? 'Data can be moved in flight: ' + Array.from(new Set(moves)).slice(0, 8).join('; ') + '.' : 'No part allows data to be moved to another in flight: a crew member has to carry it on a spacewalk, or you send it from the experiment to the lab.' }));
    }

    function burnCard(s) {
      const bb = s.burn, pick = craftPicker(bb), entry = pick.entry;
      const head = [h('h2', { text: 'When to start a burn' }),
        h('p', { class: 'hint', text: 'Pick a rocket and the delta-v of the manoeuvre. The page works out how long the engines must run, using the stage list (each stage\'s thrust and mass flow), and how long before the manoeuvre node the burn must start so that it is centred on the node (half the delta-v before it, half after: the usual rule). The stock game has no engine ignition limits or ullage, so every stage lights when you stage.' }),
        h('div', { class: 'row' }, pick.controls, field('Delta-v m/s', num(bb, 'dv', 'Delta-v of the burn', 7)), field('Gravity m/s²', num(bb, 'g', 'Gravity at the start of the burn', 6)))];
      if (!entry) return h('div', { class: 'card' }, head, h('p', { class: 'hint', text: 'Import a .craft file (it is shared with the Aircraft, Rover and Missions tabs).' }));
      let st, plan;
      try { st = Craft.stages(Craft.parseCraft(entry.text), { gravity: bb.g }); plan = Man.burnSchedule(st, bb.dv); } catch (e) { return h('div', { class: 'card' }, head, h('div', { class: 'status bad', text: 'Could not read that craft: ' + e.message })); }
      const rows = st.filter((x) => x.dv > 0).map((x) => ({ cells: ['Stage ' + x.stage, ms(x.dv), x.time ? dur(x.time) : '–', x.thrust.toFixed(0) + ' kN', x.m0.toFixed(2) + ' → ' + x.m1.toFixed(2) + ' t', (x.thrust / x.m0 / bb.g).toFixed(2)] }));
      return h('div', { class: 'card' }, head,
        h('p', { class: plan.enough ? '' : 'status bad', text: plan.enough ? 'A burn of ' + ms(bb.dv) + ' takes ' + dur(plan.time) + ' over ' + plan.stages + ' stage' + (plan.stages === 1 ? '' : 's') + '. Start it ' + dur(plan.startBefore) + ' before the node (centred on it). Acceleration goes from ' + plan.accel0.toFixed(1) + ' to ' + plan.accelEnd.toFixed(1) + ' m/s² over the burn.' :
          'This rocket has only ' + ms(bb.dv - plan.short) + ' of delta-v in its stages; ' + ms(plan.short) + ' is missing.' }),
        rows.length ? table(['Stage', 'Delta-v', 'Burn time', 'Thrust (vac)', 'Mass', 'Thrust/weight'], rows) : null);
    }

    /** The RCS thrusters of the craft: torque about each axis from where the thrusters actually sit, the push left over when they fire for a turn, and the time to turn with them. */
    function rcsBlock(r, dps, sec) {
      const L = r.rcs.layout;
      if (!L) return h('p', { class: 'hint', text: 'No RCS thrusters on this craft (the part models list where each one sits; none found).' });
      const kn = (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1));
      const axisRows = ['pitch', 'yaw', 'roll'].map((k) => {
        const q = L.rot[k], leak = Math.max(q.leakPlus, q.leakMinus);
        return { cells: [k[0].toUpperCase() + k.slice(1), kn(q.plus) + ' / ' + kn(q.minus) + ' kN m', dps(L.accel[k]), leak < 0.005 ? 'none' : kn(leak) + ' kN of net push (' + Math.round((leak / L.total) * 100) + '% of every thruster at full)'] };
      });
      const tr = ['right', 'up', 'forward'].map((k) => { const q = L.trans[k]; return { cells: [k === 'right' ? 'Sideways (left/right)' : k === 'up' ? 'Up/down' : 'Forward/back', kn(q.plus) + ' / ' + kn(q.minus) + ' kN', Math.max(q.twistPlus, q.twistMinus) < 0.005 ? 'none' : kn(Math.max(q.twistPlus, q.twistMinus)) + ' kN m of turning torque'] }; });
      return h('div', {},
        h('h3', { text: 'RCS: ' + L.thrusters + ' thruster' + (L.thrusters === 1 ? '' : 's') + ' on ' + L.parts + ' part' + (L.parts === 1 ? '' : 's') }),
        h('p', { class: 'hint', text: 'Each thruster pushes the craft along the opposite of its nozzle direction with its rated thrust, at its place in the craft; its torque is that force times its distance from the centre of mass (' + (L.cm.map((x) => x.toFixed(2)).join(', ')) + ' m in the craft frame), read from the part models. Capacity is the sum over the thrusters that help the turn, in the two senses. "Leaves over" is the push that remains when exactly those thrusters fire: thrusters all on one side make the craft drift as it turns.' }),
        table(['Turn about', 'Torque (+ / −)', 'Turning acceleration', 'Leaves over'], axisRows),
        table(['Push along', 'Force (+ / −)', 'Turning torque it leaves'], tr),
        L.turns && L.turns.length ? table(['Turn', 'Pitch', 'Yaw', 'Roll'], L.turns.map((t) => ({ cells: [t.angle + '° with RCS', sec(t.pitch), sec(t.yaw), sec(t.roll)] }))) : null);
    }

    function turnCard(s) {
      const bb = s.burn, entry = (App.state.flight.crafts || []).find((c) => c.id === bb.craft) || null;
      const head = [h('h2', { text: 'Turning in space (reaction wheels and RCS)' }),
        h('p', { class: 'hint', text: 'For the rocket chosen above. The reaction wheels of every part (command pods, probe cores, SAS modules; read from the part files) give a torque about each axis; dividing by the craft\'s moment of inertia (each part as a point mass) gives how fast it can speed up its turn, and a turn from rest to rest takes twice the square root of the angle over that acceleration. RCS is given as the delta-v its monopropellant holds; how hard the thrusters push in a direction and the torque they add depend on where each thruster sits inside its model file, which is not computed. The game\'s own SAS limits are not modelled.' }),
        h('div', { class: 'row' }, field('Propellant left %', num(bb, 'fuel', 'Propellant left for the turning figures', 5)))];
      if (!entry) return h('div', { class: 'card' }, head, h('p', { class: 'hint', text: 'Choose a rocket in the card above.' }));
      let r;
      try { r = Hand.handling(Craft.parseCraft(entry.text), { fuel: Math.max(0, Math.min(1, (bb.fuel === undefined ? 100 : bb.fuel) / 100)) }); } catch (e) { return h('div', { class: 'card' }, head, h('div', { class: 'status bad', text: 'Could not read that craft: ' + e.message })); }
      const dps = (v) => (v === null ? 'no torque' : v.toFixed(2) + ' °/s²');
      const sec = (v) => (v === null ? '–' : v < 90 ? v.toFixed(1) + ' s' : (v / 60).toFixed(1) + ' min');
      return h('div', { class: 'card' }, head,
        h('p', { text: r.wheels.parts + ' part' + (r.wheels.parts === 1 ? '' : 's') + ' with reaction wheels: ' + r.wheels.pitch + ' kN m in pitch, ' + r.wheels.yaw + ' in yaw, ' + r.wheels.roll + ' in roll, drawing up to ' + r.wheels.ec.toFixed(2) + ' charge per second. The craft weighs ' + r.mass.toFixed(1) + ' t.' + (r.wheels.parts === 0 ? ' No reaction wheel: it can only turn with RCS or control surfaces.' : '') }),
        table(['Axis', 'Moment of inertia', 'Turning acceleration'], [
          { cells: ['Pitch', r.inertia.pitch.toFixed(1) + ' t m²', dps(r.accel.pitch)] }, { cells: ['Yaw', r.inertia.yaw.toFixed(1) + ' t m²', dps(r.accel.yaw)] }, { cells: ['Roll', r.inertia.roll.toFixed(1) + ' t m²', dps(r.accel.roll)] }]),
        table(['Turn', 'Pitch', 'Yaw', 'Roll'], r.turns.map((t) => ({ cells: [t.angle + '°', sec(t.pitch), sec(t.yaw), sec(t.roll)] }))),
        h('p', { text: 'Charge: ' + r.power.stored.toFixed(0) + ' units stored; the wheels draw up to ' + r.power.wheelsDraw.toFixed(2) + ' per second' + (r.power.minutesOnBatteries !== null ? ' (' + (r.power.minutesOnBatteries < 600 ? r.power.minutesOnBatteries.toFixed(0) + ' min' : '10 h and more') + ' of full use on the batteries alone)' : '') +
          '. ' + (r.power.alternatorParts ? r.power.alternatorParts + ' engine' + (r.power.alternatorParts === 1 ? '' : 's') + ' with alternators make up to ' + r.power.alternatorsFull.toFixed(1) + ' per second at full throttle (in proportion to the throttle)' + (r.power.throttleToCover !== null ? '; ' + Math.round(r.power.throttleToCover * 100) + ' % throttle covers the wheels.' : '.') : 'No engine with an alternator.') }),
        rcsBlock(r, dps, sec),
        h('p', { class: 'hint', text: r.rcs.monoUnits > 0 ? 'Monopropellant on board: ' + r.rcs.monoUnits.toFixed(0) + ' units (' + (r.rcs.monoMass * 1000).toFixed(0) + ' kg), worth ' + r.rcs.dv.toFixed(1) + ' m/s of RCS delta-v at ' + r.rcs.isp + ' s.' : 'No monopropellant on board.' }));
    }

    function mapCard(s) {
      const btn = h('button', { class: 'btn', type: 'button', onclick: () => {
        btn.disabled = true; btn.textContent = 'Working…';
        setTimeout(() => { try { mapCache = Man.deltaVMap(App.world, { park: s.map.park, ut: App.state.scenario.ut || 0 }); } catch (e) { mapCache = { error: e.message }; } render(); }, 30);
      } }, mapCache ? 'Compute again' : 'Compute the table');
      let rows = null;
      if (mapCache && !mapCache.error) rows = mapCache.map((r) => ({ cells: [r.name + (r.parent !== 'Kerbol' ? ' (' + r.parent + ')' : ''), km(r.lowAlt), ms(r.vcirc), r.up === null ? '–' : ms(r.up), r.down === null ? (r.gas ? 'no surface' : 'air and parachutes') : ms(r.down),
        r.transfer && r.transfer.dv ? ms(r.transfer.dv) : r.transfer && r.transfer.error ? r.transfer.error : '–', r.transfer && r.transfer.days ? r.transfer.days.toFixed(0) + ' days' : '–'] }));
      return h('div', { class: 'card' }, h('h2', { text: 'Delta-v table of the system' }),
        h('p', { class: 'hint', text: 'From a ' + s.map.park + ' km orbit of Kerbin to a low orbit of every world, and from that orbit down to the surface and back up. Transfers are the cheapest windows found (the Launch windows tab\'s Lambert search, capture burn included; for a moon of another planet the planet is reached first). The climb is the Missions tab\'s simulated ascent at thrust-to-weight 1.5, so it already includes gravity and drag losses; the landing is the circular speed, which a suicide burn from orbit cannot beat, and bodies with air are landed with a heat shield and parachutes, not a burn. Flight times are in 6-hour days.' }),
        h('div', { class: 'row' }, field('Parking orbit km', num(s.map, 'park', 'Parking orbit altitude', 5)), btn),
        mapCache && mapCache.error ? h('div', { class: 'status bad', text: mapCache.error }) : null,
        rows ? table(['World', 'Low orbit', 'Orbital speed', 'Surface to orbit', 'Orbit to surface', 'From Kerbin orbit', 'Flight'], rows) : null);
    }

    function render() {
      const s = S();
      out.replaceChildren(assistCard(s), airCard(s), burnCard(s), storageCard(s), turnCard(s), mapCard(s));
    }
    render();
    return { update: render };
  }

  App.registerTab('maneuver', 'Maneuvers', build, 'antennas');
})();
