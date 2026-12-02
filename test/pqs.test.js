// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Pqs = require('../js/pqs.js');

test('Unity random: the same seed gives the same numbers, Range stays inside [min, max)', () => {
  const a = Pqs.unityRandom(453453435), b = Pqs.unityRandom(453453435), c = Pqs.unityRandom(453453436);
  const sa = [], sb = [], sc = [];
  for (let i = 0; i < 50; i++) { sa.push(a.range(0, 255)); sb.push(b.range(0, 255)); sc.push(c.range(0, 255)); }
  assert.deepStrictEqual(sa, sb);
  assert.notDeepStrictEqual(sa, sc);
  assert.ok(sa.every((v) => v >= 0 && v < 255));
  // the state setup of the game's generator: s1 = s0 * 1812433253 + 1 (mod 2^32); the first output of seed 0 is fixed by it
  const z = Pqs.unityRandom(0);
  assert.strictEqual(typeof z.next(), 'number');
});

test('Simplex: deterministic per seed, about -1..1, table entry 255 stays 180', () => {
  const perm = Pqs.simplexPerm(1384047773);
  assert.strictEqual(perm.length, 512);
  assert.strictEqual(perm[255], 180);
  assert.strictEqual(perm[255 + 256], 180);
  const s1 = Pqs.simplex(7, 4, 0.5, 3), s2 = Pqs.simplex(7, 4, 0.5, 3), s3 = Pqs.simplex(8, 4, 0.5, 3);
  let max = 0, differ = 0;
  for (let i = 0; i < 400; i++) {
    const x = Math.sin(i) * 0.9, y = Math.cos(i * 1.3) * 0.7, z = Math.sin(i * 0.37) * 0.5;
    const v = s1(x, y, z);
    assert.strictEqual(v, s2(x, y, z));
    if (v !== s3(x, y, z)) differ++;
    max = Math.max(max, Math.abs(v));
  }
  assert.ok(max <= 1.05 && max > 0.3, 'range ' + max);
  assert.ok(differ > 300);
});

test('libnoise: ridged, billow, perlin and voronoi stay in their ranges and repeat', () => {
  const r = Pqs.ridged(4, 2, 6, 99, 1), b = Pqs.billow(4, 2, 0.5, 4, 99, 2), p = Pqs.perlin(4, 2, 0.5, 4, 99, 0), v = Pqs.voronoi(10, 0, 5);
  for (let i = 0; i < 300; i++) {
    const x = Math.sin(i * 0.7) * 3, y = Math.cos(i * 0.4) * 3, z = Math.sin(i * 0.11) * 3;
    assert.strictEqual(r(x, y, z), r(x, y, z));
    assert.ok(r(x, y, z) > -1.6 && r(x, y, z) < 1.6);
    assert.ok(Math.abs(b(x, y, z)) < 3);
    assert.ok(Math.abs(p(x, y, z)) < 3);
    assert.ok(v(x, y, z) >= -1 && v(x, y, z) < 1.7);
  }
});

test('height map sampling: a pixel is read at i / width, blended with its neighbours, wrapping at the edge', () => {
  const bytes = new Uint8Array([0, 255, 0, 255]);                   // 2 x 2: row 0 = 0, 255; row 1 = 0, 255
  const map = { w: 2, h: 2, bytes: bytes };
  assert.strictEqual(Pqs.sampleMap(map, 0, 0), 0);
  assert.ok(Math.abs(Pqs.sampleMap(map, 0.5, 0) - 1) < 1e-6);
  assert.ok(Math.abs(Pqs.sampleMap(map, 0.25, 0) - 0.5) < 1e-6);
  assert.ok(Math.abs(Pqs.sampleMap(map, 0.75, 0) - 0.5) < 1e-6, 'past the last pixel it blends back to the first');
  assert.ok(Math.abs(Pqs.sampleMap(map, 1.25, 0) - 0.5) < 1e-6, 'coordinates wrap');
});

