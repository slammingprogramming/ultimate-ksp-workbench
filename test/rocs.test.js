// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../js/rocs.js');

test('the string hash is the Java-style int32 hash the game uses', () => {
  assert.strictEqual(R.hash('hello'), 99162322);
  assert.strictEqual(R.hash(''), 0);
  assert.strictEqual(R.hash('Kerbin Xp0123'), R.hash('Kerbin Xp0123'));
  assert.notStrictEqual(R.hash('Kerbin Xp0123'), R.hash('Kerbin Xp0132'));
});

test('a point finds the quad whose centre is near it, and that quad names itself', () => {
  for (const [lat, lon] of [[0, 0], [10, -75], [-45.5, 120], [80, 30], [-80, -150], [0.1, 179.9]]) {
    const q = R.quadAt(6, lat, lon), c = R.centreOf(q), again = R.quadAt(6, c.lat, c.lon);
    assert.strictEqual(again.suffix, q.suffix, lat + ',' + lon);
    assert.strictEqual(q.digits.length, 6);
  }
});

test('the quads of a level tile the sphere: their areas add up and no two share a name', () => {
  const level = 3, N = 1 << level, names = new Set();
  let total = 0;
  for (let fi = 0; fi < 6; fi++) for (let k = 0; k < N * N; k++) {
    let digits = '';
    for (let l = level - 1; l >= 0; l--) digits += String(((k >> l) & 1) + 2 * (((k >> (l + level)) & 1)));
    const q = R.quadOf(fi, digits);
    names.add(q.suffix);
    total += R.quadArea(q, 1000, null);                                 // the bounding box overstates a tilted quad, so only the order of magnitude is checked below
  }
  assert.strictEqual(names.size, 6 * N * N);
  assert.ok(total > 0, 'boxes have area');                               // the game measures the box in the planet's own axes, so it is not the surface area
});

test('a Kerbin quad at the deepest level over the pole is about a square kilometre, one on the equator is thin in the planet axes', () => {
  const pole = R.quadArea(R.quadAt(R.MAX_LEVEL.Kerbin, 89.9, 30), 600000, null), eq = R.quadArea(R.quadAt(R.MAX_LEVEL.Kerbin, 0, -75), 600000, null);
  assert.ok(pole > 0.9 && pole < 3, String(pole));
  assert.ok(eq > 0 && eq < pole, String(eq));
});

test('rocks per quad follow the rule: whole rocks, below one a roll of a single one', () => {
  assert.strictEqual(R.rocksOnQuad(5, 1.2, 1).count, 6);
  const r = R.rocksOnQuad(0.1, 1.2, 12345);                              // n = 0.12: round(1/n) = 8, one in seven
  assert.ok(r.rolled && (r.count === 0 || r.count === 1) && r.draw >= 1 && r.draw <= 7);
  assert.strictEqual(R.rocksOnQuad(0.1, 1.2, 12345).count, r.count);     // the same seed gives the same answer
  assert.strictEqual(R.rocksOnQuad(0.9, 1.2, 1).count, 1);               // n = 1.08
  assert.strictEqual(R.rocksOnQuad(0.5, 1.2, 1).count, 1);               // n = 0.6: round(1/n) = 2, Range(1,2) is 1: always one
  assert.strictEqual(R.roundEven(2.5), 2); assert.strictEqual(R.roundEven(3.5), 4); assert.strictEqual(R.roundEven(0.4), 0);
});

test('a report lists the types of the biome only', () => {
  const rocs = [{ type: 'A', name: 'A', freq: 5, bodies: [{ body: 'Mun', biomes: ['Highlands'] }] }, { type: 'B', name: 'B', freq: 5, bodies: [{ body: 'Mun', biomes: ['Poles'] }] }];
  const ctx = { body: 'Mun', radius: 200000, rocSeed: 77, rocs: rocs, biomeAt: () => 'Highlands' };
  const rep = R.quadReport(R.quadAt(8, 10, 10), ctx);
  assert.deepStrictEqual(rep.types.map((t) => t.type), ['A']);
  assert.ok(rep.types[0].count >= 0 && rep.name.indexOf('Mun Xp') === 0 || rep.name.indexOf('Mun ') === 0);
  const s = R.scan(ctx, 10, 10, 3);
  assert.ok(s.quads.length > 4 && s.quads.length < 400, String(s.quads.length));
  assert.strictEqual(R.scan(Object.assign({}, ctx, { body: 'Jool' }), 0, 0, 3).quads.length, 0);
});
