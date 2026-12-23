// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const MM = require('../js/modmanager.js');

const PARTS = `
PART
{
	name = dish1
	mass = 0.5
	cost = 1000
	MODULE
	{
		name = ModuleDataTransmitter
		antennaPower = 500000
		antennaType = DIRECT
	}
	MODULE
	{
		name = ModuleAnimateGeneric
		animationName = open
	}
	RESOURCE
	{
		name = ElectricCharge
		amount = 10
	}
}
PART
{
	name = dish2
	mass = 1.5
	category = Utility
	MODULE
	{
		name = ModuleDataTransmitter
		antennaPower = 2000000
	}
}
PART
{
	name = tank9
	mass = 3
}
`;
const out = (files, o) => MM.apply(files, o);
const part = (r, n) => r.nodes.find((x) => x.vals.find((v) => v[0] === 'name' && v[1] === n));
const val = (node, k) => (node.vals.find((v) => v[0] === k) || [])[1];
const mod = (node, name) => node.children.find((c) => val(c, 'name') === name);

test('edit with arithmetic, in a module, and the other parts stay as they were', () => {
  const r = out([PARTS, '@PART[dish1]\n{\n@mass *= 2\n@cost += 250\n@MODULE[ModuleDataTransmitter]\n{\n@antennaPower *= 4\n}\n}']);
  const d = part(r, 'dish1');
  assert.equal(val(d, 'mass'), '1'); assert.equal(val(d, 'cost'), '1250');
  assert.equal(val(mod(d, 'ModuleDataTransmitter'), 'antennaPower'), '2000000');
  assert.equal(val(part(r, 'dish2'), 'mass'), '1.5');
  assert.equal(r.applied, 1);
});

test('name specs: alternatives, wildcards, and a patch that matches nothing is listed', () => {
  const r = out([PARTS, '@PART[dish*]{ @mass = 9 }\n@PART[tank9|nothing]{ @mass = 8 }\n@PART[ghost]{ @mass = 7 }']);
  assert.deepEqual(['dish1', 'dish2', 'tank9'].map((n) => val(part(r, n), 'mass')), ['9', '9', '8']);
  assert.equal(r.skipped.length, 1); assert.match(r.skipped[0].patch, /ghost/); assert.equal(r.skipped[0].reason, 'no node matched');
});

test(':HAS filters by module, by absence, by key value (with < and >)', () => {
  const r = out([PARTS, '@PART[*]:HAS[@MODULE[ModuleDataTransmitter]]{ @cost = 1 }\n@PART[*]:HAS[!MODULE[ModuleAnimateGeneric],@MODULE[ModuleDataTransmitter]]{ @mass = 0.1 }\n@PART[*]:HAS[#mass[>2]]{ %flag = big }\n@PART[*]:HAS[#category[Utility]]{ %tagged = yes }']);
  assert.equal(val(part(r, 'dish1'), 'cost'), '1');
  assert.equal(val(part(r, 'dish2'), 'mass'), '0.1'); assert.equal(val(part(r, 'dish1'), 'mass'), '0.5');
  assert.equal(val(part(r, 'tank9'), 'flag'), 'big'); assert.equal(val(part(r, 'dish2'), 'flag'), undefined);
  assert.equal(val(part(r, 'dish2'), 'tagged'), 'yes'); assert.equal(val(part(r, 'dish1'), 'tagged'), undefined);
});

test('value operators: add, edit-or-create, delete, indexed edit, regex', () => {
  const r = out([PARTS, `@PART[dish1]
{
	extra = 1
	extra = 2
	@extra,1 = 5
	%mass = 7
	%brandNew = 3
	-cost =
	@MODULE[ModuleDataTransmitter] { @antennaType ^= :DIRECT:RELAY: }
	!MODULE[ModuleAnimateGeneric] {}
	!RESOURCE[ElectricCharge] {}
}`]);
  const d = part(r, 'dish1');
  assert.deepEqual(d.vals.filter((v) => v[0] === 'extra').map((v) => v[1]), ['1', '5']);
  assert.equal(val(d, 'mass'), '7'); assert.equal(val(d, 'brandNew'), '3'); assert.equal(val(d, 'cost'), undefined);
  assert.equal(val(mod(d, 'ModuleDataTransmitter'), 'antennaType'), 'RELAY');
  assert.equal(mod(d, 'ModuleAnimateGeneric'), undefined); assert.equal(d.children.filter((c) => c.name === 'RESOURCE').length, 0);
});

