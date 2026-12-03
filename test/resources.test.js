// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../js/resources.js');

const ORE_CFG = `GLOBAL_RESOURCE
{
	ResourceName = Ore
	ResourceType = 0
	Distribution
	{
		PresenceChance = 100
		MinAbundance = 1
		MaxAbundance = 15
		Variance = 50
		Dispersal = 3
	}
}
PLANETARY_RESOURCE
{
	ResourceName = Ore
	ResourceType = 0
	PlanetName = Jool
	Distribution
	{
		PresenceChance = 0
		MinAbundance = 0
		MaxAbundance = 0
		Variance = 0
		Dispersal = 0
	}
}
`;

test('config: the Ore.cfg text gives the stock numbers', () => {
  const c = R.parseConfig(ORE_CFG);
  assert.strictEqual(c.global.length, 1);
  assert.deepStrictEqual([c.global[0].name, c.global[0].type, c.global[0].d.MaxAbundance, c.global[0].d.Variance, c.global[0].d.Dispersal], ['Ore', 0, 15, 50, 3]);
  assert.strictEqual(c.planet[0].body, 'Jool');
  assert.strictEqual(c.planet[0].d.PresenceChance, 0);
});

test('KSPRandom is the subtractive generator: seeded the same it repeats, values are in range', () => {
  const a = R.kspRandom(12345), b = R.kspRandom(12345), c = R.kspRandom(12346);
  const sa = [], sb = [], sc = [];
  for (let i = 0; i < 30; i++) { sa.push(a.next(100)); sb.push(b.next(100)); sc.push(c.next(100)); }
  assert.deepStrictEqual(sa, sb);
  assert.notDeepStrictEqual(sa, sc);
  assert.ok(sa.every((v) => v >= 0 && v < 100));
  for (let i = 0; i < 100; i++) { const d = a.nextDouble(); assert.ok(d >= 0 && d < 1); }
});

test('the seed of a place uses the game seed, body index, resource, body and biome names (32-bit wrap)', () => {
  const s1 = R.abundanceSeed(844117190, 2, 'Ore', 'Mun', 'Midlands', 0), s2 = R.abundanceSeed(844117190, 2, 'Ore', 'Mun', 'Highlands', 0), s3 = R.abundanceSeed(39484877, 2, 'Ore', 'Mun', 'Midlands', 0);
  assert.notStrictEqual(s1, s2);
  assert.notStrictEqual(s1, s3);
  assert.ok(Number.isInteger(s1) && s1 >= -2147483648 && s1 <= 2147483647);
  // by hand: 844117190 * 3, * (3 * 'r'), * (3 * 'u'), + 8 * 'i' * 1
  const hand = (Math.imul(Math.imul(Math.imul(844117190, 3), 3 * 114), 3 * 117) + Math.imul(8 * 105, 1)) | 0;
  assert.strictEqual(s1, hand);
});

test('noise: bounded, repeatable, different for another table', () => {
  const n1 = R.noiseGen([1, 2, 3, 4, 5, 6, 7, 0]), n2 = R.noiseGen([7, 6, 5, 4, 3, 2, 1, 0]);
  let max = 0, differ = 0;
  for (let i = 0; i < 300; i++) {
    const x = Math.sin(i) * 3, y = Math.cos(i * 0.7) * 3, z = Math.sin(i * 0.3);
    const v = n1.noise(x, y, z);
    assert.strictEqual(v, n1.noise(x, y, z));
    if (v !== n2.noise(x, y, z)) differ++;
    max = Math.max(max, Math.abs(v));
  }
  assert.ok(max > 0.15 && max < 1.3, 'range ' + max);          // the game's noise is about +-0.3: its constant is 8 where a unit-range simplex noise uses 32
  assert.ok(differ > 100);
});

test('ore: between 0 and about 20 %, none on the Sun and Jool, a save\'s seed changes the map, the Abundance setting scales it', () => {
  const q = { gameSeed: 844117190, body: 'Mun', biome: 'Midlands', lat: 12, lon: 34 };
  const v = R.abundance(q);
  assert.ok(v > 0.005 && v < 0.2, 'ore ' + v);
  assert.strictEqual(R.abundance(q), v);
  assert.strictEqual(R.abundance(Object.assign({}, q, { body: 'Jool' })), 0);
  assert.strictEqual(R.abundance(Object.assign({}, q, { body: 'Sun' })), 0);
  assert.notStrictEqual(R.abundance(Object.assign({}, q, { gameSeed: 39484877 })), v);
  assert.ok(Math.abs(R.abundance(Object.assign({}, q, { difficulty: 0.5 })) - v) > 1e-6);
  let lo = 1, hi = 0;
  for (const row of R.grid({ gameSeed: 844117190, body: 'Duna', biome: 'Lowlands' }, 10)) for (const x of row) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  assert.ok(lo >= 0 && hi < 0.25 && hi > lo);
});

test('a save gives its seeds', () => {
  const text = 'GAME\n{\n\tversion = 1.12.5\n\tTitle = Test (CAREER)\n\tSeed = 1968996543\n\tROCSeed = 1621905035\n\tPARAMETERS\n\t{\n\t\tDIFFICULTY\n\t\t{\n\t\t\tResourceAbundance = 0.75\n\t\t}\n\t}\n\tSCENARIO\n\t{\n\t\tname = ResourceScenario\n\t\tRESOURCE_SETTINGS\n\t\t{\n\t\t\tGameSeed = 844117190\n\t\t\tROCMissionSeed = 844117190\n\t\t}\n\t}\n}\n';
  const r = R.seedsFromSave(text);
  assert.strictEqual(r.gameSeed, 844117190);
  assert.strictEqual(r.rocSeed, 1621905035);
  assert.strictEqual(r.abundance, 0.75);
  assert.strictEqual(R.seedsFromSave('nothing'), null);
});

test('rocks per quad follow the rule of the game', () => {
  assert.strictEqual(R.rocQuad(5, 3.2).whole, 16);
  assert.strictEqual(R.rocQuad(0, 3).expected, 0);
  assert.strictEqual(R.rocQuad(0.5, 1.2).chance, 1);               // n = 0.6: round(1/n) = 2, Range(1,2) is always 1
  assert.ok(Math.abs(R.rocQuad(0.1, 2).chance - 1 / 4) < 1e-12);   // n = 0.2: round(1/n) = 5, one in four
  assert.ok(Math.abs(R.rocQuad(0.1, 0.1).chance - 1 / 99) < 1e-12);
  const t = R.rocTable([{ type: 'A', name: 'A', freq: 1, bodies: [{ body: 'Mun', biomes: ['Poles'] }] }], 'Mun', 'Midlands', 2);
  assert.strictEqual(t.length, 1); assert.strictEqual(t[0].here, false); assert.strictEqual(t[0].quad.expected, 0);
  assert.strictEqual(R.rocTable([{ type: 'A', name: 'A', freq: 1, bodies: [{ body: 'Mun', biomes: ['Poles'] }] }], 'Mun', 'Poles', 2)[0].quad.whole, 2);
});
