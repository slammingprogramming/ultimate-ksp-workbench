// SPDX-License-Identifier: AGPL-3.0-or-later
/* Builds js/heat-data.js (core heat of drills, converters and generators, and the radiators that cool them) from a copy of KSP 1.12.5 that you own.
 *
 *   node scripts/build-heat-data.js "<KSP folder>"
 *
 * Numbers only, for the parts already listed in js/career-data.js. What the numbers mean (ModuleCoreHeat, ModuleActiveRadiator, BaseConverter) was read from the
 * game's code with tools/ildump: docs/RESEARCH.md, section 11. */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseConfig } = require('../js/parsers.js');
const CD = require('../js/career-data.js');

const ksp = process.argv[2] || process.env.KSP_DIR;
if (!ksp || !fs.existsSync(path.join(ksp, 'GameData', 'Squad'))) { console.error('usage: node scripts/build-heat-data.js "<KSP folder>"'); process.exit(2); }
const known = new Set(CD.parts.map((p) => p.id));
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.cfg$/.test(e.name)) files.push(p); } })(path.join(ksp, 'GameData'));

const kv = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };
const num = (v) => { const x = parseFloat(String(v).replace(/\/\/.*$/, '')); return isFinite(x) ? x : undefined; };
const bool = (v) => (v === undefined ? undefined : /^true$/i.test(String(v).trim()));
const curve = (n) => (n ? n.vals.filter((x) => x[0] === 'key').map((x) => String(x[1]).replace(/\/\/.*$/, '').trim().split(/\s+/).map(Number)).filter((k) => k.length >= 2 && k.every(isFinite)) : null);
const child = (n, name) => n.children.find((c) => c.name === name);

const loc = {};                                                         // the game's English text for #autoLOC_ keys (converter mode names)
for (const f of files) if (/Localization[\\\/]dictionary\.cfg$/.test(f)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/(#autoLOC_\d+)\s*=\s*([^\r\n]+)/g)) loc[m[1]] = m[2].replace(/\/\/.*$/, '').trim();
const name = (n, kind) => { const v = String(n || '').trim(); return loc[v] || (v && !v.startsWith('#') ? v : (kind === 'ModuleAsteroidDrill' ? 'Asteroid drill' : kind === 'ModuleCometDrill' ? 'Comet drill' : kind)); };
const out = { game: CD.game, parts: {} };
const CORE = { CoreTempGoal: 500, CoreShutdownTemp: 1000, HeatRadiantMultiplier: 0.1, CoolingRadiantMultiplier: 0.1, HeatTransferMultiplier: 0.1, CoolantTransferMultiplier: 0.1, CoreEnergyMultiplier: 0.1,
  radiatorCoolingFactor: 1, radiatorHeatingFactor: 0.1, CoreToPartRatio: 0.1, MaxCoolant: 10000, CoreTempGoalAdjustment: 0 };   // the constructor's defaults, read from the game's code

for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  if (!/ModuleCoreHeat|ModuleActiveRadiator/.test(text)) continue;
  let tree; try { tree = parseConfig(text); } catch (e) { continue; }
  (function visit(n) {
    if (n.name === 'PART') {
      const id = kv(n, 'name');
      if (known.has(id)) {
        const e = { mass: num(kv(n, 'mass')), tmm: num(kv(n, 'thermalMassModifier')) || 1, maxTemp: num(kv(n, 'maxTemp')), converters: [] };
        for (const m of n.children.filter((c) => c.name === 'MODULE')) {
          const mn = kv(m, 'name');
          if (mn === 'ModuleCoreHeat') {
            const c = Object.assign({}, CORE);
            for (const k of Object.keys(CORE)) { const v = num(kv(m, k)); if (v !== undefined) c[k] = v; }
            const pe = child(m, 'PassiveEnergy'); if (pe) c.passive = curve(pe);
            e.core = c;
          } else if (mn === 'ModuleActiveRadiator') {
            const ec = (m.children.find((c) => c.name === 'RESOURCE' && kv(c, 'name') === 'ElectricCharge'));
            e.radiator = { max: num(kv(m, 'maxEnergyTransfer')), overcool: num(kv(m, 'overcoolFactor')), ec: ec ? num(kv(ec, 'rate')) : 0, parentOnly: bool(kv(m, 'parentCoolingOnly')) === true };
          } else if (mn === 'ModuleDeployableRadiator') e.deployable = true;
          else if (mn === 'ModuleResourceConverter' || mn === 'ModuleResourceHarvester' || mn === 'ModuleAsteroidDrill' || mn === 'ModuleCometDrill') {
            if (bool(kv(m, 'GeneratesHeat')) === true || child(m, 'TemperatureModifier')) {
              const inp = (m.children.filter((c) => c.name === 'INPUT_RESOURCE').map((c) => ({ res: kv(c, 'ResourceName'), ratio: num(kv(c, 'Ratio')) })));
              const outp = (m.children.filter((c) => c.name === 'OUTPUT_RESOURCE').map((c) => ({ res: kv(c, 'ResourceName'), ratio: num(kv(c, 'Ratio')) })));
              e.converters.push({ kind: mn, name: name(kv(m, 'ConverterName'), mn), res: kv(m, 'ResourceName'), eff: num(kv(m, 'Efficiency')), heat: curve(child(m, 'TemperatureModifier')), thermal: curve(child(m, 'ThermalEfficiency')),
                shutoff: num(kv(m, 'DefaultShutoffTemp')) !== undefined ? num(kv(m, 'DefaultShutoffTemp')) : 0.8, heatFactor: num(kv(m, 'SpecialistHeatFactor')), useHeatBonus: bool(kv(m, 'UseSpecialistHeatBonus')) === true,
                effBase: num(kv(m, 'SpecialistBonusBase')), effFactor: num(kv(m, 'SpecialistEfficiencyFactor')), inputs: inp, outputs: outp });
            }
          }
        }
        if (e.core || e.radiator) out.parts[id] = e;
      }
    }
    (n.children || []).forEach(visit);
  })(tree);
}
const body = JSON.stringify(out);
fs.writeFileSync(path.join(__dirname, '..', 'js', 'heat-data.js'),
  '// SPDX-License-Identifier: AGPL-3.0-or-later\n/* GENERATED by scripts/build-heat-data.js from a KSP ' + CD.game + ' install (numbers only). Do not edit by hand. */\n' +
  '(function (root, factory) {\n  if (typeof module === \'object\' && module.exports) module.exports = factory();\n  else root.KSPHeatData = factory();\n})(typeof self !== \'undefined\' ? self : this, function () {\n  \'use strict\';\n  return ' + body + ';\n});\n');
console.log(Object.keys(out.parts).length + ' parts: ' + Object.keys(out.parts).join(', '));
