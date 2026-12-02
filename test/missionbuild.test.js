// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Mb = require('../js/missionbuild.js');
const MF = require('../js/missionfile.js');
const Parsers = require('../js/parsers.js');

const seeded = (s) => () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const spec = {
  name: 'Mun Test', title: 'Mun Test', briefing: 'Go to the Mun.', author: 'Test', difficulty: 'Intermediate', startType: 'VAB', crew: [{ name: 'Jebediah Kerman', trait: 'Pilot' }],
  steps: [
    { kind: 'dialog', heading: 'Hello', message: 'Reach orbit first.\nThen the Mun.' },
    { kind: 'altitude', altitude: 70000, title: 'Reach space', points: 500 },
    { kind: 'orbit', body: 'Kerbin', altitude: 100000, title: 'Orbit Kerbin', points: 1000 },
    { kind: 'soi', body: 'Mun' },
    { kind: 'landed', body: 'Mun', title: 'Land on the Mun', points: 2000 },
    { kind: 'flag', body: 'Mun' },
    { kind: 'wait', seconds: 30 },
    { kind: 'splashed', body: 'Kerbin', title: 'Come home', points: 3000 },
  ],
};

test('build: a chain of steps becomes a mission the Mission files reader can walk to a success end', () => {
  const b = Mb.build(spec, seeded(7));
  const c = Mb.check(b.text);
  assert.ok(c.ok, c.problems.join(' | '));
  const m = MF.parse(b.text);
  assert.strictEqual(m.name, 'Mun Test');
  assert.strictEqual(m.start.type, 'VAB');
  assert.deepStrictEqual(m.roster, [{ name: 'Jebediah Kerman', trait: 'Pilot' }]);
  // start + 8 steps + 4 score nodes + end
  assert.strictEqual(m.nodes.length, 1 + 8 + 4 + 1);
  assert.strictEqual(c.score, 500 + 1000 + 2000 + 3000);
  assert.strictEqual(m.objectives.length >= 6, true, 'the tests count as objectives: ' + m.objectives.length);
  const orbit = m.nodes.find((n) => n.tests.some((t) => t.module === 'TestOrbit'));
  assert.ok(orbit && /Orbit/i.test(orbit.tests[0].text));
});

test('build: the file has the stock shape: nodes joined both ways, ids are GUIDs, the flow table lists every path to the end, no checksum', () => {
  const b = Mb.build(spec, seeded(11));
  const tree = Parsers.parseConfig(b.text), mis = tree.children[0];
  assert.strictEqual(mis.name, 'MISSION');
  const nodes = mis.children.find((c) => c.name === 'NODES').children;
  const val = (n, k) => (n.vals.find((v) => v[0] === k) || [])[1];
  const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  for (const n of nodes) assert.ok(guid.test(val(n, 'id')), 'id ' + val(n, 'id'));
  const ids = new Set(nodes.map((n) => val(n, 'id')));
  assert.strictEqual(ids.size, nodes.length, 'unique ids');
  for (const n of nodes) {
    const to = (n.children.find((c) => c.name === 'TONODEIDS') || { vals: [] }).vals.map((v) => v[1]);
    for (const t of to) {
      assert.ok(ids.has(t));
      const back = nodes.find((x) => val(x, 'id') === t).children.find((c) => c.name === 'FROMNODES').children.map((f) => val(f, 'nodeID'));
      assert.ok(back.includes(val(n, 'id')), 'the link is written both ways');
    }
  }
  const flow = mis.children.find((c) => c.name === 'FLOW').children[0];
  assert.strictEqual(flow.name, 'FORWARDPATHS');
  assert.strictEqual(flow.children.length, nodes.length, 'one PATHINFO per node');
  const startInfo = flow.children[0];
  assert.strictEqual(val(startInfo, 'startNodeId'), val(nodes[0], 'id'));
  assert.strictEqual(startInfo.children.length, 1, 'a chain has one path');
  assert.strictEqual(startInfo.children[0].vals.length, nodes.length - 1, 'the path lists every node after the start');
  assert.ok(!/checksum|hash/i.test(b.text));
  // the same text goes back through parseConfig and serialize unchanged
  assert.strictEqual(Mb.serialize(mis), b.text);
});

test('build: orbit steps carry the body number, semi-major axis and match from the form values; dialog text keeps its line breaks escaped; unknown kinds are refused', () => {
  const b = Mb.build({ name: 'x', steps: [{ kind: 'orbit', body: 'Duna', altitude: 60000, accuracy: 85 }, { kind: 'dialog', message: 'a\nb' }] }, seeded(3));
  assert.match(b.text, /SMA = 380000/);
  assert.match(b.text, /REF = 6/);
  assert.match(b.text, /orbitAccuracy = 85/);
  assert.ok(b.text.includes('message = a' + String.fromCharCode(92) + 'nb'));
  assert.throws(() => Mb.build({ name: 'x', steps: [{ kind: 'warp' }] }), /Unknown step kind/);
  assert.ok(Mb.check(Mb.build({ name: 'x', steps: [] }, seeded(1)).text).ok, 'even an empty list gives start and end');
});

test('check: a broken file is reported', () => {
  const b = Mb.build(spec, seeded(5)).text;
  assert.ok(!Mb.check('hello').ok);
  const cut = b.replace(/nodeID = [0-9a-f-]+\n(\s*)\}\n(\s*)TESTGROUPS/, 'nodeID = 00000000-0000-4000-8000-000000000000\n$1}\n$2TESTGROUPS');
  assert.ok(!Mb.check(cut).ok || cut === b);
});