test('curve: Unity Hermite keys, clamped outside', () => {
  const c = Pqs.curve({ keys: [[0, 0, 0, 0], [1, 1, 0, 0]] });
  assert.strictEqual(c(-1), 0);
  assert.strictEqual(c(2), 1);
  assert.ok(Math.abs(c(0.5) - 0.5) < 1e-9);
});

test('body: a map plus a simplex module, in module order, with height above the radius', () => {
  const mods = [{ cls: 'VertexSimplexHeight', order: 20, enabled: 1, seed: 5, deformity: 100, octaves: 3, persistence: 0.5, frequency: 4 },
    { cls: 'VertexHeightMap', order: 10, enabled: 1, deformity: 1000, offset: -200 }];
  const map = { w: 4, h: 2, bytes: new Uint8Array(8).fill(255) };
  const b = Pqs.body(mods, map);
  const h = b.height(10, 20);
  assert.ok(Math.abs(h - (800 + 0)) <= 100.0001, 'map gives 800, simplex adds at most 100: ' + h);
  assert.strictEqual(b.height(10, 20), h);
  assert.strictEqual(b.radiusMin, -300);
});

test('body: offset, ocean flattening and plain noise modules apply in order', () => {
  const map = { w: 4, h: 2, bytes: new Uint8Array(8).fill(0) };
  const b = Pqs.body([{ cls: 'VertexHeightMap', order: 1, enabled: 1, deformity: 1000, offset: 0 }, { cls: 'VertexHeightOffset', order: 2, enabled: 1, offset: -50 },
    { cls: 'FlattenOcean', order: 3, enabled: 1, oceanRadius: 0 }], map);
  assert.strictEqual(b.height(5, 5), 0, 'below the ocean radius is raised to it');
  const n = Pqs.body([{ cls: 'VertexHeightNoise', order: 1, enabled: 1, noiseType: 0, deformity: 100, seed: 3, frequency: 4, lacunarity: 2, persistance: 0.5, octaves: 3, mode: 1 }], map);
  assert.ok(Math.abs(n.height(5, 5)) <= 300 && n.height(5, 5) === n.height(5, 5));
});

test('FlattenArea: flat inside the inner radius, eased out to the outer radius, untouched beyond', () => {
  const R = 100000, map = { w: 4, h: 2, bytes: new Uint8Array(8).fill(255) };
  const mods = [{ cls: 'VertexHeightMap', order: 1, enabled: 1, deformity: 1000, offset: 0 },
    { cls: 'FlattenArea', order: 2, enabled: 1, outerRadius: 4000, innerRadius: 1000, position: [R, 0, 0], flattenTo: 300, smoothStart: 0, smoothEnd: 0 }];
  const b = Pqs.body(mods, () => map, R);
  assert.strictEqual(b.height(0, 0), 300, 'the centre is flattened to the set height');
  const mid = b.height(0, 1500 / R * 180 / Math.PI);   // about 1500 m out
  assert.ok(mid > 300 && mid < 1000, 'eased between: ' + mid);
  assert.strictEqual(b.height(0, 20), 1000, 'far away: the map');
});

test('MapDecal: a decal map stamps its height around the position, MapDecalTangent sets a plane', () => {
  const R = 50000, map = { w: 8, h: 8, bpp: 2, bytes: new Uint8Array(8 * 8 * 2).fill(255) };
  const base = { cls: 'VertexHeightMap', order: 1, enabled: 1, deformity: 0, offset: 100 };
  const dec = { cls: 'MapDecal', order: 2, enabled: 1, radius: 2000, position: [R, 0, 0], angle: 0, map: 'k', deformity: 50, cullBlack: false, useAlphaSmoothing: true, absolute: false, absoluteOffset: 0, smoothHeight: 0, smoothColor: 0 };
  const flat = { w: 2, h: 2, bytes: new Uint8Array(4) };
  const b = Pqs.body([base, dec], (k) => (k ? map : flat), R);
  assert.ok(Math.abs(b.height(0, 0) - 150) < 1e-6, 'the stamp adds deformity * height at its centre: ' + b.height(0, 0));
  assert.strictEqual(b.height(0, 30), 100, 'outside the stamp nothing changes');
  const tan = Object.assign({}, dec, { cls: 'MapDecalTangent', absolute: true, absoluteOffset: 20 });
  const t = Pqs.body([base, tan], (k) => (k ? map : flat), R);
  assert.ok(Math.abs(t.height(0, 0) - 70) < 1e-6, 'absolute: offset + deformity * height / cos: ' + t.height(0, 0));
});