test('copy and create: +PART makes a new part from an old one, %PART creates when missing, a plain PART is added', () => {
  const r = out([PARTS, '+PART[dish1]\n{\n@name = dish1big\n@mass *= 3\n}\n%PART[newone]\n{\nmass = 4\n}\n%PART[dish2]\n{\n@mass = 2\n}\nPART\n{\nname = plain\nmass = 1\n}']);
  assert.equal(val(part(r, 'dish1big'), 'mass'), '1.5'); assert.equal(val(part(r, 'dish1'), 'mass'), '0.5');
  assert.equal(val(part(r, 'newone'), 'mass'), '4'); assert.equal(val(part(r, 'dish2'), 'mass'), '2'); assert.ok(part(r, 'plain'));
  const gone = out([PARTS, '!PART[tank9]{}\n-PART[dish2]{}']);
  assert.deepEqual(gone.nodes.map((n) => val(n, 'name')), ['dish1']);
});

test('passes run in the order of the Module Manager documentation, and :NEEDS drops patches for mods that are not there', () => {
  const log = (s) => `@PART[tank9]${s}{ @mass = #$mass$ }`;
  const r = out([PARTS, '@PART[tank9]:FINAL{ @note ,= x }\n@PART[tank9]:AFTER[zeta]{ @mass += 1 }\n@PART[tank9]:FOR[zeta]{ @mass *= 10 }\n@PART[tank9]:BEFORE[zeta]{ @mass = 5 }\n@PART[tank9]:FIRST{ @mass = 100 }\n@PART[tank9]{ @mass = 1 }']);
  // none (1) -> FIRST (100) -> BEFORE (5) -> FOR (50) -> AFTER (51)
  assert.equal(val(part(r, 'tank9'), 'mass'), '51');
  const n = out([PARTS, '@PART[tank9]:NEEDS[Absent]{ @mass = 99 }\n@PART[tank9]:NEEDS[!Absent]{ %hasnt = yes }\n@PART[tank9]:NEEDS[Present]{ %has = yes }'], { installed: ['Present'] });
  assert.equal(val(part(n, 'tank9'), 'mass'), '3'); assert.equal(val(part(n, 'tank9'), 'hasnt'), 'yes'); assert.equal(val(part(n, 'tank9'), 'has'), 'yes');
  // a mod named in some :FOR[...] counts as installed for :NEEDS
  const f = out([PARTS, '@PART[tank9]:FOR[Friend]{ @mass = 4 }\n@PART[tank9]:NEEDS[Friend]:AFTER[Friend]{ @mass *= 2 }']);
  assert.equal(val(part(f, 'tank9'), 'mass'), '8');
});

test('references to other values: #$key$, #$../key$ and a child value', () => {
  const r = out([PARTS, '@PART[dish1]\n{\n%copy = #$mass$\n@MODULE[ModuleDataTransmitter]\n{\n%fromPart = #$../mass$\n}\n%power = #$MODULE[ModuleDataTransmitter]/antennaPower$\n}']);
  const d = part(r, 'dish1');
  assert.equal(val(d, 'copy'), '0.5'); assert.equal(val(mod(d, 'ModuleDataTransmitter'), 'fromPart'), '0.5'); assert.equal(val(d, 'power'), '500000');
});

test('the result feeds the existing antenna reader: a patched file gives the patched power; hasPatches and serialize round trip', () => {
  const P = require('../js/parsers.js');
  const base = 'PART\n{\n\tname = ant1\n\ttitle = Test\n\tmass = 0.1\n\tcost = 100\n\tMODULE\n\t{\n\t\tname = ModuleDataTransmitter\n\t\tantennaType = DIRECT\n\t\tantennaPower = 1000000\n\t\tpacketInterval = 0.3\n\t\tpacketSize = 2\n\t\tpacketResourceCost = 12\n\t}\n}\n';
  const patch = '@PART[ant1]:FOR[x]{ @MODULE[ModuleDataTransmitter]{ @antennaPower *= 4 } }';
  assert.ok(MM.hasPatches(patch) && !MM.hasPatches(base));
  const before = P.parseAntennaCfg(MM.apply([base]).text), after = P.parseAntennaCfg(MM.apply([base, patch]).text);
  assert.equal(before[0].power, 1000000); assert.equal(after[0].power, 4000000);
  const again = MM.parse(MM.serialize(MM.parse(base).children[0]));
  assert.equal(again.children[0].children[0].vals.length, MM.parse(base).children[0].children[0].vals.length);
});

