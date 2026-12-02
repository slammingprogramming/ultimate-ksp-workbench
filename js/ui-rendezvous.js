// SPDX-License-Identifier: AGPL-3.0-or-later
/* Rendezvous tab: pick two vessels of the Scenario (a chaser and a target orbiting the same body) and get the phase angle, the plane-change burn, a phasing orbit, the cheapest
 * intercept over a search, and the terminal approach to docking. Uses js/rendezvous.js (two-body, impulsive). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Orb = window.KSPOrbits;
  const Core = window.KSPCore;
  const Rv = window.KSPRendezvous;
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
    render();
    return { update: render };
  }

  App.registerTab('rendezvous', 'Rendezvous', build, 'antennas');
})();
