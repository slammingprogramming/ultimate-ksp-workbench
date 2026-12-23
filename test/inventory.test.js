// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Craft = require('../js/craft.js');
const FD = require('../js/flight-data.js');

const craft = (stored) => 'ship = T\nversion = 1.12.5\ntype = VAB\nPART\n{\n\tpart = mk1pod.v2_100\n\tpos = 0,0,0\n\trot = 0,0,0,1\n\tistg = 0\n\tMODULE\n\t{\n\t\tname = ModuleInventoryPart\n\t\tSTOREDPARTS\n\t\t{\n' + stored + '\t\t}\n\t}\n}\n';
const item = (name, q, res) => '\t\t\tSTOREDPART\n\t\t\t{\n\t\t\t\tslotIndex = 0\n\t\t\t\tpartName = ' + name + '\n\t\t\t\tquantity = ' + q + '\n\t\t\t\tPART\n\t\t\t\t{\n\t\t\t\t\tname = ' + name + '\n' + (res || '') + '\t\t\t\t}\n\t\t\t}\n';

test('cargo item data comes from the part files', () => {
  assert.deepEqual(FD.parts.evaJetpack.cargo, { mass: 0.02, cost: 25, vol: 17 });
  assert.equal(FD.parts.CargoStorageUnit.inv.slots, 24);
});

test('items stored in an inventory add their mass and cost to the part; stacks multiply; contents of a stored tank count', () => {
  const empty = Craft.summarize(Craft.parseCraft(craft('')));
  const c = Craft.parseCraft(craft(item('evaJetpack', 1) + item('evaRepairKit', 3)));
  const s = Craft.summarize(c);
  assert.ok(Math.abs(s.mass - empty.mass - (0.02 + 3 * 0.005)) < 1e-9);
  assert.ok(Math.abs(s.cost - empty.cost - (25 + 3 * 75)) < 1e-9);
  assert.deepEqual(c.parts[0].stored.items.map((i) => i.name + ':' + i.quantity), ['evaJetpack:1', 'evaRepairKit:3']);
  const tank = Craft.summarize(Craft.parseCraft(craft(item('evaJetpack', 1, '\t\t\t\t\tRESOURCE\n\t\t\t\t\t{\n\t\t\t\t\t\tname = EVA Propellant\n\t\t\t\t\t\tamount = 10\n\t\t\t\t\t}\n'))));
  assert.ok(tank.mass > empty.mass + 0.02);
});

test('inventory use: slots and litres are counted per part, and the builder checks them against what the part holds', () => {
  const Check = require('../js/builder-check.js');
  const B = require('../js/builder.js');
  const c = Craft.parseCraft(craft(item('evaJetpack', 1) + item('evaRepairKit', 3)));
  assert.equal(c.parts[0].stored.slots, 2);
  assert.equal(c.parts[0].stored.vol, 17 + 3 * FD.parts.evaRepairKit.cargo.vol);
  // the Mk1 pod holds 1 slot and 50 L: two items overflow the slots
  const doc = B.fromCraft(craft(item('evaJetpack', 1) + item('evaRepairKit', 3)));
  const issue = Check.check(doc, Check.analyze(doc)).find((x) => x.id === 'inventory');
  assert.ok(issue, 'the overflow is reported');
  assert.match(issue.text, /2 of 1 slots/);
  const ok = B.fromCraft(craft(item('evaJetpack', 1)));
  assert.ok(!Check.check(ok, Check.analyze(ok)).some((x) => x.id === 'inventory'));
});