test('braces on one line, comments and several nodes per file do not confuse the reader', () => {
  const r = MM.parse('// header\n@PART[a]:FOR[m] { @mass = 1 // note\n @MODULE[x] { @k = 2 } }\n/* block\ncomment */\nPART { name = b }');
  assert.equal(r.children.length, 2);
  assert.equal(r.children[0].children[0].vals[0][0], '@k');
  assert.equal(r.children[1].vals[0][1], 'b');
});

test('JNSQ-style patch (bare @PART:HAS, wildcard module names, ,* indexes, UPGRADES, :NEEDS on a node, :LAST)', () => {
  const parts = 'PART\n{\n\tname = a\n\tMODULE\n\t{\n\t\tname = ModuleDataTransmitter\n\t\tantennaPower = 100\n\t\tUPGRADES\n\t\t{\n\t\t\tUPGRADE\n\t\t\t{\n\t\t\t\tantennaPower = 300\n\t\t\t}\n\t\t}\n\t}\n\tMODULE\n\t{\n\t\tname = ModuleDataTransmitter\n\t\tantennaPower = 10\n\t}\n}\nPART\n{\n\tname = b\n\tmass = 1\n}\n';
  const patch = `@PART:HAS[@MODULE[ModuleDataTransmitter*]]:LAST[X]
{
	@MODULE[ModuleDataTransmitter],*
	{
		@antennaPower *= 4
		%JNSQ = True
		@UPGRADES
		{
			@UPGRADE,*
			{
				@antennaPower *= 4
			}
		}
	}
	@MODULE[ModuleDataTransmitterFeedeable],*:NEEDS[Absent]
	{
		@antennaPower *= 4
	}
}
@PART:HAS[@MODULE[ModuleRTAntenna*]]:NEEDS[RemoteTech]:LAST[X]
{
	@mass = 99
}`;
  const r = out([parts, patch]);
  const a = part(r, 'a');
  const mods = a.children.filter((c) => c.name === 'MODULE');
  assert.deepEqual(mods.map((m) => val(m, 'antennaPower')), ['400', '40']);          // ,* reaches both modules
  assert.equal(val(mods[0], 'JNSQ'), 'True');
  assert.equal(val(mods[0].children[0].children[0], 'antennaPower'), '1200');
  assert.equal(val(part(r, 'b'), 'mass'), '1');
  assert.ok(r.skipped.some((x) => /RemoteTech/.test(x.reason)));
  // a nested patch without an index edits only the first match
  const one = out([parts, '@PART[a]\n{\n@MODULE[ModuleDataTransmitter]\n{\n@antennaPower = 1\n}\n}']);
  assert.deepEqual(part(one, 'a').children.filter((c) => c.name === 'MODULE').map((m) => val(m, 'antennaPower')), ['1', '10']);
});

test('path selectors: @PART[x]/MODULE[y] nests, value paths reach into children, passes at the end of the path still order the patch', () => {
  const MM = require('../js/modmanager.js');
  const part = 'PART\n{\n name = t1\n mass = 1\n MODULE\n {\n  name = ModuleEngines\n  maxThrust = 100\n  PROPELLANT\n  {\n   name = LiquidFuel\n   ratio = 0.9\n  }\n }\n MODULE\n {\n  name = ModuleOther\n  maxThrust = 7\n }\n}\n';
  const r = MM.apply([part, '@PART[t1]/MODULE[ModuleEngines] { @maxThrust *= 2 }'], {});
  assert.match(r.text, /maxThrust = 200/);
  assert.match(r.text, /maxThrust = 7/, 'the other module is untouched');
  const r2 = MM.apply([part, '@PART[t1] { @MODULE[ModuleEngines]/PROPELLANT[LiquidFuel]/ratio = 0.5 }'], {});
  assert.match(r2.text, /ratio = 0.5/);
  const r3 = MM.apply([part, '@PART[t1] { @MODULE[ModuleEngines]/maxThrust = 55 }'], {});
  assert.match(r3.text, /maxThrust = 55/);
  const r4 = MM.apply([part, '@PART[t1]/MODULE[ModuleEngines]:NEEDS[SomeMod] { @maxThrust = 1 }'], {});
  assert.match(r4.text, /maxThrust = 100/, 'skipped without the mod');
  const r5 = MM.apply([part, '-PART[t1]/MODULE[ModuleOther] {}'], {});
  assert.doesNotMatch(r5.text, /ModuleOther/);
});
