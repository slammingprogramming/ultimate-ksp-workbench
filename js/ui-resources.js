// SPDX-License-Identifier: AGPL-3.0-or-later
/* Resources tab: the ore map of a save. The game computes how much ore there is at a place from the save's seed (nothing is stored), so loading persistent.sfs gives
 * the exact map: a heat map of the body, the ore at any point, and the richest places. Uses js/resources.js (see its header for the rules and what is not checked).
 * The biome name is part of the game's seed, so the biome at each point matters: the terrain pack (Rover routes tab) has the game's biome maps; without it the
 * cell grid of the Landing tab is used, which can name the neighbouring biome near a border. */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Land = window.KSPLanding;
  const Res = window.KSPResources;
  const h = App.h;

  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const num = (value, onChange, o) => {
    const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: 'any', size: (o && o.size) || 8, 'aria-label': (o && o.label) || 'number' });
    i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); });
    return i;
  };
  const pct = (x) => (x * 100).toFixed(2) + ' %';

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.resources;
    const changed = () => { App.saveState(); render(); };

    function biomeFn(body) {
      const TR = window.KSPTerrain, pk = TR && TR.pack;
      if (pk && pk.has(body) && pk.header.bodies[body].blen) return { at: (la, lo) => pk.biomeAt(body, la, lo) || '', exact: true };
      return { at: (la, lo) => Land.biomeAt(body, la, lo), exact: false };
    }
    const query = (s, la, lo, bf) => {
      const b = App.world.index && App.world.index.get(s.body);
      return Res.abundance({ gameSeed: s.gameSeed, body: s.body, lat: la, lon: lo, biome: bf.at(la, lo), difficulty: s.abundance, radius: b ? b.radius : 0 });
    };

    function render() {
      const s = S();
      const bodies = Object.keys(Res.BODY_ID).filter((n) => n !== 'Sun' && n !== 'Jool' && Land.has(n));
      if (bodies.indexOf(s.body) < 0) s.body = bodies[0];
      const bf = biomeFn(s.body);
      const file = h('input', { type: 'file', accept: '.sfs,.txt', 'aria-label': 'KSP save for the resource seed' });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0]; if (!f) return;
        f.text().then((text) => {
          const r = Res.seedsFromSave(text);
          if (!r || r.gameSeed === null) { s.hint = 'No resource seed found in that file (it needs a persistent.sfs with a ResourceScenario).'; changed(); return; }
          s.gameSeed = r.gameSeed; s.abundance = r.abundance; s.title = r.title; s.rocSeed = r.rocSeed; s.seed = r.seed; s.hint = ''; changed();
        });
      });
      const parts = [h('div', { class: 'card' }, h('h3', {}, 'Ore map of a save'),
        h('p', { class: 'hint' }, 'The game does not store where the ore is: it works it out from the save\'s resource seed (GameSeed), the body, its biome and the resource name, so every save has its own map and the same save always has the same one. Load the save\'s persistent.sfs (or type the seed) and this page computes that map. It was ported from the game\'s code and has not been compared with a scan in the game, so check a place or two with a scanner before you build on it.'),
        h('div', { class: 'row' }, field('persistent.sfs', file),
          field('or the seed (GameSeed)', num(s.gameSeed, (v) => { s.gameSeed = v === null ? null : Math.round(v); s.title = ''; changed(); }, { size: 12, label: 'resource seed' })),
          field('Resource Abundance setting', num(s.abundance, (v) => { s.abundance = v === null ? 1 : Math.max(0, v); changed(); }, { size: 5, label: 'abundance setting' }))),
        s.hint ? h('p', { class: 'status bad', role: 'status', text: s.hint }) : null,
        s.gameSeed !== null ? h('p', { class: 'status ok', role: 'status', text: (s.title ? 'Save "' + s.title + '": ' : '') + 'GameSeed ' + s.gameSeed + ', resource abundance setting ' + s.abundance + (s.rocSeed ? '; the Breaking Ground rock seed is ' + s.rocSeed + ' (rock placement is not computed here yet)' : '') + '.' }) : null)];
      if (s.gameSeed === null) { parts.push(window.KSPTerrain ? window.KSPTerrain.card() : h('span')); out.replaceChildren(...parts); return; }

      // ---- the map -------------------------------------------------------------------------------------------
      const W = 360, H = 180, cv = h('canvas', { width: W, height: H, class: 'map-canvas', role: 'img', 'aria-label': 'Map of the ore on ' + s.body });
      const step = Math.max(1, s.step || 4), cells = [];
      let max = 0;
      for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
        const la = 90 - (y + step / 2) / H * 180, lo = (x + step / 2) / W * 360 - 180;
        const v = query(s, la, lo, bf);
        cells.push([x, y, v, la, lo]); if (v > max) max = v;
      }
      const g = cv.getContext('2d');
      g.fillStyle = '#222'; g.fillRect(0, 0, W, H);
      for (const [x, y, v] of cells) { const t = max > 0 ? v / max : 0; g.fillStyle = 'rgb(' + Math.round(40 + 215 * t) + ',' + Math.round(60 + 140 * t) + ',' + Math.round(70 - 40 * t) + ')'; g.fillRect(x, y, step, step); }
      const lat = h('input', { type: 'number', step: 'any', size: 8, value: String(s.lat), 'aria-label': 'latitude' }), lon = h('input', { type: 'number', step: 'any', size: 8, value: String(s.lon), 'aria-label': 'longitude' });
      const pbox = h('div', {});
      const look = () => {
        const la = parseFloat(lat.value), lo = parseFloat(lon.value);
        if (!isFinite(la) || !isFinite(lo)) { pbox.replaceChildren(h('p', { class: 'status bad', text: 'Type a latitude and a longitude.' })); return; }
        s.lat = la; s.lon = lo; App.saveState();
        pbox.replaceChildren(h('p', { text: 'Ore ' + pct(query(s, la, lo, bf)) + ' at ' + la + ', ' + lo + ' (biome ' + (bf.at(la, lo) || '?') + (bf.exact ? '' : ', from the coarse cell grid') + ').' }));
      };
      const top = cells.slice().sort((a, b) => b[2] - a[2]), picked = [];
      for (const c of top) { if (picked.length >= 10) break; if (picked.every((p) => Math.hypot((p[3] - c[3]), (p[4] - c[4]) * Math.cos(c[3] * Math.PI / 180)) > 15)) picked.push(c); }
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'Ore on ' + s.body),
        h('div', { class: 'row' }, h('label', {}, 'Body '), (function () { const sel = h('select', { 'aria-label': 'Body' }, bodies.map((n) => h('option', { value: n, text: n }))); sel.value = s.body; sel.addEventListener('change', () => { s.body = sel.value; changed(); }); return sel; })()),
        cv,
        h('p', { class: 'hint' }, 'Brighter is richer; the richest cell here is ' + pct(max) + ' (a ' + step + '° square, sampled at its middle). The game\'s own limit is 15 % before the noise and a little more with it; a drill\'s output scales with this number.'),
        h('div', { class: 'row' }, field('Latitude °', lat), field('Longitude °', lon), h('button', { class: 'btn', type: 'button', onclick: look }, 'Ore here')), pbox,
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Richest places (at least 15° apart)', 'Latitude, longitude', 'Ore'].map((t) => h('th', { text: t })))),
          h('tbody', {}, picked.map((c, k) => h('tr', {}, [String(k + 1), c[3].toFixed(1) + ', ' + c[4].toFixed(1), pct(c[2])].map((t) => h('td', { text: t })))))))));
      if (!bf.exact) parts.push(h('p', { class: 'hint' }, 'The biome of each point comes from the Landing tab\'s coarse cell grid. The game\'s seed uses the biome\'s name, so a point near a border can be given the neighbour\'s value: load the terrain pack below for the exact biome map.'));
      parts.push(window.KSPTerrain ? window.KSPTerrain.card() : h('span'));
      out.replaceChildren(...parts);
    }
    if (window.KSPTerrain) window.KSPTerrain.onChange(() => { try { render(); } catch (e) { /* torn down */ } });
    render();
    return { update: render };
  }

  App.registerTab('resources', 'Resources', build, 'antennas');
})();
