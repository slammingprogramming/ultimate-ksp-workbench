// SPDX-License-Identifier: AGPL-3.0-or-later
/* Reader for the game's .mu part models: the transform hierarchy (names, local positions, rotations, scales) and the colliders. The layout was read from the game's own loader
 * (PartReader.Read / ReadChild / ReadMesh / ReadMaterial4 ... with tools/ildump). Meshes, materials and animations are walked only to find where the next entry starts, not kept.
 * Used by scripts/build-flight-data.js to find where a part's thrusters and intakes are and which way they point. Numbers only: nothing from the model is stored.
 *
 *   header: int 76543, int version, string name; then the root transform, then entries until the END entry:
 *   entry types: 0 child transform (recursive), 1 end, 2 animation, 3/25 mesh collider, 4/26 sphere, 5/27 capsule, 6/28 box, 7 mesh filter, 8 mesh renderer, 9 skinned mesh renderer,
 *   10 materials, 12 textures, 23 light, 24 tag and layer, 29 wheel collider, 30 camera, 31 particles. Strings are .NET BinaryWriter strings (7-bit length prefix). */
'use strict';

let TRACE = null;
class Reader {
  constructor(buf) { this.b = buf; this.o = 0; }
  int() { const v = this.b.readInt32LE(this.o); this.o += 4; return v; }
  f() { const v = this.b.readFloatLE(this.o); this.o += 4; return v; }
  byte() { return this.b[this.o++]; }
  bool() { return this.b[this.o++] !== 0; }
  str() {
    let n = 0, sh = 0, c;
    do { c = this.b[this.o++]; n |= (c & 0x7f) << sh; sh += 7; } while (c & 0x80);
    if (n < 0 || this.o + n > this.b.length) throw new Error('bad string length at ' + this.o);
    const s = this.b.toString('utf8', this.o, this.o + n); this.o += n; return s;
  }
  floats(n) { const a = []; for (let i = 0; i < n; i++) a.push(this.f()); return a; }
  skip(n) { if (n < 0 || this.o + n > this.b.length) throw new Error('skip past the end at ' + this.o); this.o += n; }
}

function readMesh(r) {
  if (r.int() !== 13) throw new Error('mesh start expected at ' + r.o);
  const verts = r.int(); r.int();
  for (;;) {
    const t = r.int();
    if (t === 22) return;
    switch (t) {
      case 14: r.skip(verts * 12); break;           // vertices
      case 15: case 16: r.skip(verts * 8); break;   // uv, uv2
      case 17: r.skip(verts * 12); break;           // normals
      case 18: r.skip(verts * 16); break;           // tangents
      case 19: { const n = r.int(); r.skip(n * 4); break; }   // one submesh: index count, indices
      case 20: r.skip(verts * 32); break;           // bone weights: 4 x (index, weight)
      case 21: { const n = r.int(); r.skip(n * 64); break; }  // bind poses
      case 32: r.skip(verts * 4); break;            // vertex colours
      default: throw new Error('unknown mesh entry ' + t + ' at ' + r.o);
    }
  }
}

function readAnimation(r, version, events) {
  const clips = r.int();
  for (let c = 0; c < clips; c++) {
    r.str(); r.skip(24); r.int();                  // name, bounds, wrap mode
    const curves = r.int();
    for (let k = 0; k < curves; k++) {
      r.str(); r.str(); r.int(); r.int(); r.int();   // path, property, type, pre and post wrap
      const keys = r.int();
      for (let j = 0; j < keys; j++) { r.skip(16); r.int(); }  // time, value, in and out tangent, tangent mode
    }
    if (events) { const ne = r.int(); for (let e = 0; e < ne; e++) { r.f(); r.str(); r.str(); r.int(); r.f(); r.int(); } }
  }
  r.str(); r.bool();                               // default clip, play automatically
}

function readMaterial4(r) {
  r.str(); r.str();
  const n = r.int();
  for (let i = 0; i < n; i++) {
    r.str();
    const t = r.int();
    if (t === 0 || t === 1) r.skip(16); else if (t === 2 || t === 3) r.skip(4); else if (t === 4) { r.int(); r.skip(16); } else throw new Error('unknown material property ' + t);
  }
}

/** The older material block (PartReader.ReadMaterial, files before version 4): a name, a shader number 1-16 and then that shader's fields in a fixed order:
 *  T = a texture (int index, 2 floats scale, 2 floats offset), C = a colour (4 floats), F = a float. */
const OLD_SHADERS = [null, 'T', 'TCF', 'TT', 'TTCF', 'TTC', 'TCFTC', 'TTCFTC', 'TF', 'TTF', 'T', 'TFCF', 'TC', 'TC', 'TCF', 'TCF', 'TTTFF'];
function readMaterialOld(r) {
  r.str();
  const id = r.int();
  const lay = OLD_SHADERS[id];
  if (lay === undefined || lay === null) throw new Error('unknown shader number ' + id);
  for (const c of lay) { if (c === 'T') { r.int(); r.skip(16); } else if (c === 'C') r.skip(16); else r.skip(4); }
}

/** The particle emitter block (entry 31): ReadParticles. */
function readParticles(r) {
  // Layout (read from PartReader.ReadParticles): 1 bool + 14 floats..., then a colour animation of 5 colours, so a fixed block of
  // 2 ints/bools and floats followed by a counted list of 4-float colours. Not needed for the parts this reader serves.
  throw new Error('particle emitters are not read');
}

