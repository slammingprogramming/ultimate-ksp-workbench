// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Opt = require('../js/optimize.js');
const St = require('../js/staging.js');

test('search: finds the minimum of a smooth function on slider steps, and never leaves the range', () => {
  const r = Opt.search((x) => (x.a - 1.35) ** 2 + (x.b - 60) ** 2 / 10000, [{ name: 'a', lo: 0.05, hi: 3, step: 0.05 }, { name: 'b', lo: 0, hi: 200, step: 5 }], { budget: 200 });
  assert.ok(r.best && Math.abs(r.best.x.a - 1.35) < 1e-6 && r.best.x.b === 60, JSON.stringify(r.best));
  assert.ok(r.top.length > 1 && r.top[0].score <= r.top[1].score);
  const edge = Opt.search((x) => -x.a, [{ name: 'a', lo: 0, hi: 7, step: 1 }]);
  assert.strictEqual(edge.best.x.a, 7);
});

test('search: forbidden settings (Infinity) are skipped, and a search with nothing allowed says so', () => {
  const r = Opt.search((x) => (x.a < 5 ? Infinity : x.a), [{ name: 'a', lo: 0, hi: 10, step: 1 }]);
  assert.strictEqual(r.best.x.a, 5);
  const none = Opt.search(() => Infinity, [{ name: 'a', lo: 0, hi: 10, step: 1 }]);
  assert.strictEqual(none.best, null);
});

test('front: keeps only the trade-offs nothing beats', () => {
  const rows = [{ t: 1, c: 10 }, { t: 2, c: 5 }, { t: 3, c: 6 }, { t: 4, c: 1 }];
  const f = Opt.front(rows, [{ get: (r) => r.t }, { get: (r) => r.c }]);
  assert.deepStrictEqual(f.map((r) => r.t), [1, 2, 4]);
});

test('split: moves a total between parts to the minimum', () => {
  const r = Opt.split(100, 3, (p) => p.reduce((a, x, i) => a + (x - [10, 30, 60][i]) ** 2, 0));
  assert.ok(Math.abs(r.parts[0] - 10) < 0.01 && Math.abs(r.parts[1] - 30) < 0.01 && Math.abs(r.parts[2] - 60) < 0.01, r.parts.join(','));
});

test('staging: equal stages split the delta-v equally, and a better engine takes the larger share', () => {
  const s = { isp: 345, eps: 0.1, engine: 0 };
  const eq = St.optimize([s, s, s], 4500, 1);
  assert.ok(eq.ok);
  for (const r of eq.best.rows) assert.ok(Math.abs(r.dv - 1500) < 5, 'equal share: ' + r.dv);
  // the known closed form for equal stages: GLOW = payload x ((1 - eps) R / (1 - eps R))^n for the mass ratio R of each stage
  const R = Math.exp(1500 / (St.G0 * 345));
  assert.ok(Math.abs(eq.best.total - Math.pow(((1 - 0.1) * R) / (1 - 0.1 * R) , 3)) / eq.best.total < 0.001);
  const mix = St.optimize([{ isp: 345, eps: 0.1, engine: 0 }, { isp: 250, eps: 0.1, engine: 0 }], 3500, 1);
  assert.ok(mix.ok && mix.best.rows[0].dv > mix.best.rows[1].dv, 'the high-Isp stage does more: ' + mix.best.rows.map((r) => r.dv).join(' '));
  assert.ok(mix.best.total <= mix.equal.total + 1e-9 && mix.saving >= -1e-9);
});

test('staging: the totals follow the rocket equation, an impossible split is refused, more stages help a big delta-v until the engines cost more', () => {
  const b = St.build([{ isp: 300, eps: 0.1, engine: 0.5 }], [2000], 2);
  const row = b.rows[0], R = Math.exp(2000 / (St.G0 * 300));
  assert.ok(Math.abs(row.startMass / row.endMass - R) < 1e-9, 'start over end mass is the mass ratio');
  assert.ok(Math.abs(b.total - (2 + row.mass)) < 1e-9 && Math.abs(row.dry - (0.5 + row.structure)) < 1e-9);
  assert.strictEqual(St.build([{ isp: 300, eps: 0.1, engine: 0 }], [9000], 1), null);
  const bad = St.optimize([{ isp: 300, eps: 0.1, engine: 0 }], 9000, 1);
  assert.ok(!bad.ok && /No split/.test(bad.reason));
  const c = St.count({ isp: 320, eps: 0.1, engine: 0.3 }, 6000, 1, 5);
  assert.ok(c.rows[0].total === null || c.rows[1].total < c.rows[0].total, 'two stages beat one for 6 km/s');
  assert.ok(c.bestN >= 2 && c.bestN <= 5);
  const small = St.count({ isp: 320, eps: 0.1, engine: 2 }, 1500, 1, 5);
  assert.ok(small.bestN <= 2, 'a small delta-v does not want many heavy engines: ' + small.bestN);
});
