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

    // ---- Breaking Ground rocks: how many to expect, and which ground quads hold them (the spot inside a quad is not known; see docs/resources.md) ------
    function rockCard() {
      const s = S(), CD = window.KSPCareerData;
      if (!CD || !CD.deployed) return h('span');
      const names = Array.from(new Set(CD.deployed.rocs.flatMap((r) => r.bodies.map((b) => b.body))));
      if (names.indexOf(s.rockBody) < 0) s.rockBody = names.indexOf('Mun') >= 0 ? 'Mun' : names[0];
      const biomes = Land.has(s.rockBody) ? Land.biomeTable(s.rockBody).map((b) => b.name) : [];
      if (s.rockBiome && biomes.indexOf(s.rockBiome) < 0) s.rockBiome = '';
      const area = s.rockArea > 0 ? s.rockArea : 1;
      const rows = Res.rocTable(CD.deployed.rocs, s.rockBody, s.rockBiome, area);
      const pick = (list, value, label, onChange) => { const sel = h('select', { 'aria-label': label }, list.map((n) => h('option', { value: n[0], text: n[1] }))); sel.value = value; sel.addEventListener('change', () => onChange(sel.value)); return sel; };
      const f = (x) => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2));
      const Rocs = window.KSPRocs, box = h('div', {});
      const find = () => {
        const b = App.world.index && App.world.index.get(s.rockBody), TR = window.KSPTerrain, fn = TR ? TR.body(s.rockBody) : null, bf = biomeFn(s.rockBody);
        if (!Rocs || !b) { box.replaceChildren(h('p', { class: 'status bad', text: 'Rock search is not available.' })); return; }
        if (s.rocSeed === null || s.rocSeed === undefined) { box.replaceChildren(h('p', { class: 'status bad', text: 'Load a save (or type its rock seed) first: the seed decides which quads hold rocks.' })); return; }
        const ctx = { body: s.rockBody, radius: b.radius, rocSeed: s.rocSeed, rocs: CD.deployed.rocs, biomeAt: (la, lo) => bf.at(la, lo), heightAt: fn ? (la, lo) => fn.height(la, lo) : null };
        const res = Rocs.scan(ctx, s.rockLat, s.rockLon, s.rockKm);
        const rows = [];
        for (const q of res.quads) for (const t of q.types) if (t.count > 0) rows.push({ q: q, t: t, d: Math.hypot((q.lat - s.rockLat) * 111.2, (q.lon - s.rockLon) * 111.2 * Math.cos(s.rockLat * Math.PI / 180)) });
        rows.sort((x, y) => x.d - y.d);
        box.replaceChildren(res.note ? h('p', { class: 'status bad', text: res.note }) : h('p', { class: 'status ok', role: 'status', text: res.quads.length + ' ground quads of ' + s.rockBody + ' within ' + s.rockKm + ' km; ' + rows.length + ' hold rocks.' + (fn ? '' : ' (Heights are from the bare sphere: load the terrain pack for the counts the game would give.)') + (bf.exact ? '' : ' (Biomes from the coarse cell grid: near a border the neighbour may be named.)') }),
          rows.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Quad', 'Centre', 'Biome', 'Km²', 'Rock', 'Count'].map((t, k) => h('th', { class: k === 3 || k === 5 ? 'num' : '', text: t })))),
            h('tbody', {}, rows.slice(0, 80).map((r) => h('tr', {}, h('td', { text: r.q.name }), h('td', { text: r.q.lat.toFixed(3) + ', ' + r.q.lon.toFixed(3) }), h('td', { text: r.q.biome }), h('td', { class: 'num', text: r.q.area.toFixed(2) }), h('td', { text: r.t.name }), h('td', { class: 'num', text: String(r.t.count) })))))) : null);
      };
      return h('div', { class: 'card' }, h('h3', {}, 'Surface rocks (Breaking Ground): how many to expect'),
        h('p', { class: 'hint' }, 'Each rock type has a frequency per square kilometre and a list of biomes it grows in. The game builds the ground in square quads and gives each quad frequency x area rocks of each type that lists its biome; a quad with less than a whole rock rolls for a single one. Where exactly each rock stands comes from the rock seed of the save and the names of the quads and cannot be reproduced here (the quad names and vertex lattice are not ported), so this page tells you how many to expect and which type, not the spot.'),
        h('div', { class: 'row' }, field('Body', pick(names.map((n) => [n, n]), s.rockBody, 'Body for rocks', (v) => { s.rockBody = v; s.rockBiome = ''; changed(); })),
          field('Biome', pick([['', 'any biome']].concat(biomes.map((n) => [n, n])), s.rockBiome || '', 'Biome for rocks', (v) => { s.rockBiome = v; changed(); })),
          field('Area, km² (a quad or your search area)', num(s.rockArea, (v) => { s.rockArea = v && v > 0 ? v : 1; changed(); }, { size: 8, label: 'rock area' }))),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Rock', 'Per km²', 'Grows here?', 'In ' + f(area) + ' km²', 'Chance of one', 'Biomes'].map((t, k) => h('th', { class: k === 1 || k === 3 || k === 4 ? 'num' : '', text: t })))),
          h('tbody', {}, rows.map((r) => h('tr', {}, h('td', { text: r.name + (r.take ? ' (can be taken)' : '') }), h('td', { class: 'num', text: String(r.frequency) }), h('td', { text: r.here ? 'yes' : 'no' }),
            h('td', { class: 'num', text: r.here ? (r.quad.whole ? String(r.quad.whole) : f(r.quad.expected)) : '0' }), h('td', { class: 'num', text: r.here && !r.quad.whole ? (r.quad.chance * 100).toFixed(0) + ' %' : r.here ? 'sure' : '' }), h('td', { text: r.biomes.join(', ') || 'any' })))))),
        h('h4', { text: 'Which ground quads hold rocks' }),
        h('p', { class: 'hint', text: 'With the rock seed of a save, the rule of the game is run for every ground quad of the deepest level around a point (about a kilometre across on Kerbin): its biome, its area as the game measures it, and how many rocks of each type it gets. The spot of each rock inside its quad is not computed. Nothing here was compared with a rock in the game.' }),
        h('div', { class: 'row' }, field('Rock seed', num(s.rocSeed, (v) => { s.rocSeed = v === null ? null : Math.round(v); changed(); }, { size: 12, label: 'rock seed' })),
          field('Latitude °', num(s.rockLat, (v) => { s.rockLat = v === null ? 0 : v; App.saveState(); }, { size: 8, label: 'rock latitude' })), field('Longitude °', num(s.rockLon, (v) => { s.rockLon = v === null ? 0 : v; App.saveState(); }, { size: 8, label: 'rock longitude' })),
          field('Radius, km', num(s.rockKm, (v) => { s.rockKm = v && v > 0 ? Math.min(v, 15) : 3; App.saveState(); }, { size: 5, label: 'rock search radius' })), h('button', { class: 'btn', type: 'button', onclick: find }, 'Find rocks')), box);
    }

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
        s.gameSeed !== null ? h('p', { class: 'status ok', role: 'status', text: (s.title ? 'Save "' + s.title + '": ' : '') + 'GameSeed ' + s.gameSeed + ', resource abundance setting ' + s.abundance + (s.rocSeed ? '; the Breaking Ground rock seed is ' + s.rocSeed + ' (the number of rocks to expect is below; their exact spots are not computed)' : '') + '.' }) : null)];
      if (s.gameSeed === null) { parts.push(rockCard(), window.KSPTerrain ? window.KSPTerrain.card() : h('span')); out.replaceChildren(...parts); return; }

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
      parts.push(rockCard(), window.KSPTerrain ? window.KSPTerrain.card() : h('span'));
      out.replaceChildren(...parts);
    }
    if (window.KSPTerrain) window.KSPTerrain.onChange(() => { try { render(); } catch (e) { /* torn down */ } });
    render();
    return { update: render };
  }

  App.registerTab('resources', 'Resources', build, 'antennas');
})();
