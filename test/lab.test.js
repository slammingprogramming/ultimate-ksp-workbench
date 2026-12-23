// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Lab = require('../js/lab.js');

test('lab numbers come from the part file', () => {
  const l = Lab.part();
  assert.deepEqual([l.storage, l.rate, l.scientist, l.time, l.mult, l.cap], [750, 0.5, 0.25, 7, 5, 500]);
});

test('scientists: 1 + 0.25 x level each; the data decays exponentially at rate x scientists / 10^researchTime', () => {
  assert.equal(Lab.scientists([3]), 1.75);
  assert.equal(Lab.scientists([0, 5]), 1 + 2.25);
  assert.ok(Math.abs(Lab.decay([3]) - 0.5 * 1.75 / 1e7) < 1e-18);
});

test('run: science = multiplier x data x (1 - e^-kt); the cap stops it; no scientist, no science', () => {
  const r = Lab.run({ data: 600, levels: [3], days: 50 });
  const k = 0.5 * 1.75 / 1e7, t = 50 * 21600;
  assert.ok(Math.abs(r.science - 5 * 600 * (1 - Math.exp(-k * t))) < 1e-9);
  assert.ok(Math.abs(r.startPerDay - 5 * k * 600 * 21600) < 1e-9);
  assert.ok(Math.abs(r.dataLeft - (600 - r.science / 5)) < 1e-9);
  assert.equal(Lab.run({ data: 600, levels: [] }).ok, false);
  const capped = Lab.run({ data: 750, levels: [5, 5], days: 10000 });
  assert.equal(capped.science, 500); assert.ok(capped.capped && isFinite(capped.daysToCap));
  assert.equal(Lab.run({ data: 750, levels: [3], days: 10, held: 500 }).science, 0);
  assert.ok(Lab.run({ data: 750, levels: [5] }).halfLifeDays < Lab.run({ data: 750, levels: [0] }).halfLifeDays);
});
