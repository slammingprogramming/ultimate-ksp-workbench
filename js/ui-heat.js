// SPDX-License-Identifier: AGPL-3.0-or-later
/* Heat tab: how hot the core of a drill, converter or RTG runs, how well it works there, and how many radiators hold it at its goal temperature. Uses js/heat.js
 * (the game's core-heat rules, read from its code). The radiator part's own radiation into space is not modelled; see the note on the page. */
(function () {
  'use strict';

  const App = window.KSPApp;
  const CD = window.KSPCareerData;
  const Heat = window.KSPHeat;
  const HD = window.KSPHeatData;
  const h = App.h;
  const byId = {};
  CD.parts.forEach((p) => { byId[p.id] = p; });
  const title = (id) => (byId[id] ? byId[id].title : id);
  const kW = (v) => (v >= 10000 ? (v / 1000).toFixed(0) + ' MW' : v.toFixed(0) + ' kW');
  const funds = (v) => Math.round(v).toLocaleString('en-US');

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.heat;
    const changed = () => { App.saveState(); render(); };
    const sel = (value, opts, onChange, label) => { const e = h('select', { 'aria-label': label }, opts.map((o) => h('option', { value: String(o[0]), text: o[1] }))); e.value = String(value); e.addEventListener('change', () => onChange(e.value)); return e; };
    const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
    const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((t, i) => h('th', { class: i > 0 ? 'num' : '', text: t })))),
      h('tbody', {}, rows.map((r) => h('tr', { class: r.best ? 'best' : '' }, r.cells.map((c, i) => h('td', { class: i > 0 ? 'num' : '', text: c })))))));

    function render() {
      const s = S();
      const heating = Object.keys(HD.parts).filter((id) => HD.parts[id].core);
      const rads = Object.keys(HD.parts).filter((id) => HD.parts[id].radiator);
      if (heating.indexOf(s.part) < 0) s.part = heating[0];
      const p = HD.parts[s.part];
      const srcs = p.converters.length ? p.converters.map((c, i) => [i, c.name]) : [['passive', 'Radioactive decay']];
      if (!srcs.some((x) => String(x[0]) === String(s.mode))) s.mode = srcs[0][0];
      const src = s.mode === 'passive' ? 'passive' : parseInt(s.mode, 10);
      const level = parseInt(s.engineer, 10);
      const rad = HD.parts[s.radiator] || HD.parts[rads[0]];
      const count = Math.max(0, parseInt(s.count, 10) || 0);
      const parts = [h('div', { class: 'card' }, h('h2', { text: 'Heat and radiators' }),
        h('p', { class: 'hint', text: 'Drills, converters and RTGs make heat in their core while they run. Above the core\'s goal temperature the vessel\'s active radiators carry it away, and a core that runs hot works badly and finally shuts down. This page uses the game\'s own numbers and rules to show where the core settles, how well the part works there, and how many radiators hold it at the goal.' }),
        h('div', { class: 'row' }, field('Part', sel(s.part, heating.map((id) => [id, title(id)]), (v) => { s.part = v; s.mode = 0; changed(); }, 'Heat-producing part')),
          field('Running as', sel(s.mode, srcs, (v) => { s.mode = v; changed(); }, 'Converter mode')),
          field('Engineer on board', sel(s.engineer, [[-1, 'none'], [0, 'level 0'], [1, 'level 1'], [2, 'level 2'], [3, 'level 3'], [4, 'level 4'], [5, 'level 5']], (v) => { s.engineer = parseInt(v, 10); changed(); }, 'Engineer level')),
          field('Radiator', sel(s.radiator, rads.map((id) => [id, title(id)]), (v) => { s.radiator = v; changed(); }, 'Radiator type')),
          field('How many', (function () { const i = h('input', { type: 'number', min: '0', step: '1', value: String(count), size: 4, 'aria-label': 'Number of radiators' }); i.addEventListener('change', () => { s.count = Math.max(0, parseInt(i.value, 10) || 0); changed(); }); return i; })())))];

      const e = Heat.equilibrium(s.part, { src: src, level: level, capacity: count * Heat.capacity(s.radiator) });
      const conv = p.converters[src];
      const state = e.temp === null ? 'runs away: heat in always beats heat out, so the part overheats' : e.overheat ? 'settles above the part\'s shut-off temperature, so the converter stops itself' : e.heldAtGoal ? 'is held at the goal temperature by the radiators' : 'settles at ' + e.temp.toFixed(0) + ' K';
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'With ' + count + ' × ' + title(s.radiator) }),
        h('p', { text: 'The core ' + state + '. ' + (e.temp !== null ? 'Goal temperature ' + e.goal.toFixed(0) + ' K; the core runs at ' + e.temp.toFixed(0) + ' K and heat in is ' + kW(e.heat) + '. ' : '') +
          (conv ? 'The part works at ' + (e.efficiency * 100).toFixed(0) + ' % of its rated output at that temperature' + (level >= 0 ? ' (with the engineer\'s bonus)' : ' (no engineer: the crew bonus is missing, see the note)') + '.' : '') }),
        h('p', { class: 'hint', text: 'The radiators draw ' + (count * rad.radiator.ec).toFixed(3) + ' charge per second and weigh ' + (count * rad.mass).toFixed(2) + ' t. Radiators carry up to ' + kW(count * Heat.capacity(s.radiator)) + ' in total (the game’s transfer limit, or what the part can radiate before it overheats, whichever is less). ' + (rad.radiator.parentOnly ? 'This kind of panel cools only the part it is attached to: fix it directly on the part.' : 'This kind cools every hot part on the vessel once it is unfolded.') })));

      // the table over radiator counts
      const rows = [];
      for (let n = 0; n <= 8; n++) {
        const q = Heat.equilibrium(s.part, { src: src, level: level, capacity: n * Heat.capacity(s.radiator) });
        rows.push({ best: n === count, cells: [String(n), q.temp === null ? 'runaway' : q.temp.toFixed(0) + ' K', conv ? (q.efficiency * 100).toFixed(0) + ' %' : '–', q.overheat ? 'shuts down' : q.heldAtGoal ? 'held at goal' : 'hot', kW(n * Heat.capacity(s.radiator)), (n * rad.radiator.ec).toFixed(3), funds(n * (byId[s.radiator] ? byId[s.radiator].cost : 0))] });
      }
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'Radiators needed' }),
        table(['Number of ' + title(s.radiator), 'Core runs at', 'Output', 'State', 'Carries up to', 'Charge/s', 'Funds'], rows)));

      // fewest of each kind
      const need = rads.map((id) => { const r = Heat.radiatorsNeeded(s.part, id, { src: src, level: level, max: 60 }); const r2 = HD.parts[id]; return { id: id, r: r, cost: byId[id] ? byId[id].cost : 0, r2: r2 }; });
      parts.push(h('div', { class: 'card' }, h('h3', { text: 'Fewest radiators that hold the goal' }),
        table(['Radiator', 'Number', 'Charge/s', 'Mass', 'Funds'], need.map((n) => ({ cells: [title(n.id), n.r && n.r.count !== null ? String(n.r.count) : 'not enough', n.r && n.r.count !== null ? n.r.ec.toFixed(3) : '–', n.r && n.r.count !== null ? n.r.mass.toFixed(2) + ' t' : '–', n.r && n.r.count !== null ? funds(n.r.count * n.cost) : '–'] }))),
        h('p', { class: 'hint', text: 'Counted at the heat the part makes at its goal temperature, so the radiators are never asked for more than they can carry.' })));

      // warm-up
      const w = Heat.warmup(s.part, { src: src, level: level, capacity: count * Heat.capacity(s.radiator), target: e.goal });
      if (conv) parts.push(h('p', { class: 'hint', text: 'From a cold start the core reaches its goal temperature in about ' + (w.reached ? w.time.toFixed(0) + ' s' : 'more than two hours (it does not get there with this cooling)') + ', so the first minute or so of mining is poor whatever the radiators.' }));

      parts.push(h('div', { class: 'card' }, h('h3', { text: 'What this does not cover' }),
        h('ul', {}, h('li', { text: 'The radiator part radiates what it receives into space from its skin: its surface is the six faces of its drag cube and it radiates to 4 K (the game\'s rule, read from its code). A radiator in sunlight or beside a hot part radiates less; that is not computed.' }),
          h('li', { text: 'The part\'s own temperature (it warms from the core and radiates to space) is ignored, so the shut-off check uses the core temperature; the real part lags behind it.' }),
          h('li', { text: 'With no engineer the converter works at the crew-bonus base (5 % of the rated output); the game applies the same rule, read from its code.' }),
          h('li', { text: 'Sunlight and atmosphere heating are not included, nor engine and re-entry heating (see the Aircraft tab for entry).' }))));
      out.replaceChildren(...parts);
    }
    render();
    return { update: render };
  }

  App.registerTab('heat', 'Heat', build, 'antennas');
})();
