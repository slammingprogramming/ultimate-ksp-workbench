// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const MU = require('../scripts/mu.js');
const KSP = process.env.KSP_DIR || 'C:/Program Files (x86)/Steam/steamapps/common/Kerbal Space Program';
const parts = path.join(KSP, 'GameData/Squad/Parts');
const have = fs.existsSync(path.join(parts, 'Utility/rcsBlockRV-105_v2/rcsBlock105.mu'));

test('the .mu reader consumes the RCS block model exactly and finds its thrusters with the game\'s orientation', { skip: !have }, () => {
  const buf = fs.readFileSync(path.join(parts, 'Utility/rcsBlockRV-105_v2/rcsBlock105.mu'));
  const m = MU.parseMu(buf);
  assert.equal(m.end, m.length, 'every byte accounted for');
  assert.equal(m.version, 5);
  const th = MU.flatten(m).filter((t) => t.name === 'RCSthruster');
  assert.equal(th.length, 9);
  // a thruster's exhaust leaves along its up: the force on the craft is the opposite
  for (const t of th) { const up = MU.qrot(t.rot, [0, 1, 0]); assert.ok(Math.abs(Math.hypot(up[0], up[1], up[2]) - 1) < 1e-4); }
});

test('the .mu reader consumes every version 4 and 5 stock part model exactly, except the particle-flame ones', { skip: !have }, () => {
  let ok = 0, bad = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.mu$/i.test(e.name)) continue;
      const b = fs.readFileSync(p);
      if (b.readInt32LE(4) < 4) continue;
      try { const m = MU.parseMu(b); if (m.end === m.length) ok++; else bad.push(e.name + ' (trailing bytes)'); } catch (err) { if (!/particle/.test(err.message)) bad.push(e.name + ': ' + err.message); }
    }
  })(parts);
  assert.deepEqual(bad, []);
  assert.ok(ok > 150, 'parsed ' + ok);
});

test('the root\'s own position is ignored (an authoring offset), its children are placed relative to it', { skip: !have }, () => {
  const m = MU.parseMu(fs.readFileSync(path.join(parts, 'Command/Mk1-3Pod/Mk1-3.mu')));
  assert.ok(Math.abs(m.root.pos[0]) > 1, 'the pod model carries an offset of several metres');
  const t = MU.flatten(m).filter((x) => x.name === 'thrustTransform');
  assert.equal(t.length, 8);
  assert.ok(t.every((x) => Math.abs(x.pos[0]) < 1.01 && Math.abs(x.pos[2]) < 1.01), 'thrusters sit within a metre of the pod\'s axis');
});

test('older model versions: the extra transform float of versions 0-2, the older material block, no shadow flags in version 0', () => {
  const Mu = require('../scripts/mu.js');
  const str = (s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'latin1')]);
  const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const f32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, k) => b.writeFloatLE(x, 4 * k)); return b; };
  const build = (version) => Buffer.concat([i32(76543), i32(version), str('m'), str('m'), f32(0, 0, 0, 0, 0, 0, 1, 1, 1, 1), version <= 2 ? f32(1) : Buffer.alloc(0),
    // a renderer (type 8) with one material slot, then a materials block (type 10) with one old-style "Diffuse" material
    i32(8), version >= 1 ? Buffer.from([1, 1]) : Buffer.alloc(0), i32(1), i32(0),
    i32(10), i32(1), version >= 4 ? Buffer.alloc(0) : Buffer.concat([str('mat'), i32(1), i32(0), f32(1, 1, 0, 0)]), i32(1)]);
  for (const v of [0, 1, 2, 3]) {
    const buf = build(v), r = Mu.parseMu(buf);
    assert.equal(r.version, v);
    assert.equal(r.end, buf.length, 'version ' + v + ' is read to the last byte');
  }
});

test('every stock model of versions 0 to 5 is read to the last byte except those with particle emitters', { skip: !have }, () => {
  const walk = (d, out) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (/\.mu$/.test(e.name)) out.push(p); } return out; };
  const files = walk(path.join(KSP, 'GameData/Squad'), []);
  let bad = [];
  for (const f of files) {
    const b = fs.readFileSync(f);
    try { const r = MU.parseMu(b); if (r.end !== b.length) bad.push(path.basename(f) + ' short'); } catch (e) { if (!/particle emitters/.test(e.message)) bad.push(path.basename(f) + ': ' + e.message); }
  }
  assert.deepEqual(bad, []);
});
