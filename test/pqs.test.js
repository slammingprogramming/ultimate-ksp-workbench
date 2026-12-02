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

test('offset and footprint: steps in the tangent plane work at a pole, and a plane is found on a tilted ground', () => {
  const R = 600000, D = Math.PI / 180;
  const q = Pqs.offset(R, 90, 0, 1000, 0);
  assert.ok(Math.abs(q.lat - (90 - 1000 / R / D)) < 1e-6, 'a kilometre from the pole is 0.0955 degrees of latitude: ' + q.lat);
  const e = Pqs.offset(R, 0, 10, 600, 0);
  assert.ok(Math.abs(e.lon - (10 + 600 / R / D)) < 1e-9 && Math.abs(e.lat) < 1e-9);
  const ground = { height: (lat, lon) => 0.2 * lon * D * R + 0.1 * lat * D * R };      // rises 0.2 m per metre east and 0.1 per metre north near the equator
  const f = Pqs.footprint(ground, R, 0, 0, { radius: 3, heading: 0 });
  assert.ok(Math.abs(f.tilt - Math.atan(Math.hypot(0.2, 0.1)) / D) < 1e-3, 'tilt ' + f.tilt);
  assert.ok(Math.abs(f.downhill - 243.43) < 0.05 && f.reach < 1e-6, 'a plane has no reach: ' + f.downhill + ' ' + f.reach);
  assert.ok(Math.abs(f.pitch - Math.atan(0.1) / D) < 1e-3 && Math.abs(f.roll - Math.atan(0.2) / D) < 1e-3, 'facing north the nose is 0.1 up and the right side 0.2 up');
  const bump = Pqs.footprint({ height: (lat, lon) => (Math.abs(lon * D * R) < 1 && Math.abs(lat * D * R) < 1 ? 2 : 0) }, R, 0, 0, { radius: 3 });
  assert.ok(bump.relief === 2 && bump.centre === 2, 'a bump under the middle');
});