function readChild(r, version, depth) {
  const node = { name: r.str(), pos: r.floats(3), rot: r.floats(4), scale: r.floats(3), children: [], colliders: [] };
  // files of version 0-2 carry one more float after the scale in every transform. The game's ReadChild has no such read (those files are leftovers it would not load), but skipping it
  // makes all 101 stock files of those versions read to the last byte, so it is part of the format
  if (version <= 2) r.skip(4);
  for (;;) {
    if (r.o >= r.b.length) return node;
    const t = r.int();
    if (TRACE) TRACE.push(t + '@' + (r.o - 4));
    switch (t) {
      case 0: node.children.push(readChild(r, version, depth + 1)); break;
      case 1: return node;
      case 2: readAnimation(r, version, version >= 99); break;
      case 3: r.bool(); readMesh(r); node.colliders.push({ kind: 'mesh' }); break;
      case 25: r.bool(); r.bool(); readMesh(r); node.colliders.push({ kind: 'mesh' }); break;
      case 4: { const rad = r.f(); node.colliders.push({ kind: 'sphere', radius: rad, center: r.floats(3) }); break; }
      case 26: { r.bool(); const rad = r.f(); node.colliders.push({ kind: 'sphere', radius: rad, center: r.floats(3) }); break; }
      case 5: { const rad = r.f(), dir = r.int(); node.colliders.push({ kind: 'capsule', radius: rad, direction: dir, center: r.floats(3) }); break; }
      case 27: { r.bool(); const rad = r.f(), h = r.f(), dir = r.int(); node.colliders.push({ kind: 'capsule', radius: rad, height: h, direction: dir, center: r.floats(3) }); break; }
      case 6: { const size = r.floats(3); node.colliders.push({ kind: 'box', size: size, center: r.floats(3) }); break; }
      case 28: { r.bool(); const size = r.floats(3); node.colliders.push({ kind: 'box', size: size, center: r.floats(3) }); break; }
      case 29: r.skip(4 * (3 + 3 + 3 + 5 + 5)); break;     // wheel collider: mass, radius, travel, centre, spring, damper, target, two friction curves
      case 7: readMesh(r); break;
      case 8: { if (version >= 1) { r.bool(); r.bool(); } const n = r.int(); for (let i = 0; i < n; i++) r.int(); break; }   // version 0 has no shadow flags
      case 9: {
        const n = r.int(); for (let i = 0; i < n; i++) r.int();
        r.skip(24); r.int(); r.bool();
        const nb = r.int(); for (let i = 0; i < nb; i++) r.str();
        readMesh(r); break;
      }
      case 10: { const n = r.int(); for (let i = 0; i < n; i++) (version >= 4 ? readMaterial4 : readMaterialOld)(r); break; }
      case 12: { const n = r.int(); for (let i = 0; i < n; i++) { r.str(); r.int(); } break; }
      case 23: { r.int(); r.f(); r.f(); r.skip(16); r.int(); if (version >= 2) r.f(); break; }
      case 24: r.str(); r.int(); break;
      case 30: { r.int(); r.skip(16); r.int(); r.bool(); r.skip(16); break; }
      case 31: readParticles(r); break;
      default: throw new Error('unknown entry type ' + t + ' at ' + (r.o - 4));
    }
  }
}

/** Parse a .mu file's buffer. Returns { version, name, root } or throws. */
function parseMu(buf) {
  const r = new Reader(buf);
  if (r.int() !== 76543) throw new Error('not a .mu file');
  const version = r.int(), name = r.str();
  const root = readChild(r, version, 0);
  return { version: version, name: name, root: root, end: r.o, length: buf.length };
}

// ---- transforms -----------------------------------------------------------------------------------------------------------------------------------------------------------------
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
function qrot(q, v) {
  const [x, y, z, w] = q, t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
  return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
}

/** Every transform in the model with its position and rotation in the model's root frame (the frame the part cfg's rescaleFactor scales). Scale is applied to child positions. */
function flatten(model) {
  const out = [];
  (function walk(n, parentPos, parentRot, parentScale, path) {
    // the root's own position is an authoring offset (112 of 190 stock models have one): the game places the model at the part's origin, so it is ignored
    const p = path.length ? n.pos.map((x, i) => x * parentScale[i]) : [0, 0, 0];
    const rp = qrot(parentRot, p);
    const wp = [parentPos[0] + rp[0], parentPos[1] + rp[1], parentPos[2] + rp[2]];
    const wr = qmul(parentRot, n.rot);
    const ws = [parentScale[0] * n.scale[0], parentScale[1] * n.scale[1], parentScale[2] * n.scale[2]];
    out.push({ name: n.name, path: path.concat(n.name).join('/'), pos: wp, rot: wr, scale: ws, node: n });
    for (const c of n.children) walk(c, wp, wr, ws, path.concat(n.name));
  })(model.root, [0, 0, 0], [0, 0, 0, 1], [1, 1, 1], []);
  return out;
}

module.exports = { trace: (on) => { TRACE = on ? [] : null; return TRACE; }, parseMu, flatten, qrot, qmul };
