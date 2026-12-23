// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const B = require('../js/builder.js');
const Craft = require('../js/craft.js');

const close = (a, b, e) => Math.abs(a - b) <= (e || 1e-6);
const vclose = (a, b, e) => a.every((x, i) => close(x, b[i], e));

function rocket() {
  const doc = B.newDoc({ name: 'Test rocket' });
  const pod = B.addRoot(doc, 'mk1pod_v2');
  const dec = B.addStack(doc, pod, 'Decoupler_1');
  const tank = B.addStack(doc, dec, 'fuelTank');
  const eng = B.addStack(doc, tank, 'liquidEngine');
  return { doc, pod, dec, tank, eng };
}

test('catalogue: nodes carry the game scale (liquidEngine2 top = 7.21461 x 0.1 x 1.25)', () => {
  const d = B.def('liquidEngine2');
  assert.ok(close(B.nodeOf(d, 'top')[2], 7.21461 * 0.125, 1e-5));
  assert.equal(B.def('mk1pod.v2'), B.def('mk1pod_v2'));
  assert.equal(B.def('fuelTank').n.length, 2);
});

test('stack placement: node meets node, facing each other, and the parts line up on the axis', () => {
  const { doc, pod, dec, tank, eng } = rocket();
  for (const [c, p] of [[dec, pod], [tank, dec], [eng, tank]]) {
    const C = doc.parts[c], P = doc.parts[p];
    const pn = B.nodeOf(B.def(P.key), C.att.pnode), cn = B.nodeOf(B.def(C.key), C.att.node);
    const pw = B.worldNode(P, B.def(P.key), pn), cw = B.worldNode(C, B.def(C.key), cn);
    assert.ok(vclose(pw.pos, cw.pos, 1e-9), 'nodes at one point');
    assert.ok(close(B.dot(pw.dir, cw.dir), -1, 1e-9), 'facing each other');
  }
  assert.ok(doc.parts[eng].pos[1] < doc.parts[tank].pos[1] && doc.parts[tank].pos[1] < doc.parts[dec].pos[1] && doc.parts[dec].pos[1] < doc.parts[pod].pos[1]);
  assert.ok(doc.parts.every((p) => Math.abs(p.pos[0]) < 1e-9 && Math.abs(p.pos[2]) < 1e-9));
});

test('a node can be used once; free nodes shrink as parts are added', () => {
  const { doc, tank } = rocket();
  assert.deepEqual(B.freeNodes(doc, tank).map((n) => n[0]), []);
  assert.throws(() => B.addStack(doc, tank, 'fuelTank'), /no free stack node/);
});

test('surface attach: radial copies sit on the parent skin, facing in, evenly spaced; a node-less part cannot go on a stack', () => {
  const { doc, tank } = rocket();
  const ids = B.addSurface(doc, tank, 'radialDecoupler', { count: 4, angle: 0, height: 0 });
  assert.equal(ids.length, 4);
  const T = doc.parts[tank], r = Math.max(B.boxOf('fuelTank').s[0], B.boxOf('fuelTank').s[2]) / 2;
  ids.forEach((i, k) => {
    const C = doc.parts[i], d = B.def(C.key);
    const world = B.add(C.pos, B.qrot(C.rot, [d.a[0], d.a[1], d.a[2]]));
    const lp = B.qrot(B.qconj(T.rot), B.sub(world, T.pos));
    assert.ok(close(Math.hypot(lp[0], lp[2]), r, 1e-4));
    assert.ok(close(lp[0] / r, Math.cos(k * Math.PI / 2), 1e-4) && close(lp[2] / r, Math.sin(k * Math.PI / 2), 1e-4));
    const nodeDir = B.qrot(C.rot, [d.a[3], d.a[4], d.a[5]]);
    assert.ok(B.dot(nodeDir, [-Math.cos(k * Math.PI / 2), 0, -Math.sin(k * Math.PI / 2)]) > 0.999);
    assert.equal(C.sym.length, 3);
  });
  assert.throws(() => B.addStack(doc, 0, 'radialDecoupler'), /no stack node/);
});

test('end-face mounting: a part placed on top of another sits on the face, facing down into it', () => {
  const { doc, pod } = rocket();
  const [i] = B.addSurface(doc, pod, 'GooExperiment', { face: 'top' });
  const C = doc.parts[i], d = B.def(C.key);
  const dir = B.qrot(C.rot, [d.a[3], d.a[4], d.a[5]]);
  assert.ok(B.dot(dir, [0, -1, 0]) > 0.999);
});

test('remove takes the whole subtree and fixes the indices; removing the root clears the craft', () => {
  const { doc, dec, tank } = rocket();
  const n = B.remove(doc, tank);
  assert.equal(n, 2); assert.equal(doc.parts.length, 2);
  assert.ok(doc.parts.every((p) => p.parent < doc.parts.length));
  B.remove(doc, 0);
  assert.equal(doc.parts.length, 0);
});

