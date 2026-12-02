// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const MF = require('../js/missionfile.js');

const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'mini.mission'), 'utf8');

test('a mission file is read: title and briefing from the localisation comments, steps in connector order, score on offer', () => {
  const m = MF.parse(text);
  assert.ok(m);
  assert.strictEqual(m.title, 'Mini Test Mission');
  assert.match(m.briefing, /Reach 5 km/);
  assert.deepStrictEqual(m.nodes.map((n) => n.title), ['Start', 'Build the test rocket', 'Reach 5 km', 'Score for 5 km']);
  assert.strictEqual(m.score, 1000);
  assert.strictEqual(m.roster.length, 1);
  assert.strictEqual(m.vessels.length, 1);
  assert.strictEqual(m.vessels[0].name, 'Test Rocket');
});

test('tests are described in words', () => {
  const m = MF.parse(text);
  const obj = m.nodes.find((n) => n.title === 'Reach 5 km');
  assert.strictEqual(obj.tests[0].text, 'Altitude > 5 km (above sea level)');
  assert.ok(obj.objective);
});

test('a rocket is checked against the vessel rules and the allowed parts', () => {
  const v = MF.parse(text).vessels[0];
  const good = MF.checkCraft(v, { parts: 10, mass: 3, partNames: ['probeCoreSphere', 'solidBooster'] });
  assert.ok(good.every((r) => r.ok), JSON.stringify(good));
  const bad = MF.checkCraft(v, { parts: 20, mass: 5, partNames: ['probeCoreSphere', 'liquidEngine'] });
  assert.ok(bad.some((r) => /Parts/.test(r.rule) && !r.ok));
  assert.ok(bad.some((r) => /Mass/.test(r.rule) && !r.ok));
  assert.ok(bad.some((r) => /allowed parts/.test(r.rule) && !r.ok && /liquidEngine/.test(r.have)));
  assert.ok(MF.checkCraft(v, { parts: 5, mass: 1, partNames: ['solidBooster'] }).some((r) => /Needs part/.test(r.rule) && !r.ok));
});

test('something that is not a mission gives null', () => {
  assert.strictEqual(MF.parse('PART\n{\n name = x\n}\n'), null);
});

// the game's own missions, when the install is at hand (not in the repository)
const dir = process.env.KSP_DIR && path.join(process.env.KSP_DIR, 'GameData', 'SquadExpansion', 'MakingHistory', 'Missions');
test('the stock Making History missions all read (needs KSP_DIR)', { skip: !dir || !fs.existsSync(dir || '') }, () => {
  for (const d of fs.readdirSync(dir)) {
    const f = path.join(dir, d, 'persistent.mission');
    if (!fs.existsSync(f)) continue;
    const m = MF.parse(fs.readFileSync(f, 'utf8'));
    assert.ok(m && m.nodes.length > 0, d);
  }
});

test('walk through: the first connected node whose tests are met becomes active, empty groups pass at once, docked nodes without tests are activated, end options decide the outcome', () => {
  const node = (id, o) => 'NODE\n{\n id = ' + id + '\n title = ' + (o.title || id) + '\n isStartNode = ' + !!o.start + '\n isEndNode = ' + !!o.end + '\n missionEndOptions = ' + (o.out || 'Success') + '\n' +
    (o.groups === undefined ? ' TESTGROUPS\n {\n TESTGROUP\n {\n }\n }\n' : ' TESTGROUPS\n {\n' + o.groups.map((g) => ' TESTGROUP\n {\n' + g.map((t) => ' TESTMODULE\n {\n name = TestVesselAltitude\n comparisonOperator = GreaterThan\n altitude = ' + t + '\n useRadarAltimiter = False\n }\n').join('') + ' }\n').join('') + ' }\n') +
    (o.next ? ' TONODEIDS\n {\n' + o.next.map((x) => ' nodeID = ' + x + '\n').join('') + ' }\n' : '') + (o.docked ? ' DOCKEDNODEIDS\n {\n' + o.docked.map((x) => ' nodeID = ' + x + '\n').join('') + ' }\n' : '') +
    (o.score ? ' ACTIONS\n {\n ACTIONMODULE\n {\n name = ActionMissionScore\n SCOREMODULES\n {\n SCOREMODULE\n {\n bonusScore = ' + o.score + '\n }\n }\n }\n }\n' : '') + '}\n';
  const text = 'MISSION\n{\n id = m\n idName = walk\n NODES\n{\n' + [
    node('S', { start: true, next: ['A'], docked: ['D'] }),
    node('A', { next: ['B', 'F'], groups: [[]] }),
    node('B', { next: ['E'], groups: [['5000']], score: 100, title: 'Reach 5 km' }),
    node('F', { end: true, out: 'Fail', groups: [['-100']], title: 'Crashed' }),
    node('E', { end: true, score: 50 }),
    node('D', { title: 'Hello' }),
  ].join('') + '}\n}\n';
  const m = MF.parse(text);
  assert.ok(m && m.byId.B && m.byId.S.docked[0] === 'D');
  const met = new Set(), st = MF.start(m);
  MF.settle(m, st, met);
  assert.strictEqual(st.active, 'A', 'A has only an empty group: it passes, B needs altitude');
  assert.ok(st.log.some((l) => l.id === 'D'), 'the docked node without tests is activated with the start node');
  const p = MF.pending(m, st, met);
  assert.deepStrictEqual(p.map((x) => x.id), ['B', 'F']);
  met.add(MF.key('B', 0, 0));
  MF.settle(m, st, met);
  assert.strictEqual(st.active, 'E');
  assert.deepStrictEqual([st.done.success, st.score], [true, 150]);
  // the other branch: the first node in connector order that passes wins, and a Fail end node fails the mission
  const st2 = MF.start(m), met2 = new Set([MF.key('F', 0, 0)]);
  MF.settle(m, st2, met2);
  assert.deepStrictEqual([st2.active, st2.done.success], ['F', false]);
});
