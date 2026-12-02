// SPDX-License-Identifier: AGPL-3.0-or-later
/* Landing-site finder. Pure logic, no DOM.
 *
 * Works on terrain-data.js: for every body a grid of cells (128 x 64) with the main and second biome, mean height, relief and the 25th,
 * 50th and 90th percentile of the slope, measured on the game's own height map. The map is what the game's terrain generator starts
 * from; it then adds noise on top (hills, craters, small rocks) that is not in these numbers. So slopes here are the regional
 * lie of the land (about 0.3 to 0.9 km per map pixel); the ground right under a lander can be steeper. Bodies without a height
 * map (Minmus, Ike, Gilly, Bop, Pol: pure noise terrain) have biomes only.
 *
 * Longitude and latitude to the map: u = 0.25 - lon / 360 (wrapped), v = (lat + 90) / 180, row 0 at the south pole (checked against
 * the Kerbin ground stations: they fall on the biomes they should). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./terrain-data.js'), require('./data.js'), require('./rough-data.js'));
  else root.KSPLanding = factory(root.KSPTerrainData, root.KSPData, root.KSPRoughData);
})(typeof self !== 'undefined' ? self : this, function (TD, Data, Rough) {
  'use strict';

  const GW = TD.grid[0], GH = TD.grid[1];
  const STEP = TD.slopeStep;
  const cache = {};
  const OCEAN = ['Kerbin', 'Eve', 'Laythe'];          // bodies whose terrain below 0 m is under liquid

  function unb64(s) {
    if (typeof Buffer !== 'undefined') { const b = Buffer.from(s, 'base64'); return new Uint8Array(b.buffer, b.byteOffset, b.byteLength); }
    const bin = atob(s), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  function radiusOf(name) { const b = Data.bodies.find((x) => x.id === name); return b ? b.radius : 0; }
  const bodies = () => Object.keys(TD.bodies).sort();
  const has = (name) => !!TD.bodies[name];

  /** A body's decoded grid. */
  function body(name) {
    if (cache[name]) return cache[name];
    const t = TD.bodies[name];
    if (!t) return null;
    const o = { name: name, biomes: t.biomes, colors: t.colors, bio: unb64(t.bio), bio2: unb64(t.bio2), hasHeight: !!t.hMean, radius: radiusOf(name) };
    if (t.hMean) {
      const raw = unb64(t.hMean);
      o.hMean = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
      o.relief = unb64(t.relief); o.s25 = unb64(t.s25); o.s50 = unb64(t.s50); o.s90 = unb64(t.s90);
      o.hMin = t.hMin; o.hMax = t.hMax;
    }
    // js/rough-data.js: the slope over a short baseline inside each cell. Made from the exact generator (Rough.exact) it is the total slope of the ground and replaces the map's slopes;
    // the older kind held only the slope of the terrain noise, to be added to the map's.
    const rn = Rough && Rough.bodies && Rough.bodies[name];
    if (rn) { o.n25 = unb64(rn.q25); o.n50 = unb64(rn.q50); o.n90 = unb64(rn.q90); o.noiseBaseline = Rough.baseline; o.exactSlope = !!Rough.exact; }
    o.hasSlope = o.hasHeight || !!o.exactSlope;
    o.cellKm = [2 * Math.PI * o.radius / GW / 1000, Math.PI * o.radius / GH / 1000];     // east-west at the equator, north-south
    cache[name] = o;
    return o;
  }

  /** Longitude and latitude (degrees) of the centre of a cell. */
  function cellPos(cx, cy) {
    const u = (cx + 0.5) / GW;
    let lon = (0.25 - u) * 360;
    lon = ((lon + 540) % 360) - 180;
    return { lat: (cy + 0.5) / GH * 180 - 90, lon: lon };
  }
  /** The cell that holds a point. */
  function cellAt(lat, lon) {
    let u = (0.25 - lon / 360) % 1; if (u < 0) u += 1;
    return { cx: Math.min(GW - 1, Math.floor(u * GW)), cy: Math.max(0, Math.min(GH - 1, Math.floor((lat + 90) / 180 * GH))) };
  }
  /** Great-circle distance in km between two points on a body. */
  function distanceKm(name, a, b) {
    const R = radiusOf(name) / 1000, r = Math.PI / 180;
    const d = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(d)));
  }

  /** Slope percentiles of a cell in degrees, or null for a body with no height map. */
  function slopes(b, i) {
    if (b.exactSlope) return { q25: b.n25[i] * Rough.step, q50: b.n50[i] * Rough.step, q90: b.n90[i] * Rough.step };
    return b.hasHeight ? { q25: b.s25[i] * STEP, q50: b.s50[i] * STEP, q90: b.s90[i] * STEP } : null;
  }
  /** Slope percentiles (degrees) of the game's terrain noise inside a cell, measured between points `b.noiseBaseline` metres apart, or null. */
  function noiseSlopes(b, i) { return b.n50 && !b.exactSlope ? { q25: b.n25[i] * Rough.step, q50: b.n50[i] * Rough.step, q90: b.n90[i] * Rough.step } : null; }
  /** The slope (degrees) at a share p (0..1) of a cell's ground, from its three percentiles. */
  function slopeAt(s, p) {
    const pts = [[0, 0], [s.q25, 0.25], [s.q50, 0.5], [s.q90, 0.9], [Math.max(s.q90 * 2, s.q90 + 20), 1]];
    for (let k = 1; k < pts.length; k++) if (p <= pts[k][1]) { const a = pts[k - 1], c = pts[k]; return a[0] + (c[0] - a[0]) * (p - a[1]) / (c[1] - a[1]); }
    return pts[4][0];
  }
  /** Share of the ground at or below a slope limit when two independent slopes add up (the regional slope from the height map and the slope of the noise on top of it):
   *  the ground tilts by atan(hypot(tan regional, tan noise)). Twelve quantiles of each are paired, so it is an estimate, not a map. */
  function combinedShare(s, n, limit) {
    if (!n) return flatShare(s, limit);
    const T = 12, lim = Math.tan(limit * Math.PI / 180), a = [], c = [];
    for (let k = 0; k < T; k++) { a.push(Math.tan(slopeAt(s, (k + 0.5) / T) * Math.PI / 180)); c.push(Math.tan(slopeAt(n, (k + 0.5) / T) * Math.PI / 180)); }
    let ok = 0;
    for (let x = 0; x < T; x++) for (let y = 0; y < T; y++) if (Math.hypot(a[x], c[y]) <= lim) ok++;
    return ok / (T * T);
  }
  /** Share (0..1) of the ground in a cell at or below a slope, by interpolating its three percentiles. */
  function flatShare(s, limit) {
    if (!s) return null;
    const pts = [[0, 0], [s.q25, 0.25], [s.q50, 0.5], [s.q90, 0.9], [Math.max(s.q90 * 2, s.q90 + 20), 1]];
    if (limit >= pts[4][0]) return 1;
    let share = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], c = pts[k + 1];
      if (limit < a[0]) break;
      share = c[0] > a[0] ? (limit >= c[0] ? c[1] : a[1] + (c[1] - a[1]) * (limit - a[0]) / (c[0] - a[0])) : c[1];
      if (limit < c[0]) break;
    }
    return share;
  }

  /** The biomes (main and second) of every cell within o.varietyKm of a cell: a Set of biome indices. */
  function varietyOf(name, b, cx, cy, pos, o) {
    const reach = Math.ceil(o.varietyKm / Math.max(1, b.cellKm[1]));
    const stride = Math.max(1, Math.round(reach / 8));              // look at every few cells when the radius spans many
    const seen = new Set();
    const rx = Math.ceil(reach / Math.max(0.05, Math.cos(pos.lat * Math.PI / 180)));
    for (let dy = -reach; dy <= reach; dy += stride) {
      const yy = cy + dy; if (yy < 0 || yy >= GH) continue;
      for (let dx = -Math.min(rx, GW / 2); dx <= Math.min(rx, GW / 2); dx += stride) {
        const j = yy * GW + ((cx + dx + GW) % GW);
        if (distanceKm(name, pos, cellPos((cx + dx + GW) % GW, yy)) <= o.varietyKm) { seen.add(b.bio[j]); if (b.bio2[j] !== b.bio[j]) seen.add(b.bio2[j]); }
      }
    }
    return seen;
  }
  /** Sort the candidate rows by the chosen rank and keep the best of each neighbourhood. */
  function finish(name, b, o, rows, extra) {
    const spacing = o.spacingKm || Math.max(b.cellKm[0], b.cellKm[1]) * 2;
    const key = {
      flat: (r) => (r.stayShare === null ? 0 : -(r.stayShare * 2 + r.landShare + (r.slope ? -r.slope.q50 / 90 : 0))),
      variety: (r) => -r.variety * 10 - (r.stayShare || 0),
      close: (r) => (r.distanceKm === null ? 0 : r.distanceKm),
      low: (r) => (r.alt === null ? 0 : r.alt),
      high: (r) => (r.alt === null ? 0 : -r.alt),
    }[o.rank] || ((r) => 0);
    rows.sort((a, c) => key(a) - key(c) || (c.variety - a.variety));
    const out = [];
    for (const r of rows) {
      if (out.every((q) => distanceKm(name, q, r) >= spacing)) out.push(r);
      if (out.length >= o.count) break;
    }
    return Object.assign({ rows: out, matches: rows.length, cells: rows.map((r) => r.cy * GW + r.cx), cellKm: b.cellKm, hasHeight: b.hasHeight, hasSlope: b.hasSlope }, extra || {});
  }

  /** Candidate landing sites.
   *  opt: { landTilt: max tilt for touching down (deg), stayTilt: max tilt to stay parked on (deg), share: how much of the cell must
   *  be within those tilts (0..1), minLat, maxLat (degrees, of the absolute latitude), minAlt, maxAlt (m, map height), dry: leave out
   *  ground below sea level on bodies with liquid, biomes: [names to allow] (empty = any), avoid: [names to leave out],
   *  near: {lat, lon, km}, varietyKm: radius in which the biomes are counted, count: how many to return, spacingKm: minimum distance
   *  between candidates, rank: 'flat' | 'variety' | 'close' | 'low' | 'high' } */
  function find(name, opt) {
    opt = opt || {};
    const b = body(name);
    if (!b) return { error: 'No terrain data for ' + name, rows: [] };
    const o = Object.assign({ landTilt: 10, stayTilt: 5, share: 0.5, minLat: 0, maxLat: 90, dry: true, biomes: [], avoid: [], varietyKm: 100, count: 20, spacingKm: 0, rank: 'flat' }, opt);
    const allow = new Set(o.biomes.map((x) => b.biomes.indexOf(x)).filter((x) => x >= 0));
    const deny = new Set(o.avoid.map((x) => b.biomes.indexOf(x)).filter((x) => x >= 0));
    const ocean = OCEAN.indexOf(name) >= 0;
    const rows = [];
    for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
      const i = cy * GW + cx;
      const pos = cellPos(cx, cy);
      if (Math.abs(pos.lat) < o.minLat || Math.abs(pos.lat) > o.maxLat) continue;
      const bi = b.bio[i];
      if (allow.size && !allow.has(bi)) continue;
      if (deny.has(bi)) continue;
      const alt = b.hasHeight ? b.hMean[i] : null;
      if (alt !== null) {
        if (o.dry && ocean && alt <= 0) continue;
        if (o.minAlt !== undefined && alt < o.minAlt) continue;
        if (o.maxAlt !== undefined && alt > o.maxAlt) continue;
      }
      const sl = slopes(b, i);
      const land = flatShare(sl, o.landTilt), stay = flatShare(sl, o.stayTilt);
      if (sl && (land < o.share || stay < o.share)) continue;
      let dist = null;
      if (o.near) { dist = distanceKm(name, pos, o.near); if (dist > o.near.km) continue; }
      const seen = varietyOf(name, b, cx, cy, pos, o);
      rows.push({
        cx: cx, cy: cy, lat: pos.lat, lon: pos.lon, biome: b.biomes[bi], second: b.biomes[b.bio2[i]], alt: alt, relief: b.hasHeight ? b.relief[i] * 32 : null,
        slope: sl, landShare: land, stayShare: stay, variety: seen.size, nearby: [...seen].map((k) => b.biomes[k]), distanceKm: dist,
      });
    }
    return finish(name, b, o, rows);
  }

  /**
   * The same search on the exact ground. fn = the body's height function and P = KSPPqs (js/pqs.js), R = the body's radius in metres. opt is the same as for find, plus
   * baseline (m; the stretch of ground a slope is measured over, about the width of the vessel; 10). Every cell that passes the filters that are not about slope is
   * sampled first on 3 x 3 points, the promising ones on 8 x 8, and the shares of the ground within the landing and staying tilts are counted on those points.
   * A generator: it yields { done, total, stage } now and then (so a page can stay alive) and returns what find returns, with slope percentiles and heights of the
   * exact ground and exact: true. It needs no height map, so it also works for bodies that have none (Minmus, Ike, Gilly, Bop, Pol).
   */
  function* findExactGen(name, opt, fn, R, P) {
    opt = opt || {};
    const b = body(name);
    if (!b) return { error: 'No terrain data for ' + name, rows: [] };
    const o = Object.assign({ landTilt: 10, stayTilt: 5, share: 0.5, minLat: 0, maxLat: 90, dry: true, biomes: [], avoid: [], varietyKm: 100, count: 20, spacingKm: 0, rank: 'flat', baseline: 10 }, opt);
    const allow = new Set(o.biomes.map((x) => b.biomes.indexOf(x)).filter((x) => x >= 0));
    const deny = new Set(o.avoid.map((x) => b.biomes.indexOf(x)).filter((x) => x >= 0));
    const ocean = OCEAN.indexOf(name) >= 0, cells = [];
    for (let cy = 0; cy < GH; cy++) for (let cx = 0; cx < GW; cx++) {
      const pos = cellPos(cx, cy), bi = b.bio[cy * GW + cx];
      if (Math.abs(pos.lat) < o.minLat || Math.abs(pos.lat) > o.maxLat) continue;
      if ((allow.size && !allow.has(bi)) || deny.has(bi)) continue;
      let dist = null;
      if (o.near) { dist = distanceKm(name, pos, o.near); if (dist > o.near.km) continue; }
      cells.push({ cx: cx, cy: cy, pos: pos, bi: bi, dist: dist });
    }
    const halfN = Math.PI * R / GH / 2;
    const sample = (c, n) => {
      const halfE = Math.PI * R * Math.max(0.02, Math.cos(c.pos.lat * Math.PI / 180)) / GW, out = [], hs = [];
      for (let a = 0; a < n; a++) for (let k = 0; k < n; k++) {
        const q = P.offset(R, c.pos.lat, c.pos.lon, ((k + 0.5) / n - 0.5) * 2 * halfE, ((a + 0.5) / n - 0.5) * 2 * halfN);
        out.push(P.slopeAt(fn, R, q.lat, q.lon, o.baseline)); hs.push(fn.height(q.lat, q.lon));
      }
      return { slopes: out, heights: hs };
    };
    const shareOf = (arr, lim) => arr.filter((v) => v <= lim).length / arr.length;
    const total = cells.length;
    const keep = [];
    for (let i = 0; i < cells.length; i++) {                      // stage one: three by three points
      const c = cells[i], t = sample(c, 3);
      const mean = t.heights.reduce((x, y) => x + y, 0) / t.heights.length;
      if (!(o.dry && ocean && mean <= 0) && !(o.minAlt !== undefined && mean < o.minAlt) && !(o.maxAlt !== undefined && mean > o.maxAlt) &&
        shareOf(t.slopes, o.landTilt) >= o.share * 0.5 && shareOf(t.slopes, o.stayTilt) >= o.share * 0.5) keep.push(c);
      if (i % 60 === 0) yield { done: i, total: total, stage: 1 };
    }
    const rows = [];
    for (let i = 0; i < keep.length; i++) {                       // stage two: eight by eight
      const c = keep[i], t = sample(c, 8), sorted = t.slopes.slice().sort((x, y) => x - y), q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
      const land = shareOf(t.slopes, o.landTilt), stay = shareOf(t.slopes, o.stayTilt);
      if (land < o.share || stay < o.share) continue;
      const alt = t.heights.reduce((x, y) => x + y, 0) / t.heights.length;
      const seen = varietyOf(name, b, c.cx, c.cy, c.pos, o);
      rows.push({ cx: c.cx, cy: c.cy, lat: c.pos.lat, lon: c.pos.lon, biome: b.biomes[c.bi], second: b.biomes[b.bio2[c.cy * GW + c.cx]], alt: alt, relief: Math.max(...t.heights) - Math.min(...t.heights),
        slope: { q25: q(0.25), q50: q(0.5), q90: q(0.9) }, landShare: land, stayShare: stay, variety: seen.size, nearby: [...seen].map((k) => b.biomes[k]), distanceKm: c.dist, exact: true });
      if (i % 10 === 0) yield { done: i, total: keep.length, stage: 2 };
    }
    return finish(name, b, o, rows, { exact: true, baseline: o.baseline, sampled: total });
  }

  /** Biomes of a body with the share of the surface each covers (by its main biome per cell). */
  function biomeTable(name) {
    const b = body(name);
    if (!b) return [];
    const cnt = new Array(b.biomes.length).fill(0);
    for (let cy = 0; cy < GH; cy++) {
      const w = Math.cos((cy + 0.5) / GH * Math.PI - Math.PI / 2);
      for (let cx = 0; cx < GW; cx++) cnt[b.bio[cy * GW + cx]] += w;
    }
    const tot = cnt.reduce((a, x) => a + x, 0) || 1;
    return b.biomes.map((n, k) => ({ name: n, rgb: b.colors[k], share: cnt[k] / tot })).sort((a, c) => c.share - a.share);
  }
  /** The name of the biome in the cell that holds a point (the cell's main biome: near a border it can be the neighbour; the exact map is in the terrain pack). */
  function biomeAt(name, lat, lon) {
    const b = body(name);
    if (!b) return '';
    const c = cellAt(lat, lon);
    return b.biomes[b.bio[c.cy * GW + c.cx]] || '';
  }
  const biomeCount = (name) => (TD.bodies[name] ? TD.bodies[name].biomes.length : 0);

  return {
    GW: GW, GH: GH, OCEAN: OCEAN, bodies: bodies, has: has, body: body, cellPos: cellPos, cellAt: cellAt, distanceKm: distanceKm,
    slopes: slopes, flatShare: flatShare, noiseSlopes: noiseSlopes, combinedShare: combinedShare, find: find, findExactGen: findExactGen, biomeTable: biomeTable, biomeAt: biomeAt, biomeCount: biomeCount,
  };
});