test('serialize writes what the game writes: header, PART nodes with link/attN, modules in catalogue order, tank contents', () => {
  const { doc } = rocket();
  const text = B.serialize(doc);
  assert.match(text, /^ship = Test rocket\nversion = 1\.12\.5\n/);
  assert.match(text, /\ntype = VAB\n/);
  assert.equal((text.match(/^PART$/gm) || []).length, 4);
  assert.match(text, /\tattN = bottom,Decoupler\.1_\d+_0\|-0\.405038\|0_0\|-1\|0_0\|-0\.405038\|0_0\|-1\|0\n/);
  assert.match(text, /\tpart = mk1pod\.v2_\d+\n/);
  const back = B.fromCraft(text);
  assert.equal(back.parts.length, 4);
  back.parts.forEach((p, i) => {
    const o = doc.parts[i];
    assert.equal(p.name, o.name); assert.equal(p.parent, o.parent);
    assert.ok(vclose(p.pos, o.pos, 1e-6) && vclose(p.rot, o.rot, 1e-6));
    assert.deepEqual(p.att, o.att);
    assert.equal(p.modules.filter((m) => m.name === 'MODULE').length, o.modules.length);
  });
  // the existing craft reader (delta-v, price, aero) accepts it
  const c = Craft.parseCraft(text), s = Craft.summarize(c);
  assert.equal(c.parts.length, 4); assert.ok(c.parts.every((p) => p.db));
  assert.ok(s.mass > 1 && s.cost > 1000);
  assert.ok(c.parts[0].links.length === 1);
});

test('the game\'s own 1.10+ crafts read and write back with the same structure', { skip: !process.env.KSP_DIR && !fs.existsSync('C:/Program Files (x86)/Steam/steamapps/common/Kerbal Space Program/Ships') }, () => {
  const ksp = process.env.KSP_DIR || 'C:/Program Files (x86)/Steam/steamapps/common/Kerbal Space Program';
  const list = [];
  (function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) w(p); else if (e.name.endsWith('.craft')) list.push(p); } })(ksp + '/saves');
  let n = 0;
  for (const f of list) {
    const doc = B.fromCraft(fs.readFileSync(f, 'utf8'));
    if (!/^1\.1/.test(doc.version) || doc.parts.some((p) => p.unknown)) continue;
    const back = B.fromCraft(B.serialize(doc));
    assert.equal(back.parts.length, doc.parts.length, f);
    back.parts.forEach((p, i) => {
      const o = doc.parts[i];
      assert.equal(p.name, o.name, f); assert.equal(p.parent, o.parent, f);
      assert.ok(vclose(p.pos, o.pos, 1e-5) && vclose(p.rot, o.rot, 1e-5), f);
      assert.equal(p.att && p.att.kind, o.att && o.att.kind, f);
      assert.equal(p.modules.length, o.modules.length, f);
      assert.deepEqual(Object.keys(p.res), Object.keys(o.res), f);
    });
    n++;
  }
  assert.ok(n > 5);
});

test('mirror: a wing and what hangs on it are reflected across the centre plane, nodes included', () => {
  const doc = B.newDoc({ type: 'SPH' });
  const root = B.addRoot(doc, 'mk2Cockpit_Standard');
  const fus = B.addStack(doc, root, 'mk2Fuselage');
  const [w] = B.addSurface(doc, fus, 'wingConnector2', { angle: 0, height: 0 });
  const wl = B.addSurface(doc, w, 'wingConnector3', { angle: 0, height: 0, face: 'top' });
  const m = B.addMirror(doc, w);
  const A = doc.parts[w], Bm = doc.parts[m];
  assert.ok(close(A.pos[0], -Bm.pos[0], 1e-9) && close(A.pos[1], Bm.pos[1], 1e-9) && close(A.pos[2], Bm.pos[2], 1e-9));
  assert.deepEqual(Bm.mir, [-1, 1, 1]); assert.equal(Bm.symMethod, 'Mirror'); assert.deepEqual(A.sym, [Bm.uid]);
  // the mirror's node sits where the reflected node of the original sits
  const d = B.def(A.key);
  const na = B.worldNode(A, d, [null, d.a[0], d.a[1], d.a[2], d.a[3], d.a[4], d.a[5]]), nb = B.worldNode(Bm, d, [null, d.a[0], d.a[1], d.a[2], d.a[3], d.a[4], d.a[5]]);
  assert.ok(close(na.pos[0], -nb.pos[0], 1e-9) && close(na.pos[1], nb.pos[1], 1e-9) && close(na.pos[2], nb.pos[2], 1e-9));
  assert.ok(close(na.dir[0], -nb.dir[0], 1e-9) && close(na.dir[1], nb.dir[1], 1e-9));
  // and what hung on the original has its copy hanging on the copy
  const kids = B.childrenOf(doc, m);
  assert.equal(kids.length, 1);
  void wl;
});
