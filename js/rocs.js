// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPRocs: where the game puts its Breaking Ground rocks (ROCs), down to the terrain quad: which quads of a body hold a rock of which type, and how many.
 *
 * Read from the game's code with tools/ildump (PQSROCControl.OnQuadBuilt, LandClassROC.AddScatterMeshController / CreateScatterMesh / Setup, PQ.Subdivide / SetupQuad,
 * PQS.CreateQuads / CreateCache / BuildQuad, StringExtensions.GetHashCode_Net35; see docs/RESEARCH.md "Rock placement"):
 *   - the ground of a body is a cube sphere: six root quads (named "<body> Xp", "Xn", "Yp", "Yn", "Zp", "Zn") that each split in four, over and over; a child is named after its parent
 *     plus its corner digit (0..3: digit = i + 2 j, i and j = 1 on the positive side of the root's two plane axes). Rocks live only on the quads of the deepest level (maxLevel of the
 *     body's PQS: LandClassROC.minLevel = PQS.maxLevel), which always exist near where you stand, whatever the graphics settings.
 *   - a quad's vertices are a 15 x 15 lattice of the plane square, pushed out to the surface (PQS.cacheSideVertCount 15, cacheMeshSize 1; the game can change the lattice with a
 *     TERRAIN preset file, which the stock game does not ship).
 *   - for every rock type of the body whose biome list holds the biome at the quad's centre, the number of rocks is  frequency x area  (area = x extent times z extent of the
 *     quad mesh bounding box in km, the planet's own axes), whole rocks only; below one the quad rolls Random.Range(1, round(1/n)) for a single rock. The roll uses Unity's
 *     Random seeded with  ROCSeed + hash(quad name) + hash(rock type): the seeds are in the save and the hash is the Java-style string hash the game uses.
 * NOT ported: which lattice vertex each rock stands on. The game draws that after Random.rotation, whose number of draws lives in Unity's native code (not readable here), so the exact
 * spot inside a quad cannot be told; the quad is about 1 km across on Kerbin. Nothing was checked against a rock in the game (the saves hold no rock position); the quad names assume
 * the PQS object carries the body's name. No DOM, no network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pqs.js'));
  else root.KSPRocs = factory(root.KSPPqs);
})(typeof self !== 'undefined' ? self : this, function (Pqs) {
  'use strict';

  const f32 = Math.fround;
  const D2R = Math.PI / 180;
  const SIDE = 15, RES = SIDE - 1;                         // lattice vertices per quad side, and intervals
  /** The deepest quad level of each body's PQS (PQS.maxLevel, read from the game's files by tools/unityscan, which writes levels.json next to the terrain maps). */
  const MAX_LEVEL = { Kerbin: 10, Mun: 8, Minmus: 5, Moho: 8, Eve: 10, Duna: 10, Ike: 7, Jool: 0, Laythe: 10, Vall: 9, Bop: 6, Tylo: 10, Gilly: 5, Pol: 6, Dres: 8, Eeloo: 10 };
  const FACES = [['Xp', [1, 0, 0]], ['Xn', [-1, 0, 0]], ['Yp', [0, 1, 0]], ['Yn', [0, -1, 0]], ['Zp', [0, 0, 1]], ['Zn', [0, 0, -1]]];

  /** StringExtensions.GetHashCode_Net35: h = 31 h + c over the characters, in int32 (the game's loop does two characters per turn, the same thing). */
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; }

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  /** Rotate v about the unit axis k by `ang` (Rodrigues). */
  function rot(v, k, ang) {
    const c = Math.cos(ang), s = Math.sin(ang), kv = dot(k, v), kxv = cross(k, v);
    return [0, 1, 2].map((i) => v[i] * c + kxv[i] * s + k[i] * kv * (1 - c));
  }
  /** The plane axes of a root face: Quaternion.FromToRotation(up, face normal) applied to x and z. For the face opposite to up the game's (Unity's) axis is not readable: the
   *  rotation is taken as half a turn about the z axis (what the usual implementation picks for up), which only matters for the lattice orientation on that one face. */
  function planeAxes(n) {
    const up = [0, 1, 0], d = dot(up, n);
    if (d > 0.999999) return { x: [1, 0, 0], z: [0, 0, 1] };
    if (d < -0.999999) return { x: [-1, 0, 0], z: [0, 0, 1] };
    const k = norm(cross(up, n)), ang = Math.acos(d);
    return { x: rot([1, 0, 0], k, ang), z: rot([0, 0, 1], k, ang) };
  }

  /** The direction (unit vector in the generator's frame, y up) of a latitude and longitude in degrees, as pqs.js uses it. */
  const dirOf = (lat, lon) => { const la = lat * D2R, lo = lon * D2R; return [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)]; };
  const latLon = (d) => ({ lat: Math.asin(Math.max(-1, Math.min(1, d[1]))) / D2R, lon: Math.atan2(d[2], d[0]) / D2R });

  /** The quad of a body's deepest level that holds a point: { name suffix (face + digits), face, digits, level, centre (plane point), scale (plane units per side), axes }. */
  function quadAt(level, lat, lon) {
    const d = dirOf(lat, lon);
    let fi = 0, best = -1;
    FACES.forEach((f, i) => { const v = Math.abs(dot(d, f[1])); if (v > best) { best = v; fi = i; } });
    const n = FACES[fi][1], ax = planeAxes(n), p = d.map((x) => x / Math.abs(dot(d, n)));      // the point on the face plane (distance 1 from the centre)
    const u = dot(p, ax.x), v = dot(p, ax.z);
    let cu = 0, cv = 0, s = 1, digits = '';
    for (let l = 1; l <= level; l++) {
      const i = u > cu ? 1 : 0, j = v > cv ? 1 : 0;
      cu += (i - 0.5) * s; cv += (j - 0.5) * s; s /= 2; digits += String(i + 2 * j);
    }
    return quadOf(fi, digits);
  }
  /** A quad from its face index and digit string. */
  function quadOf(fi, digits) {
    const n = FACES[fi][1], ax = planeAxes(n);
    let c = n.slice(), s = 1;
    for (const ch of digits) {
      const dgt = +ch, i = dgt % 2, j = (dgt - i) / 2, a = (i - 0.5) * s, b = (j - 0.5) * s;
      c = [0, 1, 2].map((k) => c[k] + ax.x[k] * a + ax.z[k] * b); s /= 2;
    }
    const level = digits.length;
    return { face: FACES[fi][0], faceIndex: fi, digits: digits, suffix: FACES[fi][0] + digits, level: level, centre: c, scale: level === 0 ? 2 : 2 / Math.pow(2, level), axes: ax };
  }
  /** The direction of lattice vertex (col, row) of a quad (0..14 each). */
  function vertexDir(q, col, row) {
    const X = 0.5 - col / RES, Z = 0.5 - row / RES;
    return norm([0, 1, 2].map((k) => q.centre[k] + q.scale * (q.axes.x[k] * X + q.axes.z[k] * Z)));
  }
  /** The centre of a quad as a latitude and longitude. */
  const centreOf = (q) => latLon(norm(q.centre));

  /** The area the game gives a quad (PQSROCControl.OnQuadBuilt): x extent / 1000 times z extent / 1000 of the mesh's bounding box, in km2 (floats). radius in m; heightAt(lat, lon) in m above
   *  the radius, or null to use the bare sphere. */
  function quadArea(q, radius, heightAt) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let row = 0; row < SIDE; row++) for (let col = 0; col < SIDE; col++) {
      const d = vertexDir(q, col, row), ll = latLon(d), r = radius + (heightAt ? heightAt(ll.lat, ll.lon) : 0);
      const x = d[0] * r, z = d[2] * r;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    return f32(f32(f32(x1 - x0) / 1000) * f32(z1 - z0) / 1000);
  }

  /** Mathf.Round: to the nearest, halves to even. */
  function roundEven(x) { const f = Math.floor(x), d = x - f; return d < 0.5 ? f : d > 0.5 ? f + 1 : (f % 2 === 0 ? f : f + 1); }

  /** The rocks of one type on one quad: { n (frequency x area), count, rolled (a roll decided it), draw } (LandClassROC.AddScatterMeshController). */
  function rocksOnQuad(frequency, area, seed) {
    const n = f32(f32(frequency) * area);
    let count = Math.trunc(n), rolled = false, draw = null;
    if (n < 1 && n > 0) {
      const r = roundEven(f32(1 / n)), max = Math.trunc(r);
      draw = max > 1 ? Pqs.unityRandom(seed | 0).range(1, max) : 1;                 // Random.Range(1, max): the lower end when max does not exceed it
      rolled = true;
      if (draw === 1) count = 1;
    }
    return { n: n, count: count, rolled: rolled, draw: draw };
  }

  /** Everything on one quad: the biome at its centre and, for each rock type listed for it, the count. ctx: { body, radius, name (the PQS object name), rocSeed, rocs (CD.deployed.rocs),
   *  biomeAt(lat, lon), heightAt(lat, lon) }. Returns { suffix, name, lat, lon, biome, area, types: [{ type, name, frequency, n, count, rolled, seed }] }. */
  function quadReport(q, ctx) {
    const c = centreOf(q), name = (ctx.name || ctx.body) + ' ' + q.suffix, biome = ctx.biomeAt ? ctx.biomeAt(c.lat, c.lon) : '', area = quadArea(q, ctx.radius, ctx.heightAt);
    const types = [];
    for (const r of ctx.rocs || []) {
      const b = (r.bodies || []).find((x) => x.body === ctx.body);
      if (!b || !biome || b.biomes.indexOf(biome) < 0) continue;
      const seed = ((ctx.rocSeed | 0) + hash(name) + hash(r.type)) | 0, res = rocksOnQuad(r.freq, area, seed);
      types.push({ type: r.type, name: r.name, frequency: r.freq, small: !!r.small, take: !!r.take, n: res.n, count: res.count, rolled: res.rolled, draw: res.draw, seed: seed });
    }
    return { suffix: q.suffix, name: name, lat: c.lat, lon: c.lon, biome: biome, area: area, level: q.level, types: types };
  }

  /** All the deepest-level quads within `km` of a point (found by sampling, so a quad that only touches the circle may be missed), each as a quadReport. A limit on the count keeps a wide
   *  search from running away. */
  function scan(ctx, lat, lon, km, opts) {
    opts = opts || {};
    const level = opts.level !== undefined ? opts.level : MAX_LEVEL[ctx.body];
    if (!Number.isFinite(level) || level < 1) return { quads: [], note: 'no quads of that body carry rocks' };
    const R = ctx.radius, edge = (Math.PI * R / 2) / Math.pow(2, level), step = edge * 0.4 / 1000, found = new Map();
    const max = opts.max || 400;
    const rows = Math.ceil(km / step);
    for (let a = -rows; a <= rows; a++) for (let b = -rows; b <= rows; b++) {
      const e = a * step * 1000, nn = b * step * 1000;
      if (Math.hypot(e, nn) > km * 1000 + edge) continue;
      const p = Pqs.offset(R, lat, lon, e, nn), q = quadAt(level, p.lat, p.lon);
      if (!found.has(q.suffix)) { found.set(q.suffix, q); if (found.size > max) return { quads: [], note: 'more than ' + max + ' quads: pick a smaller radius' }; }
    }
    return { quads: [...found.values()].map((q) => quadReport(q, ctx)) };
  }

  return { MAX_LEVEL: MAX_LEVEL, FACES: FACES, SIDE: SIDE, hash: hash, planeAxes: planeAxes, quadAt: quadAt, quadOf: quadOf, vertexDir: vertexDir, centreOf: centreOf, quadArea: quadArea,
    roundEven: roundEven, rocksOnQuad: rocksOnQuad, quadReport: quadReport, scan: scan, dirOf: dirOf, latLon: latLon };
});
