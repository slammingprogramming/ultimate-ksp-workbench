// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Chute = require('../js/chute.js');
const FD = require('../js/flight-data.js');

const KERBIN = { id: 'Kerbin' };

test('parachute heat: the constructor defaults, a reference safe speed per canopy, and part-file overrides', () => {
  assert.equal(Chute.spec({}).maxTemp, 600);
  assert.equal(Chute.spec({ maxTemp: 650 }).safeMult, 0.95);
  assert.equal(Chute.spec(FD.parts.radialDrogue.chute).tma, 0.08);
  // a hotter canopy tolerates more speed
  const mk16 = Chute.refSpeed(FD.parts.parachuteSingle.chute), drogue = Chute.refSpeed(FD.parts.parachuteDrogue.chute);
  assert.ok(mk16 > 200 && mk16 < 350, 'Mk16 reference safe speed ' + mk16);
  assert.ok(drogue > mk16);
});

test('parachute heat: slow is safe, very fast is unsafe, and the safe speed is the edge between them', () => {
  const ch = FD.parts.parachuteSingle.chute;
  assert.equal(Chute.safety(ch, 20, KERBIN, 3000, 100).status, 'safe');
  assert.equal(Chute.safety(ch, 20, KERBIN, 3000, 900).status, 'unsafe');
  const v = Chute.maxSpeed(ch, 20, KERBIN, 3000, 'safe');
  assert.equal(Chute.safety(ch, 20, KERBIN, 3000, v - 1).status, 'safe');
  assert.notEqual(Chute.safety(ch, 20, KERBIN, 3000, v + 1).status, 'safe');
  assert.ok(Chute.maxSpeed(ch, 20, KERBIN, 3000, 'risky') >= v);
});
