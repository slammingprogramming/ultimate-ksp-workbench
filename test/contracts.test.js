// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/contracts.js');

// Seeds and types of offered contracts of a real save whose weights were all still at the default (ground truth for the replay).
const GROUND = [[-1331702201, 'SurveyContract'], [-1331702168, 'PartTest'], [-1039617272, 'ExplorationContract'], [-855594350, 'SurveyContract'], [-1331432125, 'PartTest'], [-1331702203, 'PartTest']];

test('the type pick replays the game for saved seeds', () => {
  for (const [seed, type] of GROUND) assert.strictEqual(C.pick(seed, {}), type, String(seed));
});

test('weights decide the chances and move by the game\'s deltas', () => {
  const m = C.mix({ PartTest: 90 });
  assert.strictEqual(m[0].type, 'PartTest');
  assert.ok(Math.abs(m[0].chance - 90 / (90 + 21 * 30)) < 1e-12);
  assert.ok(Math.abs(m.reduce((a, r) => a + r.chance, 0) - 1) < 1e-12);
  assert.strictEqual(C.adjust(30, 'accept'), 42);
  assert.strictEqual(C.adjust(88, 'accept'), 90);
  assert.strictEqual(C.adjust(12, 'decline'), 10);
  assert.strictEqual(C.adjust(30, 'withdrawnRead'), 28);
  assert.deepStrictEqual(C.stepsTo(30, 'accept'), { steps: 5, weight: 90 });
});

test('the clock seed folds the ticks the way RefreshContracts does', () => {
  assert.strictEqual(C.clockSeed(5n), 5);
  assert.strictEqual(C.clockSeed(0x7FFFFFFFn), 0x7FFFFFFF);
  assert.strictEqual(C.clockSeed(0x100000000n), 0x1000000);
  assert.strictEqual(C.clockSeed(0x80000000n), 0);                  // bit 31 is in neither mask
});

test('a save is read: weights, types in order, contracts, replay', () => {
  const text = `GAME
{
	SCENARIO
	{
		name = ContractSystem
		update = 12.5
		WEIGHTS
		{
			PartTest = 30
			SurveyContract = 30
			ExplorationContract = 30
			Kerbin = 30
		}
		CONTRACTS
		{
			CONTRACT
			{
				type = SurveyContract
				seed = 5
				state = Offered
				prestige = 0
				targetBody = 1
			}
		}
	}
}
`;
  const s = C.fromSave(text);
  assert.deepStrictEqual(s.types, ['PartTest', 'SurveyContract', 'ExplorationContract']);
  assert.strictEqual(s.contracts.length, 1);
  const r = C.replay(s);
  assert.strictEqual(r.length, 1);
  assert.ok(['PartTest', 'SurveyContract', 'ExplorationContract'].indexOf(r[0].predicted) >= 0);
  assert.strictEqual(C.fromSave('nothing'), null);
});

test('refresh batches: default weights explain a batch made with them, and the list of totals holds the real total', () => {
  const types = C.TYPES, mk = (seed) => ({ type: C.pick(seed, {}), seed: seed, state: 'Offered' });
  const save = { weights: {}, types: types, contracts: [mk(-1331702203), mk(-1331702201), mk(-1331702176), mk(-1331702168), mk(-1331702156), mk(900000000)] };
  const b = C.batches(save);
  assert.strictEqual(b.length, 2);
  assert.ok(b[0].same && b[0].totals.indexOf(660) >= 0, JSON.stringify(b[0].totals));
  assert.strictEqual(b[0].currentTotal, 660);
  const drifted = Object.assign({}, save, { weights: { SurveyContract: 90, PartTest: 10 } });
  assert.ok(C.batches(drifted)[0].totals.indexOf(660) >= 0 && !C.batches(drifted)[0].same);
});
