// SPDX-License-Identifier: AGPL-3.0-or-later
/* Rendezvous tab: pick two vessels of the Scenario (a chaser and a target orbiting the same body) and get the phase angle, the plane-change burn, a phasing orbit, the cheapest
 * intercept over a search, and the terminal approach to docking. Uses js/rendezvous.js (two-body, impulsive). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Orb = window.KSPOrbits;
  const Core = window.KSPCore;
  const Rv = window.KSPRendezvous;
  const Dk = window.KSPDocking;
  const CD = window.KSPCareerData;
  const Craft = window.KSPCraft;
  const Aero = window.KSPAero;
  const h = App.h;
  const ms = (v) => v.toFixed(v < 10 ? 1 : 0) + ' m/s';

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.rendezvous;
    const changed = () => { App.saveState(); render(); };
    const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
    const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((t, i) => h('th', { class: i > 0 ? 'num' : '', text: t })))),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.best ? 'best' : '' }, r.cells.map((c, i) => h('td', { class: i > 0 ? 'num' : '', text: c })))))));

    function render() {
      const s = S(), W = App.world, Sc = window.KSPScenario;
      const nodes = (App.state.scenario.nodes || []).filter((n) => n.loc && n.loc.type === 'orbit' && W.index.get(n.loc.body));
      const head = h('div', { class: 'card' }, h('h2', { text: 'Rendezvous and docking' }),
        h('p', { class: 'hint', text: 'Put the two vessels in the Scenario tab (orbits about the same body), pick the chaser and the target, and this page gives the phase angle, the plane change, a phasing orbit, the cheapest way to intercept and the final approach. Two-body, impulsive burns at the scenario time; budget extra for steering and for your own engines\' thrust.' }));
      if (nodes.length < 2) { out.replaceChildren(head, h('p', { class: 'hint', text: 'Add at least two vessels in orbit in the Scenario tab.' })); return; }
      if (!nodes.some((n) => String(n.id) === s.chaser)) s.chaser = String(nodes[0].id);
      if (!nodes.some((n) => String(n.id) === s.target)) s.target = String(nodes[nodes.length > 1 ? 1 : 0].id);
      const sel = (key, label) => { const e = h('select', { 'aria-label': label }, nodes.map((n) => h('option', { value: String(n.id), text: n.name + ' (' + n.loc.body + ')' }))); e.value = s[key]; e.addEventListener('change', () => { s[key] = e.value; changed(); }); return e; };
      const num = (key, label, size) => { const i = h('input', { type: 'text', value: String(s[key]), size: size || 7, 'aria-label': label, spellcheck: 'false' }); i.addEventListener('change', () => { s[key] = i.value; changed(); }); return i; };
      const nc = nodes.find((n) => String(n.id) === s.chaser), nt = nodes.find((n) => String(n.id) === s.target);
      const parts = [head, h('div', { class: 'card' }, h('div', { class: 'row' }, field('Chaser', sel('chaser', 'Chaser vessel')), field('Target', sel('target', 'Target vessel')),
        field('Lowest safe radius above the surface', num('safe', 'Lowest safe altitude', 8)), field('Final approach from', num('approachFrom', 'Approach start distance', 8)),
        field('Top closing speed m/s', num('maxSpeed', 'Top closing speed', 5)), field('Port speed m/s', num('portSpeed', 'Docking port speed', 5))))];
      if (nc.loc.body !== nt.loc.body) { parts.push(h('p', { class: 'status bad', role: 'status', text: 'The two vessels orbit different bodies (' + nc.loc.body + ', ' + nt.loc.body + '). A rendezvous needs the same body: use Launch windows to get there first.' })); out.replaceChildren(...parts); return; }
      const body = W.index.get(nc.loc.body), t0 = App.state.scenario.ut;
      const oc = Sc.toSimNode(nc).loc.orbit, ot = Sc.toSimNode(nt).loc.orbit;
      const rel = Rv.relative(oc, ot, body.gm, t0);
      const safe = Core.parseDistance(s.safe), minR = body.radius + (safe > 0 ? safe : (body.atmo || 0) + 10000);
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'Where the two orbits stand' }),
        h('p', { text: 'At ' + Orb.formatUT(t0) + ': the target is ' + rel.phaseDeg.toFixed(1) + '° ahead of the chaser along its path (' + (rel.distance / 1000).toFixed(1) + ' km apart, relative speed ' + ms(rel.relSpeed) + '). Relative inclination ' + rel.inclinationDeg.toFixed(2) + '°. ' +
          (isFinite(rel.synodic) ? 'The synodic period (the target comes round again) is ' + Orb.formatDuration(rel.synodic) + '.' : 'The periods are equal, so the gap never closes by itself.') })));
      if (rel.nodes) {
        parts.push(h('div', { class: 'card' }, h('h3', { text: 'Plane change' }),
          table(['Node', 'At', 'Radius', 'Burn (normal)'], rel.nodes.map((n, i) => ({ best: n.dv === Math.min(...rel.nodes.map((x) => x.dv)), cells: [i === 0 ? 'First' : 'Second', Orb.formatUT(n.t), (n.radius / 1000).toFixed(0) + ' km', ms(n.dv)] }))),
          h('p', { class: 'hint', text: 'A normal (or anti-normal) burn at either place where the chaser\'s path crosses the target\'s plane turns the orbit into the target\'s plane: 2·v·sin(i/2). Do it at the higher point of an eccentric orbit, where the speed is lowest. The intercept search below includes the plane change in its Lambert arc, so do not add the two.' })));
      }
      // near-circular, near-coplanar: phasing orbit
      const rc = (oc.a * (1 + oc.e)), rt2 = ot.a * (1 + ot.e);
      if (oc.e < 0.05 && ot.e < 0.05 && rel.inclinationDeg < 1 && Math.abs(rc - rt2) / rc < 0.02) {
        const ph = Rv.phasing({ r: oc.a, phase: rel.phase }, body.gm, minR, 6);
        parts.push(h('div', { class: 'card' }, h('h3', { text: 'Phasing orbit (same orbit, different place)' }),
          table(['Laps', 'Burn', 'Direction', 'Phasing orbit (low × high)', 'Period', 'Time to rendezvous', 'Total (burn and re-circularise)'], ph.map((r) => ({ best: false,
            cells: [String(r.laps) + (r.ok ? '' : ' (dips too low)'), ms(r.dv), r.direction, ((r.periapsis - body.radius) / 1000).toFixed(0) + ' × ' + ((r.apoapsis - body.radius) / 1000).toFixed(0) + ' km', Orb.formatDuration(r.period), Orb.formatDuration(r.time), ms(r.total)] }))),
          h('p', { class: 'hint', text: 'Burn here, fly the given number of laps, and burn the opposite way at the same point: you arrive back in the same orbit with the target next to you. More laps cost less speed but take longer. Rows marked "dips too low" put the low point under the lowest safe altitude you set.' })));
      }
      // intercept search
      const go = h('button', { class: 'btn primary', type: 'button' }, 'Search the cheapest intercept');
      const box = h('div', {});
      go.addEventListener('click', () => {
        box.replaceChildren(h('p', { class: 'hint', text: 'Searching…' }));
        setTimeout(() => {
          const rows = Rv.intercept(oc, ot, body.gm, t0, {});
          if (!rows.length) { box.replaceChildren(h('p', { class: 'hint', text: 'No transfer found. Try moving the vessels apart.' })); return; }
          box.replaceChildren(table(['Burn at', 'Arrive', 'Flight', 'Burn to leave', 'Burn to match', 'Total'], rows.map((r, i) => ({ best: i === 0,
            cells: [Orb.formatUT(r.depart), Orb.formatUT(r.arrive), Orb.formatDuration(r.tof), ms(r.dv1), ms(r.dv2), ms(r.total)] }))),
          h('p', { class: 'hint', text: 'A Lambert arc from the chaser\'s place to the target\'s place at arrival, over waiting times up to one synodic period, cheapest first. "Burn to match" cancels the relative speed when you meet: after it you are alongside the target. Plane change is included.' }));
        }, 20);
      });
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'Cheapest intercept' }), h('div', { style: 'margin-bottom:8px' }, go), box));
      // terminal approach
      const d0 = Core.parseDistance(s.approachFrom);
      if (d0 > 0) {
        const ap = Rv.approach(d0, { maxSpeed: parseFloat(s.maxSpeed) || 5, portSpeed: parseFloat(s.portSpeed) || 0.3 });
        parts.push(h('div', { class: 'card' }, h('h3', { text: 'Final approach' }),
          table(['Step', 'From', 'To', 'Speed', 'Time'], ap.legs.map((l) => ({ cells: [l.label, l.from >= 1000 ? (l.from / 1000).toFixed(1) + ' km' : l.from.toFixed(0) + ' m', l.to >= 1000 ? (l.to / 1000).toFixed(1) + ' km' : l.to.toFixed(0) + ' m', l.speed.toFixed(2) + ' m/s', Orb.formatDuration(l.time)] }))),
          h('p', { text: 'About ' + ms(ap.dv) + ' of RCS speed and ' + Orb.formatDuration(ap.time) + ' from ' + d0.toFixed(0) + ' m. This is a rule of thumb (close at distance/80 s, slow at a fifth of the distance, stop at 20 m, drift in), not a game rule; line the ports up on the target marker while stopped.' })));
      }
      out.replaceChildren(...parts);
    }
    // ---- docking ports: which mate, the limits of the capture, and the pull of the magnets ---------------------------------------------------------
    const dockBox = h('div', {});
    root.append(dockBox);
    function renderDock() {
      if (!Dk) { dockBox.replaceChildren(h('span')); return; }
      const D = S().dock, F = App.state.flight, crafts = (F && F.crafts) || [];
      const portIds = CD.parts.filter((p) => Dk.spec(p.id)).map((p) => [p.id, p.title]);
      const changed2 = () => { App.saveState(); renderDock(); };
      const side = (key, mkey, ckey, label) => {
        const craft = crafts.find((c) => String(c.id) === String(D[ckey]));
        const cf = h('select', { 'aria-label': label + ' craft' }, [h('option', { value: '', text: 'No craft, set the mass by hand' })].concat(crafts.map((c) => h('option', { value: String(c.id), text: c.name }))));
        cf.value = craft ? String(craft.id) : '';
        cf.addEventListener('change', () => {
          D[ckey] = cf.value === '' ? null : +cf.value;
          const c2 = crafts.find((c) => String(c.id) === String(D[ckey]));
          if (c2) { try { D[mkey] = Math.round(Craft.summarize(Craft.parseCraft(c2.text)).mass * 100) / 100; } catch (e) { /* keep the mass */ } }
          changed2();
        });
        const ps = h('select', { 'aria-label': label + ' port' }, portIds.map((o) => h('option', { value: o[0], text: o[1] })));
        ps.value = D[key];
        ps.addEventListener('change', () => { D[key] = ps.value; changed2(); });
        const mi = h('input', { type: 'text', value: String(D[mkey]), size: 6, 'aria-label': label + ' mass', spellcheck: 'false' });
        mi.addEventListener('change', () => { const v = parseFloat(mi.value); D[mkey] = v > 0 ? v : D[mkey]; changed2(); });
        return [field(label + ' craft (for the mass)', cf), field(label + ' port', ps), field(label + ' mass t', mi)];
      };
      const numIn = (key, label, size) => { const i = h('input', { type: 'text', value: String(D[key]), size: size || 6, 'aria-label': label, spellcheck: 'false' }); i.addEventListener('change', () => { const v = parseFloat(i.value); if (isFinite(v)) D[key] = v; changed2(); }); return i; };
      const a = Dk.spec(D.a), b = Dk.spec(D.b);
      // the claws (Advanced Grabbing Unit, Klaw): capture of an asteroid or a vessel by range, facing and speed
      const claw = D.claw || (D.claw = { id: 'smallClaw', dist: 0.05, angle: 10, speed: 0.4 });
      const clawIds = CD.parts.filter((p) => Dk.grappleSpec(p.id)).map((p) => [p.id, p.title]);
      const clawCard = (() => {
        if (!clawIds.length) return null;
        if (!clawIds.some((o) => o[0] === claw.id)) claw.id = clawIds[0][0];
        const sel = h('select', { 'aria-label': 'Claw part' }, clawIds.map((o) => h('option', { value: o[0], text: o[1] })));
        sel.value = claw.id;
        sel.addEventListener('change', () => { claw.id = sel.value; changed2(); });
        const ni = (key, label) => { const i = h('input', { type: 'text', value: String(claw[key]), size: 5, 'aria-label': label, spellcheck: 'false' }); i.addEventListener('change', () => { const v = parseFloat(i.value); if (isFinite(v) && v >= 0) claw[key] = v; changed2(); }); return i; };
        const g = Dk.grapple(claw.id, claw);
        return h('div', { class: 'card' }, h('h3', { text: 'Claw (grapple): ' + (g.ok ? 'it closes' : 'it does not close yet') }),
          h('p', { class: 'hint', text: 'The claw has no magnets. The game closes it on a target that is inside the capture range of its node, within the facing angle and slower than the speed limit (ModuleGrappleNode). Asteroids and comets can be grabbed; their masses are made up when one appears, so the mass of the catch is read in the game.' }),
          h('div', { class: 'row' }, field('Claw', sel), field('Distance m', ni('dist', 'Distance to the grab point')), field('Angle off the axis °', ni('angle', 'Angle off the claw axis')), field('Relative speed m/s', ni('speed', 'Relative speed to the target'))),
          table(['Check', 'Value', 'Limit', 'Pass'], g.checks.map((x) => ({ cells: [x.name, (typeof x.value === 'number' ? x.value.toFixed(3) : x.value) + (x.unit ? ' ' + x.unit : ''), x.limit.toFixed(3) + (x.unit ? ' ' + x.unit : ''), x.ok ? 'yes' : 'no'] }))),
          h('p', { text: 'It closes inside ' + (g.tolerances.lateral * 100).toFixed(0) + ' cm, within ' + g.tolerances.angle.toFixed(1) + '° of its axis, at up to ' + g.tolerances.speed + ' m/s.' }));
      })();
      const parts = [h('div', { class: 'card' }, h('h3', { text: 'Docking ports' }),
        h('p', { class: 'hint', text: 'The rules of the game for ports (ModuleDockingNode): two ports mate when their sizes are equal; the magnets act inside 0.5 m and 45° of facing; the port captures inside 6 cm, within 3.6° and at 0.3 m/s or less. Pick the two ports, the masses and the state of the final approach.' }),
        h('div', { class: 'row' }, ...side('a', 'mA', 'craftA', 'Chaser'), ...side('b', 'mB', 'craftB', 'Target')),
        h('div', { class: 'row' }, field('Gap between the nodes m', numIn('lateral', 'Distance between the port nodes', 6)), field('Angle off square °', numIn('angle', 'Angle between the ports', 5)), field('Roll error °', numIn('roll', 'Roll error', 5)),
          field('Relative speed m/s', numIn('speed', 'Relative speed', 5)), field('Closing speed at 0.5 m m/s', numIn('closing', 'Closing speed', 5)),
          field('Magnet strength % (0 to 200)', numIn('tweak', 'Magnet strength of the chaser port, the Docking Acquire Force slider', 5))))];
      if (clawCard) parts.push(clawCard);
      if (!a || !b) { dockBox.replaceChildren(...parts); return; }
      const c = Dk.contact(a, b, { dist: D.lateral, angle: D.angle, roll: D.roll, speed: D.speed });
      const tol = Dk.tolerances(a);
      const chk = (x) => (x.ok ? 'yes' : 'no');
      const fmt = (v, u) => (typeof v === 'number' ? v.toFixed(3) + (u ? ' ' + u : '') : String(v));
      parts.push(h('div', { class: 'card' }, h('h3', { text: c.compatible ? 'The ports mate' : 'These ports do not mate (' + a.type + ' and ' + b.type + ': the sizes must be equal)' }),
        table(['Check', 'Value', 'Limit', 'Pass'], c.acquire.checks.map((x) => ({ cells: ['Magnets: ' + x.name.toLowerCase(), fmt(x.value, x.unit), fmt(x.limit, x.unit), chk(x)] }))
          .concat(c.capture.checks.map((x) => ({ cells: ['Capture: ' + x.name.toLowerCase(), fmt(x.value, x.unit), fmt(x.limit, x.unit), chk(x)] })))),
        h('p', { text: 'The magnets ' + (c.acquire.ok ? 'take hold' : 'do not take hold') + '; the port ' + (c.capture.ok ? 'captures.' : 'does not capture yet.') + ' Capture needs the nodes within ' + (tol.lateral * 100).toFixed(0) + ' cm, within ' + tol.angle.toFixed(1) + '° of square and at ' + tol.speed + ' m/s or less.' })));
      const aT = Object.assign({}, a, { acquireForceTweak: D.tweak });
      const F2 = (d) => Dk.pull(aT, d);
      const ap = Dk.approach(aT, D.mA, D.mB, { lateral: D.lateral, closing: D.closing });
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'The pull of the magnets' }),
        table(['Gap', 'Pull on each vessel', 'Acceleration of one against the other'], [0.5, 0.35, 0.22, 0.1, 0.06].map((d) => ({ cells: [(d * 100).toFixed(0) + ' cm', F2(d).toFixed(2) + ' kN', (F2(d) * (1 / D.mA + 1 / D.mB)).toFixed(2) + ' m/s²'] }))),
        h('p', { text: 'From the edge of the reach of the magnets at ' + D.closing + ' m/s with a gap of ' + D.lateral + ' m the vessels ' + ap.reason + '.' }),
        h('p', { class: 'hint', text: 'From the code of the game: the pull is acquireForce × 0.5 × d / max(d², 0.05) kN on each vessel (strongest near 22 cm), with no damping. The contact between the port faces and your own RCS are not modelled (the card below adds the alignment torque), so a speed above the limit means "light vessels get pulled in hard" and is a reason to come in slowly, not proof that the game fails to dock. Not compared with a docking in the game.' })));
      // the last half metre with force AND torque: the mass, inertia and lever come from the craft when one is picked
      const vessel = (ckey, pkey, mass) => {
        const cr = crafts.find((c) => String(c.id) === String(D[ckey]));
        if (cr && Aero) {
          try {
            const cp = Craft.parseCraft(cr.text), model = Aero.build(cp, {});
            const e = model.parts.find((q) => q.p.db && q.p.db.id === D[pkey]);
            if (e) {
              const body = Dk.body(model.parts.map((q) => ({ pos: q.com, mass: q.dry + Object.keys(q.res).reduce((t, k) => t + q.res[k], 0) })), { pos: e.pos, axis: Aero.rot(e.q, [0, 1, 0]) });
              if (body.mass > 0) return { mass: body.mass, inertia: body.inertia, arm: body.arm, fromCraft: true };
            }
          } catch (err) { /* fall back to the numbers */ }
        }
        return { mass: mass, inertia: mass * D.spread * D.spread * 0.25, arm: D.lever, fromCraft: false };
      };
      const vA = vessel('craftA', 'a', D.mA), vB = vessel('craftB', 'b', D.mB);
      const sim = Dk.simulate(a, vA, vB, { lateral: D.lateral, angle: D.angle, closing: D.closing, tweak: D.tweak });
      const sweep = Dk.tweakRange(a, vA, vB, { lateral: D.lateral, angle: D.angle, closing: D.closing });
      const speeds = [0.05, 0.1, 0.2, 0.3, 0.5].map((c) => { const r = Dk.simulate(a, vA, vB, { lateral: D.lateral, angle: D.angle, closing: c, tweak: D.tweak }); return { cells: [c + ' m/s', r.captured ? 'captures' : 'no capture', r.captured ? r.speed.toFixed(2) + ' m/s' : (r.atMin ? r.atMin.speed.toFixed(2) + ' m/s at ' + (r.minDist * 100).toFixed(1) + ' cm' : '-'), r.captured ? r.angle.toFixed(1) + '°' : (r.atMin ? r.atMin.angle.toFixed(1) + '°' : '-')] }; });
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'The last half metre: magnets and alignment torque' }),
        h('p', { text: 'With the magnets at ' + D.tweak + '%, a closing speed of ' + D.closing + ' m/s, a gap of ' + D.lateral + ' m and ' + D.angle + '° off square, the ports ' + sim.reason + '.' }),
        h('p', { class: sweep.good.length ? '' : 'hint', text: sweep.good.length
          ? 'Magnet strengths (the "Docking Acquire Force" slider on the port, 0 to 200%) that capture in this state: ' + (sweep.good.length > 6 ? sweep.good[0] + '% to ' + sweep.good[sweep.good.length - 1] + '%' : sweep.good.join('%, ') + '%') + '; the gentlest capture (' + sweep.best.speed.toFixed(2) + ' m/s) is at ' + sweep.best.tweak + '%.'
          : 'No setting of the magnet slider (5 to 200%) captures in this state: line the ports up better or close more slowly.' }),
        (function () {
          const box = h('div', {}), st = h('div', { class: 'status' });
          return h('div', {}, h('button', { class: 'btn', type: 'button', onclick: () => {
            st.className = 'status'; st.textContent = 'Searching the magnet strengths and closing speeds…'; box.replaceChildren(h('span'));
            setTimeout(() => {
              try {
                const o = Dk.optimize(a, vA, vB, { lateral: D.lateral, angle: D.angle });
                st.textContent = '';
                if (!o.best) { st.className = 'status bad'; st.textContent = 'Nothing captures for the errors you gave: line the ports up better.'; return; }
                st.className = o.best.share >= 0.99 ? 'status ok' : 'status';
                box.replaceChildren(h('p', { text: 'Best: magnets at ' + o.best.tweak + '% and a closing speed of ' + o.best.closing.toFixed(2) + ' m/s capture ' + Math.round(o.best.share * 100) + '% of the ' + o.errors + ' error cases (offsets of ±' + D.lateral + ' m and ±' + D.angle + '° and both together) in ' + o.best.time.toFixed(1) + ' s on average.' }),
                  table(['Closing speed', 'Best magnet strength', 'Captures', 'Average time'], o.bySpeed.map((r) => ({ cells: [r.closing + ' m/s', r.tweak + '%', Math.round(r.share * 100) + '%', isFinite(r.time) ? r.time.toFixed(1) + ' s' : '–'] }))));
              } catch (err) { st.className = 'status bad'; st.textContent = 'The search failed: ' + err.message; }
            }, 30);
          } }, 'Find the best magnet strength and closing speed'), st, box);
        })(),
        table(['Closing speed', 'Result', 'Relative speed there', 'Angle there'], speeds),
        h('p', { class: 'hint', text: 'Mass ' + vA.mass.toFixed(1) + ' t, inertia ' + vA.inertia.toFixed(1) + ' t m² and port lever ' + vA.arm.toFixed(1) + ' m (chaser); ' + vB.mass.toFixed(1) + ' t, ' + vB.inertia.toFixed(1) + ' t m², ' + vB.arm.toFixed(1) + ' m (target)' + (vA.fromCraft && vB.fromCraft ? ', from the crafts' : '; pick crafts above for the real inertia and lever (without them: lever ' + D.lever + ' m, radius of spread ' + D.spread + ' m)') +
          '. The port\'s own slider scales the force and the torque of the magnets (acquireForceTweak, shown in the game as "Docking Acquire Force", 0 to 200% in steps of 5, saved with the craft); turn it down for light vessels. Planar, the magnets only: no RCS, no solid faces, and the game\'s own rigid-body physics (part joints) is not simulated. Not compared with a docking in the game.' })));
      dockBox.replaceChildren(...parts);
    }
    render();
    renderDock();
    return { update: () => { render(); renderDock(); } };
  }

  App.registerTab('rendezvous', 'Rendezvous', build, 'antennas');
})();