test('PQSLandControl: where a land class has a minimum real height the ground is lifted to it, plus the alteration (Kerbin polar ice)', () => {
  const noise = { blend: 0, seed: 1, octaves: 1, persistence: 1, frequency: 1 };
  const cov = { blend: 0, seed: 4, octaves: 4, persistence: 0.7, frequency: 5 };
  const ice = { name: 'IceCaps', alt: [-10, -10, 10, 10], lat: [-1, -1, 0.09, 0.09], latDouble: true, lon: [-1, -1, 2, 2], coverage: cov, minimumRealHeight: 20, alterRealHeight: 10 };
  const mods = [{ cls: 'VertexHeightMap', order: 1, enabled: 1, deformity: 0, offset: -1100 },
    { cls: 'PQSLandControl', order: 2, enabled: 1, classes: [ice], vHeightMax: 3500, altitude: noise, latitude: noise, longitude: noise }];
  const b = Pqs.body(mods, () => ({ w: 2, h: 2, bytes: new Uint8Array(4) }), 600000);
  const pole = b.height(89.6, -101.6), south = b.height(-89.6, 10), mid = b.height(10, 10);
  assert.ok(Math.abs(pole - 30) < 1e-6 && Math.abs(south - 30) < 1e-6, 'both poles: 20 m minimum plus 10 m: ' + pole + ' ' + south);
  assert.strictEqual(mid, -1100, 'away from the poles the ground is unchanged');
});

test('VertexPlanet: Minmus-style terrain stays between the sea-level floor and the deformity, and is repeatable', () => {
  const w = (d, o, p, f) => ({ deformity: d, octaves: o, persistence: p, frequency: f });
  const m = { cls: 'VertexPlanet', order: 100, enabled: 1, seed: 23123, deformity: 5000, oceanLevel: 0, oceanStep: 0, oceanDepth: 0, oceanSnap: false, terrainSmoothing: 0.1, terrainShapeStart: 2, terrainShapeEnd: -2,
    terrainRidgesMin: 0.4, terrainRidgesMax: 1, continental: w(1, 10, 0.4, 1), continentalRuggedness: w(1, 4, 0.5, 0.5), continentalSharpnessMap: w(50, 4, 0.55, 1.5),
    continentalSharpness: { deformity: 0.001, octaves: 4, persistence: 0.5, frequency: 0.5 }, terrainType: w(1, 12, 0.7, 4), ridgeBalance: 0.1 };
  const b = Pqs.body([m], () => null, 60000);
  let lo = 1e9, hi = -1e9;
  for (let la = -80; la <= 80; la += 8) for (let lo2 = -180; lo2 < 180; lo2 += 8) { const h = b.height(la, lo2); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  assert.ok(lo >= 0 && hi > 3000 && hi < 6000, lo + ' .. ' + hi);
  assert.strictEqual(b.height(12, 34), b.height(12, 34));
});

test('pack: header, maps and the slope and profile helpers', () => {
  const mods = [{ cls: 'VertexHeightMap', order: 10, enabled: 1, deformity: 1000, offset: 0 }];
  const bytes = Buffer.alloc(16 * 8); for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) bytes[y * 16 + x] = y * 30;   // rises towards the north
  const header = Buffer.from(JSON.stringify({ version: 1, bodies: { T: { mods: mods, w: 16, h: 8, off: 0, len: bytes.length } } }));
  const len = Buffer.alloc(4); len.writeUInt32LE(header.length);
  const raw = zlib.gunzipSync(zlib.gzipSync(Buffer.concat([len, header, bytes])));
  const pk = Pqs.loadPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  assert.deepStrictEqual(pk.names(), ['T']);
  const fn = pk.body('T');
  assert.strictEqual(pk.body('T'), fn, 'built once');
  const R = 200000;
  const s = Pqs.slopeAt(fn, R, 10, 30, 10);
  assert.ok(s > 0 && s < 20, 'slope ' + s);
  const pr = Pqs.profile(fn, R, [10, 30], [30, 30], 500);
  assert.ok(pr.length > 60000 && pr.height.length > 100);
  assert.ok(pr.height[pr.height.length - 1] > pr.height[0], 'north is higher');
});

