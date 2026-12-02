// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Rv = require('../js/rendezvous.js');

const gm = 3.5316e12, R = 600000;
const mk = (alt, i, lan, m0) => ({ a: R + alt, e: 0, i: i, lan: lan, w: 0, m0: m0, epoch: 0 });

test('relative: phase angle, equal periods and a plane change of 2 v sin(i/2)', () => {
  const r = Rv.relative(mk(100000, 0, 0, 0), mk(100000, 0, 0, 0.5), gm, 0);
  assert.ok(Math.abs(r.phase - 0.5) < 1e-6);
  assert.strictEqual(r.nodes, null);
  const q = Rv.relative(mk(100000, 0, 0, 0), mk(100000, 10, 0, 1), gm, 0);
  assert.ok(Math.abs(q.inclinationDeg - 10) < 1e-6);
  const v = Math.sqrt(gm / (R + 100000));
  assert.ok(Math.abs(q.nodes[0].dv - 2 * v * Math.sin(5 * Math.PI / 180)) < 1);
  assert.ok(q.nodes[0].t <= q.nodes[1].t);
});

test('phasing: more laps cost less speed; the chaser ends up where the target is', () => {
  const rows = Rv.phasing({ r: R + 100000, phase: 0.5 }, gm, 0, 5);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].dv < rows[i - 1].dv);
  const T = 2 * Math.PI * Math.sqrt(Math.pow(R + 100000, 3) / gm);
  // after k phasing laps the chaser has gained exactly the phase angle on the target
  const k = 3, row = rows[k - 1];
  assert.ok(Math.abs(k * (T - row.period) / T * 2 * Math.PI - 0.5) < 1e-9);
  assert.strictEqual(row.direction, 'retrograde', 'a target ahead is caught from a lower, faster orbit');
});

test('intercept: coplanar circular orbits cost about a Hohmann transfer', () => {
  const rows = Rv.intercept(mk(100000, 0, 0, 0), mk(250000, 0, 0, 2.0), gm, 0, {});
  assert.ok(rows.length >= 1);
  const r1 = R + 100000, r2 = R + 250000, a = (r1 + r2) / 2;
  const v1 = Math.sqrt(gm / r1), v2 = Math.sqrt(gm / r2);
  const hoh = Math.abs(Math.sqrt(gm * (2 / r1 - 1 / a)) - v1) + Math.abs(v2 - Math.sqrt(gm * (2 / r2 - 1 / a)));
  assert.ok(rows[0].total >= hoh * 0.95 && rows[0].total < hoh * 1.3, 'total ' + rows[0].total + ' vs Hohmann ' + hoh);
});

test('approach: speeds shrink towards the port and the budget is a few m/s', () => {
  const a = Rv.approach(2000, {});
  assert.strictEqual(a.legs.length, 3);
  assert.ok(a.legs[0].speed > a.legs[1].speed && a.legs[1].speed >= a.legs[2].speed);
  assert.ok(a.dv > 1 && a.dv < 30);
});
