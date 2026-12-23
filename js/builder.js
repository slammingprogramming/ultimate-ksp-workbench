// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPBuilder: build, edit, check and export KSP 1.12 craft files (the VAB / SPH). Pure logic, no DOM access.
 *
 * A document is a list of parts, each with its pose in the craft (position, rotation), the part it hangs from and how (a stack node pair, or the surface), the staging fields,
 * the saved MODULE and RESOURCE nodes. `serialize` writes the text the game's own ShipConstruct.SaveShip writes (header, then PART nodes in the order link, sym, srfN, attN,
 * EVENTS, ACTIONS, PARTDATA, MODULE, RESOURCE); `fromCraft` reads one back, keeping every node it does not understand so an imported craft goes back out unchanged.
 * The part catalogue (attach nodes, rules, modules, tank contents) is js/parts-data.js, numbers read from the game's part files by scripts/build-parts-data.js.
 *
 * Conventions: Unity left-handed axes as the files store them, quaternions (x, y, z, w). A stack node is [id, x, y, z, dx, dy, dz, size]: a point on the part and the direction it
 * faces (out of the part). Two stack nodes join when they sit at one point facing each other. A surface node (`a`) is a point on the part that touches the parent's surface, facing
 * towards the parent. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parts-data.js'), require('./parsers.js'));
  else root.KSPBuilder = factory(root.KSPPartsData, root.KSPParsers);
})(typeof self !== 'undefined' ? self : this, function (PD, Parsers) {
  'use strict';

  // ---- small vector and quaternion helpers --------------------------------------------------------------------------------------------------------------------------
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.sqrt(dot(a, a));
  const unit = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
  const qmul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
  const qnorm = (q) => { const l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
  const qrot = (q, v) => {                                         // q v q^-1
    const u = [q[0], q[1], q[2]], t = mul(cross(u, v), 2);
    return add(add(v, mul(t, q[3])), cross(u, t));
  };
  const qaxis = (axis, deg) => { const h = (deg * Math.PI) / 360, s = Math.sin(h), a = unit(axis); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(h)]; };
  const QI = [0, 0, 0, 1];
  /** The shortest rotation taking direction a to direction b. */
  function qfromto(a, b) {
    a = unit(a); b = unit(b);
    const d = dot(a, b);
    if (d > 1 - 1e-12) return QI.slice();
    if (d < -1 + 1e-12) { let ax = cross(a, [1, 0, 0]); if (len(ax) < 1e-6) ax = cross(a, [0, 0, 1]); return qaxis(ax, 180); }
    const c = cross(a, b);
    return qnorm([c[0], c[1], c[2], 1 + d]);
  }
  /** Rotation matrix (columns are the images of x, y, z) to a quaternion. */
  function qfrommat(c0, c1, c2) {
    const m00 = c0[0], m10 = c0[1], m20 = c0[2], m01 = c1[0], m11 = c1[1], m21 = c1[2], m02 = c2[0], m12 = c2[1], m22 = c2[2];
    const tr = m00 + m11 + m22;
    let q;
    if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]; }
    else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
    else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
    else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
    return qnorm(q);
  }
  /** The rotation that takes the pair of directions (a1, a2) to (b1, b2): a1 goes exactly to b1, a2 as near b2 as that allows. */
  function qpair(a1, a2, b1, b2) {
    a1 = unit(a1); b1 = unit(b1);
    let a2p = sub(a2, mul(a1, dot(a2, a1))), b2p = sub(b2, mul(b1, dot(b2, b1)));
    if (len(a2p) < 1e-6 || len(b2p) < 1e-6) return qfromto(a1, b1);
    a2p = unit(a2p); b2p = unit(b2p);
    const a3 = cross(a1, a2p), b3 = cross(b1, b2p);
    // M_b * M_a^T with the bases as columns
    const ma = [a1, a2p, a3], mb = [b1, b2p, b3];
    const col = (i) => { let r = [0, 0, 0]; for (let k = 0; k < 3; k++) r = add(r, mul(mb[k], ma[k][i])); return r; };   // R e_i = sum_k mb_k * ma_k[i]
    return qfrommat(col(0), col(1), col(2));
  }
  const r6 = (x) => { const v = Math.round(x * 1e7) / 1e7; return Object.is(v, -0) ? 0 : v; };
  const fmt = (v) => v.map((x) => { const s = String(r6(x)); return s; }).join(',');
  const fmtBar = (v) => v.map((x) => String(r6(x))).join('|');

  // ---- the catalogue -----------------------------------------------------------------------------------------------------------------------------------------------------
  const parts = PD.parts;
  const byId = {};
  for (const k of Object.keys(parts)) byId[parts[k].id] = k;
  /** The catalogue record for a cfg name (mk1pod_v2) or a craft name (mk1pod.v2); null when unknown. */
  function def(key) { return parts[key] || parts[byId[key]] || null; }
  // parts the game retired and upgrades when it loads a craft (the same table js/craft.js uses)
  const RENAMED = { microEngine: 'microEngine_v2', engineLargeSkipper: 'engineLargeSkipper_v2', RCSBlock: 'RCSBlock_v2', 'liquidEngine1-2': 'liquidEngineMainsail_v2', toroidalFuelTank: 'externalTankToroid' };
  const keyOf = (name) => (parts[name] ? name : byId[name] || (RENAMED[name] && parts[RENAMED[name]] ? RENAMED[name] : null));
  const nodeOf = (d, id) => (d.n || []).find((n) => n[0] === id) || null;

  // ---- documents ----------------------------------------------------------------------------------------------------------------------------------------------------------
  let rng = 12345;
  const rand32 = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng; };

  /** A new empty document. type: 'VAB' (rockets, stack axis up) or 'SPH' (planes, stack axis forward). */
  function newDoc(opts) {
    opts = opts || {};
    return { name: opts.name || 'New craft', description: opts.description || '', type: opts.type === 'SPH' ? 'SPH' : 'VAB', version: '1.12.5', parts: [], nextUid: 4294900000, flag: 'Squad/Flags/default', vesselType: opts.type === 'SPH' ? 'Plane' : 'Ship', extra: [], warnings: [] };
  }
  const clonePose = (p) => ({ pos: p.pos.slice(), rot: p.rot.slice() });

  /** A fresh saved-part record from the catalogue (modules in the game's order, tank contents full). */
  function newPart(doc, key, pose, att) {
    const d = def(key);
    if (!d) throw new Error('Unknown part ' + key);
    const k = keyOf(key);
    const uid = doc.nextUid; doc.nextUid -= 6 + (rand32() % 40);
    const p = {
      key: k, name: d.id, uid: uid, pid: rand32() % 4000000000 + 100000, pos: pose.pos.slice(), rot: pose.rot.slice(), parent: -1, att: att || null,
      mir: [1, 1, 1], symMethod: 'Radial', sym: [], istg: -1, dstg: 0, sidx: -1, sqor: -1, sepI: -1, resPri: 0, attm: att && att.kind === 'srf' ? 1 : 0,
      res: {}, modules: (d.mod || []).filter((m) => m !== 'ModuleCargoPart' || true).map((m) => moduleNode(m, d)), extra: [], tweaks: {},
    };
    for (const r of Object.keys(d.res || {})) p.res[r] = [d.res[r][0], d.res[r][1]];
    if (d.crew && d.mod && d.mod.indexOf('ModuleTripLogger') < 0 && d.mod.indexOf('ModuleCommand') >= 0) p.modules.push(moduleNode('ModuleTripLogger', d));
    return p;
  }
  function moduleNode(name, d) {
    const vals = [['name', name], ['isEnabled', 'True']];
    if (name === 'ModulePartVariants' && d.variant) vals.push(['selectedVariant', d.variant]);
    return { name: 'MODULE', vals: vals, children: [{ name: 'EVENTS', vals: [], children: [] }, { name: 'ACTIONS', vals: [], children: [] }, { name: 'UPGRADESAPPLIED', vals: [], children: [] }] };
  }

  /** Put the first part in. Its stack axis (the part's +Y) points up in a rocket and along +Z (forward) in a plane unless opts.rot says otherwise. */
  function addRoot(doc, key, opts) {
    opts = opts || {};
    if (doc.parts.length) throw new Error('The craft already has a root part');
    const rot = opts.rot || (doc.type === 'SPH' ? qaxis([1, 0, 0], 90) : QI.slice());
    const p = newPart(doc, key, { pos: opts.pos || [0, doc.type === 'SPH' ? 2 : 15, 0], rot: rot }, null);
    doc.parts.push(p);
    return 0;
  }

  // a mirrored part (mir = -1,1,1) has its local x flipped before the rotation is applied
  const mv = (P, v) => (P.mir ? [v[0] * P.mir[0], v[1] * P.mir[1], v[2] * P.mir[2]] : v);
  const worldNode = (P, d, n) => ({ pos: add(P.pos, qrot(P.rot, mv(P, [n[1], n[2], n[3]]))), dir: unit(qrot(P.rot, mv(P, [n[4], n[5], n[6]]))) });

  /** The pose a part must have to hang from a parent's stack node by one of its own: its node meets the parent's node, facing it. `roll` turns it about the joint (degrees). */
  function stackPose(P, pnode, d, cnode, roll) {
    const pw = worldNode(P, def(P.key), pnode);
    const want = mul(pw.dir, -1);
    let q = qfromto([cnode[4], cnode[5], cnode[6]], want);
    if (roll) q = qmul(qaxis(want, roll), q);
    const pos = sub(pw.pos, qrot(q, [cnode[1], cnode[2], cnode[3]]));
    return { pos: pos, rot: qnorm(q) };
  }

  /** The nodes of a part that are free (nothing attached). */
  function freeNodes(doc, idx) {
    const P = doc.parts[idx], d = def(P.key), used = new Set();
    if (P.att && P.att.kind === 'stack') used.add(P.att.node);
    for (const c of doc.parts) if (c.parent === idx && c.att && c.att.kind === 'stack') used.add(c.att.pnode);
    return (d.n || []).filter((n) => !used.has(n[0]));
  }

  /** Attach a new part by its stack node to a free node of an existing part. Returns the new part's index. opts: roll (degrees), node (parent's node id), cnode (the new part's). */
  function addStack(doc, parentIdx, key, opts) {
    opts = opts || {};
    const P = doc.parts[parentIdx];
    if (!P) throw new Error('No such parent part');
    const pd = def(P.key), d = def(key);
    if (!d) throw new Error('Unknown part ' + key);
    const free = freeNodes(doc, parentIdx);
    const pn = opts.node ? free.find((n) => n[0] === opts.node) : free.find((n) => n[0] === 'bottom') || free[0];
    if (!pn) throw new Error(pd.t + ' has no free stack node');
    const cands = d.n || [];
    if (!cands.length) throw new Error(d.t + ' has no stack node: attach it to the surface');
    const cn = opts.cnode ? cands.find((n) => n[0] === opts.cnode) : (cands.find((n) => n[0] === 'top' && pn[5] < 0) || cands.find((n) => n[0] === 'bottom' && pn[5] > 0) || cands.find((n) => n[5] * pn[5] + n[4] * pn[4] + n[6] * pn[6] < -0.5) || cands[0]);
    if (!cn) throw new Error('No matching node on ' + d.t);
    const pose = stackPose(P, pn, d, cn, opts.roll || 0);
    const p = newPart(doc, key, pose, { kind: 'stack', node: cn[0], pnode: pn[0] });
    p.parent = parentIdx;
    doc.parts.push(p);
    return doc.parts.length - 1;
  }

  // ---- the surface of a part (for surface-attached parts) ---------------------------------------------------------------------------------------------------------------------
  /** The box a part occupies in its own frame: centre and size from its drag cube. Parts without one get a unit box. */
  let FDATA = null;
  function flightData() { if (FDATA === null) { try { FDATA = typeof module === 'object' && module.exports ? require('./flight-data.js') : (typeof self !== 'undefined' ? self.KSPFlightData : null); } catch (e) { FDATA = {}; } } return FDATA && FDATA.parts ? FDATA : { parts: {} }; }
  function boxOf(key) {
    const fd = flightData().parts[keyOf(key)];
    const cube = fd && fd.cubes && (fd.cubes.find((c) => c.name === 'Default') || fd.cubes[0]);
    if (cube) return { c: cube.c.slice(), s: cube.s.slice() };
    return { c: [0, 0, 0], s: [0.5, 0.5, 0.5] };
  }
  /** Round about its Y axis (tanks, pods, engines), judged by a square footprint and stack nodes along Y. */
  function isRound(key) {
    const b = boxOf(key), d = def(key);
    return Math.abs(b.s[0] - b.s[2]) < 0.15 * Math.max(b.s[0], b.s[2]) && !!(d.n && d.n.some((n) => Math.abs(n[5]) > 0.9));
  }
  /** A point on a part's surface, in the part's own frame, and the outward normal. angle: degrees about its Y axis from +X; height: metres along Y from the box centre. */
  function surfacePoint(P, angle, height, face) {
    const b = boxOf(P.key), a = (angle * Math.PI) / 180;
    if (face === 'top' || face === 'bottom') {                      // on an end face, `angle` is the direction round the centre and `height` the distance from it
      const sgn = face === 'top' ? 1 : -1, off = Math.abs(height || 0);
      return { pos: [b.c[0] + Math.cos(a) * off, b.c[1] + (sgn * b.s[1]) / 2, b.c[2] + Math.sin(a) * off], normal: [0, sgn, 0] };
    }
    if (isRound(P.key)) {
      const r = Math.max(b.s[0], b.s[2]) / 2, n = [Math.cos(a), 0, Math.sin(a)];
      return { pos: [b.c[0] + n[0] * r, b.c[1] + height, b.c[2] + n[2] * r], normal: n };
    }
    // a box: the face the direction points to
    const dir = [Math.cos(a), 0, Math.sin(a)], hx = b.s[0] / 2, hz = b.s[2] / 2;
    const t = Math.min(hx / Math.max(1e-9, Math.abs(dir[0])), hz / Math.max(1e-9, Math.abs(dir[2])));
    const n = Math.abs(dir[0]) * hz > Math.abs(dir[2]) * hx ? [Math.sign(dir[0]), 0, 0] : [0, 0, Math.sign(dir[2])];
    return { pos: [b.c[0] + dir[0] * t, b.c[1] + height, b.c[2] + dir[2] * t], normal: n };
  }
  /** The pose of a surface-attached part: its attach node on the parent's skin, facing in. `spin` turns it about the skin's normal (degrees). */
  function surfacePose(P, key, angle, height, spin, face) {
    const d = def(key);
    if (!d.a) throw new Error(d.t + ' cannot be attached to a surface');
    const sp = surfacePoint(P, angle, height, face);
    const nWorld = unit(qrot(P.rot, sp.normal)), pWorld = add(P.pos, qrot(P.rot, sp.pos));
    const axis = qrot(P.rot, [0, 1, 0]);
    let q = face ? qfromto([d.a[3], d.a[4], d.a[5]], mul(nWorld, -1)) : qpair([d.a[3], d.a[4], d.a[5]], [0, 1, 0], mul(nWorld, -1), axis);
    if (spin) q = qmul(qaxis(nWorld, spin), q);
    const pos = sub(pWorld, qrot(q, [d.a[0], d.a[1], d.a[2]]));
    return { pose: { pos: pos, rot: qnorm(q) }, point: sp.pos, normal: sp.normal };
  }

  /** Attach a new part to the surface of an existing one. opts: angle, height, spin, count (radial symmetry copies, default 1). Returns the new indices. */
  function addSurface(doc, parentIdx, key, opts) {
    opts = opts || {};
    const P = doc.parts[parentIdx];
    if (!P) throw new Error('No such parent part');
    const count = Math.max(1, Math.round(opts.count || 1)), out = [];
    const angle0 = opts.angle || 0, h = opts.height || 0;
    for (let i = 0; i < count; i++) {
      const sp = surfacePose(P, key, angle0 + (360 * i) / count, h, opts.spin || 0, opts.face);
      const p = newPart(doc, key, sp.pose, { kind: 'srf', point: sp.point, normal: sp.normal, angle: angle0 + (360 * i) / count, height: h });
      p.parent = parentIdx;
      doc.parts.push(p);
      out.push(doc.parts.length - 1);
    }
    linkSymmetry(doc, out, 'Radial');
    return out;
  }
  function linkSymmetry(doc, idxs, method) {
    if (idxs.length < 2) return;
    for (const i of idxs) { doc.parts[i].sym = idxs.filter((j) => j !== i); doc.parts[i].symMethod = method; }
  }

  /** Add the same part on a stack node and (radially) around the node's part: count copies about the parent's stack axis, for engine clusters on a decoupler or boosters. */
  function addStackRadial(doc, parentIdx, key, opts) {
    opts = opts || {};
    const first = addStack(doc, parentIdx, key, opts);
    const count = Math.max(1, Math.round(opts.count || 1));
    const out = [first];
    if (count > 1) {
      const P = doc.parts[parentIdx], axis = qrot(P.rot, [0, 1, 0]), c0 = doc.parts[first];
      const centre = P.pos;
      for (let i = 1; i < count; i++) {
        const q = qaxis(axis, (360 * i) / count);
        const p = JSON.parse(JSON.stringify(c0));
        p.uid = doc.nextUid; doc.nextUid -= 6 + (rand32() % 40); p.pid = rand32() % 4000000000 + 100000;
        p.pos = add(centre, qrot(q, sub(c0.pos, centre))); p.rot = qnorm(qmul(q, c0.rot)); p.sym = [];
        doc.parts.push(p); out.push(doc.parts.length - 1);
      }
      linkSymmetry(doc, out, 'Radial');
    }
    return out;
  }

  // ---- removing and moving --------------------------------------------------------------------------------------------------------------------------------------------------------
  const childrenOf = (doc, i) => doc.parts.map((p, j) => (p.parent === i ? j : -1)).filter((j) => j >= 0);
  function subtree(doc, i, out) { out = out || []; out.push(i); for (const c of childrenOf(doc, i)) subtree(doc, c, out); return out; }
  // ---- mirror symmetry (planes: the left and right wing) ------------------------------------------------------------------------------------------------------------------------
  const mirrorPose = (x0, p) => ({ pos: [2 * x0 - p.pos[0], p.pos[1], p.pos[2]], rot: [p.rot[0], -p.rot[1], -p.rot[2], p.rot[3]] });
  /** A mirrored copy of a part and everything on it, across the craft's centre plane (x of the root part). Parts that hang from something outside the copied branch hang from the same part.
   *  Returns the index of the copy of the part. */
  function addMirror(doc, idx) {
    const x0 = doc.parts[0].pos[0];
    const ids = subtree(doc, idx), map = new Map();
    for (const i of ids) {
      const src = doc.parts[i], c = JSON.parse(JSON.stringify(src));
      const mp = mirrorPose(x0, src);
      c.pos = mp.pos; c.rot = mp.rot; c.mir = [-src.mir[0], src.mir[1], src.mir[2]];
      c.uid = doc.nextUid; doc.nextUid -= 6 + (rand32() % 40); c.pid = rand32() % 4000000000 + 100000; c.sym = []; c.symMethod = 'Mirror';
      if (c.att && c.att.kind === 'srf') { if (c.att.normal) c.att.normal = [-c.att.normal[0], c.att.normal[1], c.att.normal[2]]; if (c.att.point) c.att.point = [-c.att.point[0], c.att.point[1], c.att.point[2]]; }
      map.set(i, doc.parts.length); doc.parts.push(c);
    }
    for (const i of ids) { const c = doc.parts[map.get(i)], src = doc.parts[i]; c.parent = map.has(src.parent) ? map.get(src.parent) : src.parent; }
    const a = doc.parts[idx], b = doc.parts[map.get(idx)];
    a.sym = a.sym.concat([b.uid]); b.sym = [a.uid]; a.symMethod = 'Mirror';
    return map.get(idx);
  }

  /** Delete a part with everything hanging from it (and its symmetry copies unless opts.single). Returns the number of parts removed. */
  function remove(doc, idx, opts) {
    opts = opts || {};
    let kill = new Set(subtree(doc, idx));
    if (!opts.single) for (const s of doc.parts[idx].sym) { const j = doc.parts.findIndex((p) => p.uid === s); if (j >= 0) for (const k of subtree(doc, j)) kill.add(k); }
    if (kill.has(0) && doc.parts.length) kill = new Set(doc.parts.map((p, i) => i));
    const keep = doc.parts.map((p, i) => i).filter((i) => !kill.has(i));
    const map = new Map(keep.map((old, n) => [old, n]));
    const gone = new Set(doc.parts.filter((p, i) => kill.has(i)).map((p) => p.uid));
    doc.parts = keep.map((old) => { const p = doc.parts[old]; p.parent = p.parent >= 0 ? (map.has(p.parent) ? map.get(p.parent) : -1) : -1; p.sym = p.sym.filter((u) => !gone.has(u)); return p; });
    return kill.size;
  }
  /** Move a part and everything on it by a vector, or rotate it about a point. */
  function transform(doc, idx, fn) { for (const i of subtree(doc, idx)) { const p = doc.parts[i]; const np = fn(p); p.pos = np.pos; p.rot = np.rot; } }
  function translate(doc, idx, v) { transform(doc, idx, (p) => ({ pos: add(p.pos, v), rot: p.rot })); }
  function rotateAbout(doc, idx, point, axis, deg) { const q = qaxis(axis, deg); transform(doc, idx, (p) => ({ pos: add(point, qrot(q, sub(p.pos, point))), rot: qnorm(qmul(q, p.rot)) })); }

  // ---- writing a craft file ------------------------------------------------------------------------------------------------------------------------------------------------------
  const uidOf = (p) => p.name + '_' + p.uid;
  function node(name, vals, children) { return { name: name, vals: vals || [], children: children || [] }; }
  function writeNode(n, depth, out) {
    const pad = '\t'.repeat(depth);
    out.push(pad + n.name, pad + '{');
    for (const v of n.vals) out.push(pad + '\t' + v[0] + ' = ' + v[1]);
    for (const c of n.children) writeNode(c, depth + 1, out);
    out.push(pad + '}');
  }
  /** The size of the craft in the three axes, from the parts' boxes. */
  function craftSize(doc) {
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of doc.parts) {
      const b = boxOf(p.key);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        const w = add(p.pos, qrot(p.rot, mv(p, [b.c[0] + (sx * b.s[0]) / 2, b.c[1] + (sy * b.s[1]) / 2, b.c[2] + (sz * b.s[2]) / 2])));
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], w[k]); hi[k] = Math.max(hi[k], w[k]); }
      }
    }
    return doc.parts.length ? sub(hi, lo) : [0, 0, 0];
  }

  /** The craft file text for a document. */
  function serialize(doc) {
    const out = [];
    out.push('ship = ' + doc.name, 'version = ' + doc.version, 'description = ' + String(doc.description || '').replace(/\n/g, '\u00a8'), 'type = ' + doc.type, 'size = ' + fmt(craftSize(doc)),
      'steamPublishedFileId = 0', 'persistentId = ' + (doc.persistentId || (rand32() % 4000000000 + 1000)), 'rot = 0,0,0,0', 'missionFlag = ' + doc.flag, 'vesselType = ' + doc.vesselType,
      'OverrideDefault = False,False,False,False', 'OverrideActionControl = 0,0,0,0', 'OverrideAxisControl = 0,0,0,0', 'OverrideGroupNames = ,,,');
    for (const e of doc.extra || []) out.push(e[0] + ' = ' + e[1]);
    const uidIdx = new Map(doc.parts.map((p, i) => [p.uid, i]));
    doc.parts.forEach((P, i) => {
      const par = P.parent >= 0 ? doc.parts[P.parent] : null;
      const d = def(P.key);
      const qInvPar = par ? qconj(par.rot) : QI;
      const attPos0 = par ? qrot(qInvPar, sub(P.pos, par.pos)) : P.pos;
      const attRot0 = par ? qnorm(qmul(qInvPar, P.rot)) : P.rot;
      const lines = [
        ['part', uidOf(P)], ['partName', 'Part'], ['persistentId', P.pid], ['pos', fmt(P.pos)], ['attPos', '0,0,0'], ['attPos0', fmt(attPos0)],
        ['rot', fmt(P.rot)], ['attRot', '0,0,0,1'], ['attRot0', fmt(attRot0)], ['mir', fmt(P.mir)], ['symMethod', P.symMethod], ['autostrutMode', P.autostrut || 'Off'],
        ['rigidAttachment', P.rigid ? 'True' : 'False'], ['istg', P.istg], ['resPri', P.resPri], ['dstg', P.dstg], ['sidx', P.sidx], ['sqor', P.sqor], ['sepI', P.sepI], ['attm', P.attm],
        ['sameVesselCollision', 'False'], ['modCost', 0], ['modMass', 0], ['modSize', '0,0,0']];
      for (const e of P.extra) lines.push(e);
      for (const j of doc.parts.map((c, k) => (c.parent === i ? k : -1)).filter((k) => k >= 0)) lines.push(['link', uidOf(doc.parts[j])]);
      for (const s of P.sym) { const j = uidIdx.get(s); if (j !== undefined) lines.push(['sym', uidOf(doc.parts[j])]); }
      if (P.att && P.att.kind === 'srf' && par) {
        const sp = P.att.point || [0, 0, 0], nm = P.att.normal || [0, 0, 1], a = d.a || [0, 0, 0, 0, 0, 1];
        lines.push(['srfN', 'srfAttach,' + uidOf(par).replace(/_(\d+)$/, '_$1') + ',COL,' + fmtBar([a[0], a[1], a[2]]) + ',' + fmtBar([a[3], a[4], a[5]]) + ',' + fmtBar([a[0], a[1], a[2]])]);
      }
      // stack nodes in use: to the parent (this part's node) and to each child (this part's node on the child)
      const nl = [];
      if (P.att && P.att.kind === 'stack' && par) nl.push([P.att.node, par]);
      for (const c of doc.parts) if (c.parent === i && c.att && c.att.kind === 'stack') nl.push([c.att.pnode, c]);
      for (const [nid, other] of nl) {
        const nd = nodeOf(d, nid);
        if (!nd) continue;
        const pos = fmtBar([nd[1], nd[2], nd[3]]), dir = fmtBar([nd[4], nd[5], nd[6]]);
        lines.push(['attN', nid + ',' + uidOf(other) + '_' + pos + '_' + dir + '_' + pos + '_' + dir]);
      }
      out.push('PART', '{');
      for (const l of lines) out.push('\t' + l[0] + ' = ' + l[1]);
      const kids = [node('EVENTS'), node('ACTIONS'), node('PARTDATA')].concat(P.modules, Object.keys(P.res).map((r) => resourceNode(r, P.res[r])));
      for (const k of kids) writeNode(k, 1, out);
      out.push('}');
    });
    return out.join('\n') + '\n';
  }
  function resourceNode(name, a) {
    return node('RESOURCE', [['name', name], ['amount', a[0]], ['maxAmount', a[1]], ['flowState', 'True'], ['isTweakable', 'True'], ['hideFlow', 'False'], ['isVisible', 'True'], ['flowMode', 'Both']]);
  }

  // ---- reading one -------------------------------------------------------------------------------------------------------------------------------------------------------------
  const MANAGED = new Set(['part', 'partName', 'persistentId', 'pos', 'attPos', 'attPos0', 'rot', 'attRot', 'attRot0', 'mir', 'symMethod', 'autostrutMode', 'rigidAttachment', 'istg', 'resPri', 'dstg', 'sidx', 'sqor', 'sepI', 'attm',
    'sameVesselCollision', 'modCost', 'modMass', 'modSize', 'link', 'sym', 'srfN', 'attN']);
  const vec = (s, d) => { const a = String(s === undefined ? '' : s).split(',').map(Number); return a.length >= (d || 3) && a.every(isFinite) ? a : null; };
  const val = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? v[1] : undefined; };

  /** Read a craft file into a document. Parts the catalogue does not know are kept and flagged (`unknown`), so they can be listed and written back. */
  function fromCraft(text) {
    const tree = Parsers.parseConfig(text);
    const doc = newDoc({ type: val(tree, 'type') === 'SPH' ? 'SPH' : 'VAB', name: val(tree, 'ship') || 'Imported craft' });
    doc.description = val(tree, 'description') || '';
    doc.version = val(tree, 'version') || doc.version;
    doc.flag = val(tree, 'missionFlag') || doc.flag; doc.vesselType = val(tree, 'vesselType') || doc.vesselType;
    doc.persistentId = parseInt(val(tree, 'persistentId'), 10) || undefined;
    const nodes = tree.children.filter((c) => c.name === 'PART');
    const idOf = (n) => val(n, 'part');
    const byUid = new Map();
    const list = nodes.map((n, i) => {
      const full = idOf(n) || '', cut = full.lastIndexOf('_');
      const name = cut > 0 ? full.slice(0, cut) : full, uid = cut > 0 ? parseInt(full.slice(cut + 1), 10) : i;
      const key = keyOf(name);
      const renamed = key && RENAMED[name] && !parts[name] && !byId[name];
      if (renamed) doc.warnings.push(name + ' is a part the game has retired; it is replaced by ' + parts[key].t + ', as the game does when it loads the craft (attach nodes may sit slightly differently).');
      const p = {
        key: key || name, name: key ? parts[key].id : name, uid: uid, pid: parseInt(val(n, 'persistentId'), 10) || rand32(), pos: vec(val(n, 'pos')) || [0, 0, 0], rot: vec(val(n, 'rot'), 4) || QI.slice(), parent: -1, att: null,
        mir: vec(val(n, 'mir')) || [1, 1, 1], symMethod: val(n, 'symMethod') || 'Radial', sym: [], istg: parseInt(val(n, 'istg'), 10), dstg: parseInt(val(n, 'dstg'), 10), sidx: parseInt(val(n, 'sidx'), 10),
        sqor: parseInt(val(n, 'sqor'), 10), sepI: parseInt(val(n, 'sepI'), 10), resPri: parseInt(val(n, 'resPri'), 10) || 0, attm: parseInt(val(n, 'attm'), 10) || 0,
        autostrut: val(n, 'autostrutMode'), rigid: /^true$/i.test(val(n, 'rigidAttachment') || ''),
        res: {}, modules: n.children.filter((c) => c.name === 'MODULE'), extra: n.vals.filter((v) => !MANAGED.has(v[0])).map((v) => [v[0], v[1]]), tweaks: {}, unknown: !key,
        _links: n.vals.filter((v) => v[0] === 'link').map((v) => v[1]), _sym: n.vals.filter((v) => v[0] === 'sym').map((v) => v[1]),
        _srf: val(n, 'srfN'), _att: n.vals.filter((v) => v[0] === 'attN').map((v) => v[1]),
        _other: n.children.filter((c) => c.name !== 'MODULE' && c.name !== 'RESOURCE' && c.name !== 'EVENTS' && c.name !== 'ACTIONS' && c.name !== 'PARTDATA'),
      };
      for (const r of n.children.filter((c) => c.name === 'RESOURCE')) p.res[val(r, 'name')] = [parseFloat(val(r, 'amount')) || 0, parseFloat(val(r, 'maxAmount')) || 0];
      byUid.set(uid, i);
      return p;
    });
    const uidOfRef = (s) => { const m = /_(\d{5,})(?=_|,|$)/.exec(String(s)); return m ? parseInt(m[1], 10) : NaN; };   // `name_uid`, `name_uid_pos_dir_...`, with the node id before a comma stripped by the caller
    list.forEach((p, i) => {
      for (const l of p._links) { const j = byUid.get(uidOfRef(l)); if (j !== undefined && list[j].parent < 0 && j !== 0) list[j].parent = i; }
    });
    list.forEach((p, i) => {
      p.sym = p._sym.map((s) => uidOfRef(s)).filter((u) => byUid.has(u));
      if (p.parent >= 0) {
        const par = list[p.parent];
        if (p._srf && /^srfAttach,/.test(p._srf) && p._srf.split(',').length >= 2 && byUid.get(uidOfRef(p._srf.split(',')[1])) === p.parent) p.att = { kind: 'srf' };
        else {
          const mine = p._att.map((a) => ({ id: a.split(',')[0], uid: uidOfRef(a.slice(a.indexOf(',') + 1)) })).find((a) => a.uid === par.uid);
          const theirs = par._att.map((a) => ({ id: a.split(',')[0], uid: uidOfRef(a.slice(a.indexOf(',') + 1)) })).find((a) => a.uid === p.uid);
          p.att = mine && theirs ? { kind: 'stack', node: mine.id, pnode: theirs.id } : { kind: p.attm === 1 ? 'srf' : 'stack', node: mine && mine.id, pnode: theirs && theirs.id };
        }
      }
    });
    doc.parts = list;
    doc.nextUid = Math.min.apply(null, list.map((p) => p.uid).concat([4294900000])) - 10;
    // parts with extra child nodes (VESSELNAMING etc.) keep them as modules at the end of the part's nodes
    for (const p of list) { for (const o of p._other) p.modules.push(o); delete p._other; delete p._links; delete p._sym; delete p._srf; delete p._att; }
    return doc;
  }

  return {
    // maths
    add: add, sub: sub, mul: mul, dot: dot, cross: cross, len: len, unit: unit, qmul: qmul, qconj: qconj, qrot: qrot, qaxis: qaxis, qfromto: qfromto, qpair: qpair, QI: QI,
    // catalogue
    parts: parts, def: def, keyOf: keyOf, nodeOf: nodeOf, boxOf: boxOf, isRound: isRound,
    // document
    newDoc: newDoc, newPart: newPart, addRoot: addRoot, addStack: addStack, addSurface: addSurface, addStackRadial: addStackRadial, freeNodes: freeNodes, stackPose: stackPose, surfacePose: surfacePose,
    surfacePoint: surfacePoint, linkSymmetry: linkSymmetry, addMirror: addMirror, mv: mv, remove: remove, translate: translate, rotateAbout: rotateAbout, subtree: subtree, childrenOf: childrenOf,
    serialize: serialize, fromCraft: fromCraft, craftSize: craftSize, worldNode: worldNode,
  };
});
