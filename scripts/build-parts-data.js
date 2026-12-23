// SPDX-License-Identifier: AGPL-3.0-or-later
/* Builds js/parts-data.js (the part catalogue the craft builder needs: attach nodes, attach rules, size, price, mass, crew, tech node, the module
 * list in the order the game saves it, tank contents) from a copy of KSP 1.12.5 that you own.
 *
 *   node scripts/build-parts-data.js "<KSP folder>"
 *
 * Numbers and names only: no models, textures or text beyond the part's English title. The attach node numbers are what the game's loader
 * reads (the part files' node_stack_* / node_attach lines); the page draws parts as plain shapes from their drag cube sizes. */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseConfig } = require('../js/parsers.js');

const ksp = process.argv[2] || process.env.KSP_DIR;
if (!ksp || !fs.existsSync(path.join(ksp, 'GameData', 'Squad'))) { console.error('usage: node scripts/build-parts-data.js "<KSP folder>"'); process.exit(2); }

const kv = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };
const kvEntry = (n, k) => n.vals.find((x) => x[0] === k);
const num = (v, d) => { const f = parseFloat(v); return isFinite(f) ? f : d; };
const r6 = (x) => Math.round(x * 1e6) / 1e6 + 0;
const list = (s) => String(s).split(',').map((x) => x.trim());

const files = [];
(function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (/\.cfg$/.test(e.name)) files.push(p);
  }
})(path.join(ksp, 'GameData', 'Squad', 'Parts'));
// parts the game retired but still loads when an old craft uses them: kept in the catalogue (flagged `dep`, not offered in the palette)
const depDir = path.join(ksp, 'GameData', 'Squad', 'zDeprecated', 'Parts'), depFiles = new Set();
walk2(depDir);
for (const f of files) if (f.startsWith(depDir)) depFiles.add(f);
for (const exp of ['MakingHistory', 'Serenity']) walk2(path.join(ksp, 'GameData', 'SquadExpansion', exp, 'Parts'));
function walk2(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk2(p); else if (/\.cfg$/.test(e.name)) files.push(p);
  }
}

const parts = {};
for (const f of files) {
  let tree;
  try { tree = parseConfig(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
  for (const n of tree.children) {
    if (n.name !== 'PART') continue;
    const cfgName = kv(n, 'name');
    if (!cfgName || parts[cfgName]) continue;
    const titleE = kvEntry(n, 'title');
    let title = titleE ? titleE[1] : cfgName;
    if (/^#autoLOC/.test(title) && titleE[2]) { const m = /=\s*(.*)$/.exec(titleE[2]); if (m) title = m[1].trim(); }
    const rec = { dep: depFiles.has(f) ? 1 : undefined, id: cfgName.replace(/_/g, '.'), t: title, c: kv(n, 'category') || 'none', m: num(kv(n, 'mass'), 0), $: num(kv(n, 'cost'), 0) };
    const entry = num(kv(n, 'entryCost'), 0); if (entry) rec.e = entry;
    const tech = kv(n, 'TechRequired'); if (tech) rec.tech = tech;
    const crew = num(kv(n, 'CrewCapacity'), 0); if (crew) rec.crew = crew;
    // node positions in a craft are the cfg's numbers times `scale` times `rescaleFactor`, whose default (when the cfg says nothing) is 1.25
    const rf = num(kv(n, 'rescaleFactor'), 1.25), sc = num(kv(n, 'scale'), 1), fac = rf * sc;
    if (fac !== 1) rec.f = r6(fac);
    const ar = kv(n, 'attachRules'); if (ar) rec.ar = list(ar).map((x) => parseInt(x, 10));
    const bp = kv(n, 'bulkheadProfiles'); if (bp) rec.bp = list(bp);
    const sub = kv(n, 'subcategory'); if (sub !== undefined && sub !== '0') rec.sub = sub;
    // stack nodes: id, x y z, dir x y z, size, [type]
    const nodes = [];
    for (const [k, v] of n.vals) {
      const m = /^node_stack_(.+)$/.exec(k);
      if (!m) continue;
      const a = list(v);
      const raw = a.slice(0, 6).map((x) => num(x, 0)), row = [m[1]].concat([raw[0] * fac, raw[1] * fac, raw[2] * fac, raw[3], raw[4], raw[5]].map(r6), [num(a[6], 1)]);
      if (a.length > 7) row.push(num(a[7], 0));
      nodes.push(row);
    }
    if (nodes.length) rec.n = nodes;
    const at = kv(n, 'node_attach');
    if (at) { const a = list(at).map((x) => num(x, 0)); rec.a = [a[0] * fac, a[1] * fac, a[2] * fac, a[3], a[4], a[5]].map(r6).concat([a[6] === undefined ? 1 : a[6]]); }
    const mods = n.children.filter((c) => c.name === 'MODULE').map((c) => kv(c, 'name')).filter(Boolean);
    if (mods.length) rec.mod = mods;
    // the variant the part starts in (ModulePartVariants)
    const pv = n.children.find((c) => c.name === 'MODULE' && kv(c, 'name') === 'ModulePartVariants');
    if (pv) { const base = kv(pv, 'baseVariant'); if (base) rec.variant = base; }
    const res = {};
    for (const r of n.children.filter((c) => c.name === 'RESOURCE')) res[kv(r, 'name')] = [num(kv(r, 'amount'), 0), num(kv(r, 'maxAmount'), 0)];
    if (Object.keys(res).length) rec.res = res;
    parts[cfgName] = rec;
  }
}

const out = '// SPDX-License-Identifier: AGPL-3.0-or-later\n/* GENERATED by scripts/build-parts-data.js from a KSP 1.12.5 install (numbers and names only). Do not edit by hand. */\n' +
  "(function (root, factory) {\n  if (typeof module === 'object' && module.exports) module.exports = factory();\n  else root.KSPPartsData = factory();\n})(typeof self !== 'undefined' ? self : this, function () {\n  'use strict';\n  return " +
  JSON.stringify({ game: '1.12.5', parts: parts }) + ';\n});\n';
fs.writeFileSync(path.join(__dirname, '..', 'js', 'parts-data.js'), out);
console.log('parts: ' + Object.keys(parts).length + ', ' + (out.length / 1024).toFixed(0) + ' KB');