// ---- against the game itself --------------------------------------------------------------------------------------------------------------
// The heights below are positions of objects lying on the ground in saves of the game (a flag, a Kerbal on EVA, landed craft and debris): their altitude is the
// surface height plus the object's own offset, so the generator should agree with them to a few metres. Needs the terrain pack made from the game files:
//   KSP_TERRAIN_PACK=<terrain.pack> npm test        (skipped when the file is not given)
const packFile = process.env.KSP_TERRAIN_PACK;
test('against the game: heights of objects on the ground (needs KSP_TERRAIN_PACK)', { skip: !packFile || !fs.existsSync(packFile || '') }, () => {
  const raw = zlib.gunzipSync(fs.readFileSync(packFile)), pk = Pqs.loadPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  // [body, lat, lon, altitude in the save, what it is, allowed difference]. Flags and Kerbals on EVA stand on the ground; landed craft and debris sit a little above it.
  const cases = [['Kerbin', 4.7496, -79.8284, 1086.73, 'EVA Kerbal', 1], ['Kerbin', 4.7496, -79.8283, 1086.89, 'flag', 1], ['Kerbin', 89.59098, -101.58846, 30.404, 'flag at the north pole', 0.8],
    ['Kerbin', -86.4806, -48.5292, 30.403, 'flag near the south pole', 0.8], ['Kerbin', -0.252, -75.0582, 123.597, 'debris 5 km from the space centre', 1.5], ['Kerbin', -6.68108, -142.7599, 1680.7, 'debris', 3],
    ['Kerbin', 42.9196, 135.9612, 5013.4, 'debris', 3.5], ['Kerbin', 4.7697, -79.8172, 1091.3, 'debris', 2.5], ['Mun', 1.7363, -155.9605, 1949.41, 'landed craft', 2], ['Mun', 1.7368, -155.9605, 1948.96, 'flag', 1.5],
    ['Duna', 13.8693, -81.0643, 815.62, 'landed craft', 1], ['Duna', 14.7088, -81.7125, 481.97, 'probe', 1], ['Duna', 4.2811, -74.878, 5117.65, 'ship', 1], ['Duna', 14.0552, -81.0819, 808.80, 'EVA Kerbal', 1],
    ['Duna', -18.626, -6.6910, 4726.35, 'EVA Kerbal', 1], ['Duna', 37.8281, -126.689, 1998.5, 'EVA Kerbal', 1], ['Eve', 6.4519, -18.9038, 3100.69, 'probe', 2], ['Dres', 33.6224, -131.6615, 707.91, 'probe', 1.5],
    ['Gilly', -13.8507, -142.1229, 5626.17, 'rover', 2]];
  for (const [b, lat, lon, alt, what, tol] of cases) {
    const h = pk.body(b).height(lat, lon);
    assert.ok(Math.abs(h - alt) <= tol, b + ' ' + what + ' ' + lat + ',' + lon + ': game ' + alt + ', generator ' + h.toFixed(2));
  }
  // the highest point of Minmus is 5.7 km; its flats are at sea level
  const mm = pk.body('Minmus'); let max = 0, min = 1e9;
  for (let la = -85; la <= 85; la += 5) for (let lo = -180; lo < 180; lo += 5) { const h = mm.height(la, lo); max = Math.max(max, h); min = Math.min(min, h); }
  assert.ok(max > 5500 && max < 5800 && min === 0, 'Minmus ' + min + ' .. ' + max);
});