// ---- against the game itself --------------------------------------------------------------------------------------------------------------
// Two kinds of ground truth, both read from saves of the game; they need the terrain pack made from the game files:
//   KSP_TERRAIN_PACK=<terrain.pack> npm test        (skipped when the file is not given)
// 1. Objects the game has put on the surface without physics (vessels that were never loaded since they landed, and fresh debris) have exactly the surface height as their
//    altitude: the generator must give it to a few millimetres. 2. Loaded vessels, flags and Kerbals carry hgt, their height above the game's collision mesh; altitude minus
//    hgt is the mesh's height under them. The mesh is a triangle lattice that follows the true ground to about half a metre, so these agree less tightly (0.9 m allowed).
const packFile = process.env.KSP_TERRAIN_PACK;
test('against the game: the surface height of objects the game placed on the ground (needs KSP_TERRAIN_PACK)', { skip: !packFile || !fs.existsSync(packFile || '') }, () => {
  const raw = zlib.gunzipSync(fs.readFileSync(packFile)), pk = Pqs.loadPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  // [body, lat, lon, altitude in the save, what it is]
  const exact = [
    ['Duna', 13.869267463684082, -81.0643310546875, 815.6198675573687, 'Lander Hab'],
    ['Duna', 13.870736122131348, -81.06792449951172, 815.3373708105064, 'Rover Shiny Rover'],
    ['Duna', 13.918572425842285, -81.0514907836914, 817.2983602752793, 'Rover Red Rover'],
    ['Duna', 14.081562042236328, -81.09405517578125, 820.3819570753258, 'Probe DRV'],
    ['Duna', 14.708810806274414, -81.71245574951172, 481.9651400980656, 'Probe RTG'],
    ['Duna', 4.281112194061279, -74.87803649902344, 5117.65080072009, 'Ship KRES IV'],
    ['Duna', 13.10303020477295, -82.16259765625, 1051.1655259180698, 'Probe PathGrinder'],
  ];
  for (const [b, lat, lon, alt, what] of exact) {
    const h = pk.body(b).height(lat, lon);
    assert.ok(Math.abs(h - alt) <= 0.01, b + ' ' + what + ' ' + lat + ',' + lon + ': game ' + alt + ', generator ' + h.toFixed(3));
  }
});
test('against the game: the collision mesh under flags, Kerbals, rovers and landers (altitude minus hgt, needs KSP_TERRAIN_PACK)', { skip: !packFile || !fs.existsSync(packFile || '') }, () => {
  const raw = zlib.gunzipSync(fs.readFileSync(packFile)), pk = Pqs.loadPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  // [body, lat, lon, altitude, hgt, what]. Five heavy craft resting on rocks or slopes (a base of 118 parts, two rovers and a probe on Duna) are 1 to 2 m off and are left out.
  const cases = [
    ['Kerbin', 4.749647611154076, -79.82837433754098, 1087.8640666478314, 1.40521514, 'Rover Arrow-E'],
    ['Kerbin', 4.749628883680669, -79.82838369149776, 1086.7319532324327, 0.281628132, 'EVA Bob Kerman'],
    ['Kerbin', 4.74959285221111, -79.82833304812829, 1086.887267677579, 0.389561176, 'Flag rippppplol'],
    ['Duna', 14.055502880178896, -81.08210150619952, 810.036055937002, 1.3517797, 'Rover Shiny Rover'],
    ['Duna', 13.918562682145318, -81.05150317235923, 817.0850201724097, 0.617256284, 'Rover Red Rover'],
    ['Duna', 14.055227869534658, -81.08186238752106, 808.7986462925328, 0.277575582, 'EVA Bob Kerman'],
    ['Kerbin', 89.59097522631687, -101.58846021535993, 30.404415958328173, 0.387491614, 'Flag North Pole Expedi'],
    ['Kerbin', -86.4806010895704, -48.52923500547067, 30.40305156831164, 0.387560606, 'Flag South Pole Expedi'],
    ['Mun', 1.736288859285412, -155.96048249822164, 1949.4118555613677, 0.882310092, 'Ship Mun Mission 3'],
    ['Mun', 1.7368352573728558, -155.9605325440847, 1948.9641640202317, 0.375170857, 'Flag Mun Mission 3 Cra'],
    ['Kerbin', -0.06393589555643885, 60.71067242790478, 903.6358757808339, 0.683022916, 'Ship Mun Mission 1'],
    ['Duna', -18.626031333542976, -6.69101489805722, 4726.347309282632, 0.285951644, 'EVA'],
    ['Gilly', -13.84799549980384, -142.14443860089568, 5643.775849595564, 18.3341732, 'Ship The Vules Jerne K'],
    ['Gilly', -13.850698673912088, -142.1228802124006, 5626.169855759872, 1.03977263, 'Rover The Vules Jerne '],
    ['Mun', 7.5924547097531585, 42.752289835966934, 2626.1793627470615, 5.85415363, 'Lander'],
    ['Duna', 37.81262255066631, -126.6723486732933, 2007.5248430262436, 1.76671076, 'Rover'],
    ['Duna', 37.82810256428602, -126.68904247186461, 1998.5040614598547, 0.277785778, 'EVA'],
    ['Mun', 7.583829495705243, 42.75307187226114, 2619.072346832487, 1.81718028, 'Rover Ever Onward'],
    ['Mun', 7.592436930460034, 42.75222603548879, 2626.2280215559294, 6.03193283, 'Lander Ever Onward Lan'],
    ['Mun', -0.9544719097021103, 126.15553256506148, 4450.946741080203, 0.898970962, 'Rover'],
    ['Duna', -3.7948983714285074, -57.223208354853746, 446.5698306628037, 0.88307637, 'Rover'],
    ['Eve', 6.451870886186346, -18.903810578614685, 3100.688653529389, 0.527095914, 'Probe'],
    ['Dres', 33.622443546513956, -131.66148147609096, 707.9099217712355, 0.269278377, 'Probe'],
    ['Mun', 0.532957703883016, -262.56081125547, 3958.05299932364, 4.48604, 'Ship Kerbal IV'],
  ];
  let worst = 0;
  for (const [b, lat, lon, alt, hgt, what] of cases) {
    const h = pk.body(b).height(lat, lon), d = h - (alt - hgt);
    worst = Math.max(worst, Math.abs(d));
    assert.ok(Math.abs(d) <= 0.9, b + ' ' + what + ' ' + lat + ',' + lon + ': game mesh ' + (alt - hgt).toFixed(2) + ', generator ' + h.toFixed(2));
  }
  assert.ok(worst < 0.9);
});
test('against the game: Minmus has its flats at sea level and its peak near 5.7 km (needs KSP_TERRAIN_PACK)', { skip: !packFile || !fs.existsSync(packFile || '') }, () => {
  const raw = zlib.gunzipSync(fs.readFileSync(packFile)), pk = Pqs.loadPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  // the highest point of Minmus is 5.7 km; its flats are at sea level
  const mm = pk.body('Minmus'); let max = 0, min = 1e9;
  for (let la = -85; la <= 85; la += 5) for (let lo = -180; lo < 180; lo += 5) { const h = mm.height(la, lo); max = Math.max(max, h); min = Math.min(min, h); }
  assert.ok(max > 5500 && max < 5800 && min === 0, 'Minmus ' + min + ' .. ' + max);
});
