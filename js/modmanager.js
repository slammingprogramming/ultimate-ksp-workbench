// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPModManager: applies Module Manager patches to config nodes, the way mods change each other's parts. Pure logic, no DOM access.
 *
 * Mods patch parts (their own, the game's, other mods') with files that look like `@PART[name]:HAS[...]:FOR[mod]:NEEDS[other] { @MODULE[x] { @key *= 2 } }`. The game's part
 * data (the stock .cfg files) is not in the app, so patches can only change the parts you give it: import the mod's own part files together with its patch files (and any
 * other mod's parts it patches) and read the result. A patch whose target is not among the files does nothing, and is listed.
 *
 * Supported (Module Manager 4 syntax, from its documentation):
 *   node operators      @NODE[name] edit, %NODE[name] edit or create, +NODE[name] copy, -NODE[name] and !NODE[name] delete, NODE[name] (no operator) add;
 *                       the name is the `name` value of the node (PART, MODULE, RESOURCE ...) and may be `a|b`, with `*` and `?`, and `,index` (0 based, negative from the end)
 *   value operators     key = v (add), @key = v (edit), %key = v (edit or create), -key and !key (delete), @key,N (the Nth), @key *= 2, /= , += , -= , ^= :regex:replacement:
 *   filters             :HAS[@MODULE[x],!MODULE[y],#key[value],~key[value]] (comma = and, | = or; value may be `<5`, `>5`, `*`, `?`)
 *   passes              none (first), :FIRST, :BEFORE[mod], :FOR[mod], :AFTER[mod] (mods in alphabetical order), :LAST[mod], :FINAL
 *   :NEEDS[a,!b,c|d]    a node is dropped unless the mods named are installed (`installed`, plus every mod named in a :FOR[...] of the files)
 *   references          #$key$ (a value of the node), #$../key$ (of its parent), #$NODE[name]/key$ (of a child)
 *   paths               @PART[x]/MODULE[y] { ... } (the same as nesting), @MODULE[x]/RESOURCE[y]/amount = 5 (a value inside a child), with the passes and :NEEDS at the end of the path
 * Passes: every :LAST[mod] runs after every :FOR/:BEFORE/:AFTER pass, mods in alphabetical order (the order the Module Manager documentation gives; not compared with its code, which is not in the game install).
 * Not supported: `@key,* `, and the `*` value wildcard in edit keys. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KSPModManager = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- parsing: like parseConfig, but braces may sit anywhere on a line, and the node header is kept whole ----------------------------------------------------------------------
  function parse(text) {
    const root = { name: 'root', vals: [], children: [] };
    const stack = [root];
    let pending = null, buf = '';
    const src = String(text).replace(/^\uFEFF/, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const flush = () => {
      const raw = buf.trim(); buf = '';
      if (!raw) return;
      const eq = raw.indexOf('=');
      if (eq > 0) {
        const key = raw.slice(0, eq).trim(); let value = raw.slice(eq + 1);
        const c = value.indexOf('//'); if (c >= 0) value = value.slice(0, c);
        stack[stack.length - 1].vals.push([key, value.trim()]);
        pending = null;
      } else pending = raw;
    };
    for (const line0 of src.split(/\r?\n/)) {
      const line = line0.replace(/^\s*\/\/.*$/, '');
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '{') {
          const name = (buf.trim() || pending || '').replace(/\s*\/\/.*$/, '').trim();
          buf = ''; pending = null;
          const node = { name: name, vals: [], children: [] };
          stack[stack.length - 1].children.push(node); stack.push(node);
        } else if (c === '}') { flush(); if (stack.length > 1) stack.pop(); }
        else if (c === '/' && line[i + 1] === '/') { break; }
        else buf += c;
      }
      flush();
    }
    return root;
  }

  /** Back to config text. */
  function serialize(node, depth) {
    depth = depth || 0;
    const pad = '\t'.repeat(depth);
    let s = pad + node.name + '\n' + pad + '{\n';
    for (const v of node.vals) s += pad + '\t' + v[0] + ' = ' + v[1] + '\n';
    for (const c of node.children) s += serialize(c, depth + 1);
    return s + pad + '}\n';
  }

  const clone = (n) => ({ name: n.name, vals: n.vals.map((v) => v.slice()), children: n.children.map(clone) });
  const nameOf = (n) => { const v = n.vals.find((x) => x[0] === 'name'); return v ? v[1] : ''; };

  // ---- the header of a patch node: operator, type, name spec, index, :HAS, pass, :NEEDS -------------------------------------------------------------------------------------
  function bracket(s, i) {                                  // the text inside the brackets that open at s[i] === '[' and the index after the closing one
    let d = 0;
    for (let j = i; j < s.length; j++) { if (s[j] === '[') d++; else if (s[j] === ']') { d--; if (d === 0) return { text: s.slice(i + 1, j), end: j + 1 }; } }
    return { text: s.slice(i + 1), end: s.length };
  }
  function header(raw) {
    const h = { op: '', type: '', spec: null, index: null, has: null, needs: null, pass: 'legacy', mod: null, raw: raw };
    let s = raw.trim();
    if (/^[@%+\-!]/.test(s)) { h.op = s[0]; s = s.slice(1); }
    let i = 0;
    while (i < s.length && !/[\[:,\s]/.test(s[i])) i++;
    h.type = s.slice(0, i);
    s = s.slice(i);
    if (s[0] === '[') { const b = bracket(s, 0); h.spec = b.text; s = s.slice(b.end); }
    const idx = /^,\s*(-?\d+|\*)/.exec(s); if (idx) { h.index = idx[1] === '*' ? '*' : parseInt(idx[1], 10); s = s.slice(idx[0].length); }
    while (s.length) {
      const m = /^:([A-Z]+)/.exec(s);
      if (!m) break;
      s = s.slice(m[0].length);
      let arg = null;
      if (s[0] === '[') { const b = bracket(s, 0); arg = b.text; s = s.slice(b.end); }
      const k = m[1];
      if (k === 'HAS') h.has = arg; else if (k === 'NEEDS') h.needs = arg;
      else if (k === 'FIRST') h.pass = 'first'; else if (k === 'FINAL') h.pass = 'final';
      else if (k === 'BEFORE' || k === 'FOR' || k === 'AFTER' || k === 'LAST') { h.pass = k.toLowerCase(); h.mod = (arg || '').toLowerCase(); }
    }
    return h;
  }

  // ---- path selectors: `@PART[x]/MODULE[y] { ... }` is `@PART[x] { @MODULE[y] { ... } }`; `@MODULE[x]/key = v` is `@MODULE[x] { @key = v }` ----------------------------------------------------------------------
  /** Split at `/` outside brackets. */
  function splitPath(s) { return splitTop(String(s), '/'); }
  const PASS_SUFFIX = /:(?:FOR|BEFORE|AFTER|LAST|NEEDS)\[[^\]]*\]|:(?:FIRST|FINAL)\b/g;
  /** A node patch whose name is a path becomes nested node patches. The operator in front applies to the last node; the passes and :NEEDS written at the end belong to the outermost one. */
  function rewritePath(node) {
    const name = node.name.trim();
    const segs = splitPath(name);
    if (segs.length > 1) {
      let op = '';
      if (/^[@%+\-!]/.test(segs[0])) { op = segs[0][0]; segs[0] = segs[0].slice(1); }
      const tail = segs[segs.length - 1], passes = tail.match(PASS_SUFFIX) || [];
      segs[segs.length - 1] = tail.replace(PASS_SUFFIX, '');
      // build from the inside: the last node carries the operator and the body, the ones before it only navigate
      let inner = { name: op + segs[segs.length - 1], vals: node.vals, children: node.children };
      for (let i = segs.length - 2; i >= 0; i--) inner = { name: '@' + segs[i] + (i === 0 ? passes.join('') : ''), vals: [], children: [inner] };
      return inner;
    }
    return node;
  }
  /** A value line whose key is a path (`@MODULE[x]/RESOURCE[y]/amount`) becomes nested node patches around the value line. */
  function pathVal(v) {
    const segs = splitPath(v[0]);
    if (segs.length < 2) return null;
    let op = '';
    if (/^[@%+\-!]/.test(segs[0])) { op = segs[0][0]; segs[0] = segs[0].slice(1); }
    let inner = { name: 'x', vals: [[op + segs[segs.length - 1], v[1]]], children: [] };
    for (let i = segs.length - 2; i >= 0; i--) inner = { name: '@' + segs[i], vals: i === segs.length - 2 ? inner.vals : [], children: i === segs.length - 2 ? [] : [inner] };
    return inner;
  }

  // ---- matching --------------------------------------------------------------------------------------------------------------------------------------------------------------
  function wild(pattern, value) {
    const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
    return re.test(value);
  }
  const nameMatches = (spec, name) => spec === null || spec === '' || spec.split('|').some((p) => wild(p.trim(), name));

  /** One value condition: `value` may be `*`/`?`/`<n`/`>n`/a wildcard text; `values` the candidate strings. */
  function valueTest(want, values) {
    if (want === '' || want === undefined) return values.length > 0;
    const m = /^([<>])\s*(-?[\d.]+)$/.exec(want);
    if (m) return values.some((v) => { const n = parseFloat(v); return isFinite(n) && (m[1] === '<' ? n < parseFloat(m[2]) : n > parseFloat(m[2])); });
    return values.some((v) => want.split('|').some((p) => wild(p.trim(), v)));
  }
  function splitTop(s, sep) {                               // split at sep outside brackets
    const out = []; let d = 0, cur = '';
    for (const c of s) { if (c === '[') d++; if (c === ']') d--; if (c === sep && d === 0) { out.push(cur); cur = ''; } else cur += c; }
    out.push(cur);
    return out.filter((x) => x.trim() !== '');
  }
  function hasTest(node, expr) {
    if (!expr) return true;
    return splitTop(expr, ',').every((alt) => splitTop(alt, '&').every((term) => splitTop(term, '|').some((t) => hasOne(node, t.trim()))));
  }
  function hasOne(node, t) {
    const neg = t[0] === '!' || t[0] === '~';
    const kind = t[0] === '!' || t[0] === '@' ? 'node' : (t[0] === '~' || t[0] === '#' ? 'key' : null);
    if (!kind) return false;
    const body = t.slice(1);
    const hd = header((kind === 'node' ? '' : '') + body);
    let ok;
    if (kind === 'node') {
      const kids = node.children.filter((c) => header(c.name).type === hd.type || hd.type === '*');
      ok = kids.some((c) => nameMatches(hd.spec, nameOf(c)) && hasTest(c, hd.has));
      return t[0] === '!' ? !ok : ok;
    }
    // key conditions: #key[value]  (~key[value] = not)
    const vals = node.vals.filter((v) => v[0] === hd.type).map((v) => v[1]);
    ok = valueTest(hd.spec === null ? '' : hd.spec, vals);
    return t[0] === '~' ? !ok : ok;
  }
  function installedTest(needs, known) {
    if (!needs) return true;
    return splitTop(needs, ',').every((term) => {
      const neg = term.trim()[0] === '!';
      const names = (neg ? term.trim().slice(1) : term.trim()).split('|').map((x) => x.trim().toLowerCase());
      const any = names.some((n) => known.has(n));
      return neg ? !names.some((n) => known.has(n)) : any;
    });
  }

  // ---- values ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  function expand(value, node, parent) {
    return String(value).replace(/#\$([^$]+)\$/g, (all, ref) => {
      let n = node, path = ref.trim();
      while (path.startsWith('../')) { n = parent || n; path = path.slice(3); }
      const slash = path.lastIndexOf('/');
      if (slash >= 0) {
        const h = header(path.slice(0, slash).replace(/^[@!~#]/, ''));
        const kid = n.children.find((c) => header(c.name).type === h.type && nameMatches(h.spec, nameOf(c)));
        if (!kid) return all;
        n = kid; path = path.slice(slash + 1);
      }
      const v = n.vals.find((x) => x[0] === path);
      return v ? v[1] : all;
    });
  }
  function arith(op, current, operand) {
    const a = parseFloat(current), b = parseFloat(operand);
    if (!isFinite(a) || !isFinite(b)) return current;
    const r = op === '*' ? a * b : op === '/' ? a / b : op === '+' ? a + b : a - b;
    return String(Math.round(r * 1e9) / 1e9);
  }
  /** Apply one value line of a patch to a node. */
  function applyVal(target, key, value, parent) {
    let k = key.trim(), op = '', math = '', idx;
    if (/^[@%+\-!]/.test(k)) { op = k[0]; k = k.slice(1).trim(); }
    const mm = /\s*([*\/+\-^])$/.exec(k);                   // `@cost *= 2` reaches here as the key `@cost *`
    if (mm && op !== '') { math = mm[1]; k = k.slice(0, mm.index).trim(); }
    const ix = /\s*,\s*(-?\d+|\*)$/.exec(k);
    if (ix) { idx = ix[1]; k = k.slice(0, ix.index).trim(); }
    const name = k;
    const v = expand(value, target, parent);
    const hits = []; target.vals.forEach((x, i) => { if (x[0] === name) hits.push(i); });
    const pick = idx === undefined || idx === '*' ? (idx === '*' ? hits : hits.slice(0, 1)) : [hits[parseInt(idx, 10) < 0 ? hits.length + parseInt(idx, 10) : parseInt(idx, 10)]].filter((x) => x !== undefined);
    if (op === '' && !math) { target.vals.push([name, v]); return; }
    if (op === '-' || op === '!') { for (const i of pick.slice().sort((a, b) => b - a)) target.vals.splice(i, 1); if (op === '!') target.vals = target.vals.filter((x) => x[0] !== name); return; }
    if ((op === '%' || op === '@') && !pick.length) { if (op === '%') target.vals.push([name, v]); return; }
    for (const i of pick) {
      if (math === '^') { const re = /^(.)(.*?)\1(.*?)\1?$/.exec(v); if (re) { try { target.vals[i][1] = target.vals[i][1].replace(new RegExp(re[2], 'g'), re[3]); } catch (e) { /* bad pattern: leave */ } } }
      else if (math) target.vals[i][1] = arith(math, target.vals[i][1], v);
      else target.vals[i][1] = v;
    }
  }

  /** Apply the body of a patch (values and child patches) to a node. `log` collects problems. */
  function applyBody(target, body, parent, log) {
    for (const v of body.vals) {
      const pv = pathVal(v);
      if (pv) applyNodePatch(target, pv, log); else applyVal(target, v[0], v[1], parent);
    }
    for (const child of body.children) applyNodePatch(target, child, log);
  }
  /** One node patch against the children of `host` (or, with host === null, against `list` of top-level nodes). Returns how many nodes it touched. */
  function applyNodePatch(host, patch, log, list, skipType) {
    patch = rewritePath(patch);
    const hd = header(patch.name);
    const pool = host ? host.children : list;
    if (!hd.op) { pool.push(clone(patch)); return 1; }
    const cand = pool.filter((n) => (hd.type === '*' || header(n.name).type === hd.type) && nameMatches(hd.spec, nameOf(n)) && hasTest(n, hd.has));
    // Module Manager: top-level patches touch every matching node; a nested one touches the first, unless `,*` (all), `,N` (the Nth) or the delete operator `!` (all)
    let sel = cand;
    if (hd.index === '*') sel = cand;
    else if (hd.index !== null) { const i = hd.index < 0 ? cand.length + hd.index : hd.index; sel = cand[i] ? [cand[i]] : []; }
    else if (host && hd.op !== '!') sel = cand.slice(0, 1);
    if (hd.op === '@' || (hd.op === '%' && sel.length)) { for (const n of sel) applyBody(n, patch, host, log); return sel.length; }
    if (hd.op === '%') { const nn = { name: hd.type, vals: hd.spec && !/[*?|]/.test(hd.spec) ? [['name', hd.spec]] : [], children: [] }; applyBody(nn, patch, host, log); pool.push(nn); return 1; }
    if (hd.op === '+') { for (const n of sel) { const c = clone(n); applyBody(c, patch, host, log); pool.push(c); } return sel.length; }
    if (hd.op === '-' || hd.op === '!') { for (const n of sel) pool.splice(pool.indexOf(n), 1); return sel.length; }
    return 0;
  }

  // ---- the whole run -----------------------------------------------------------------------------------------------------------------------------------------------------
  /** files: [{ name, text }] (or strings). opts: installed (mod names that count as present for :NEEDS), types (top-level node types to return, default PART).
   *  Returns { nodes (the definitions after every patch), text (those nodes as config text), applied, skipped: [{ patch, file, reason }], passes }. */
  function apply(files, opts) {
    opts = opts || {};
    const list = files.map((f, i) => (typeof f === 'string' ? { name: 'file' + (i + 1), text: f } : f));
    const defs = [], patches = [], skipped = [];
    const known = new Set((opts.installed || []).map((x) => String(x).toLowerCase()));
    const roots = list.map((f) => { const r = parse(f.text); r.children = r.children.map(rewritePath); return { file: f.name, root: r }; });
    for (const r of roots) for (const n of r.root.children) { const h = header(n.name); if (h.mod && h.pass === 'for') known.add(h.mod); }
    let order = 0;
    for (const r of roots) {
      for (const n of r.root.children) {
        const h = header(n.name);
        if (!installedTest(h.needs, known)) { skipped.push({ patch: n.name, file: r.file, reason: 'needs ' + h.needs }); continue; }
        if (!h.op) defs.push(clone(n)); else patches.push({ node: n, h: h, file: r.file, seq: order++ });
      }
    }
    const mods = Array.from(new Set(patches.filter((p) => p.h.mod).map((p) => p.h.mod))).sort();
    const rank = (p) => {
      const k = p.h.pass;
      if (k === 'legacy') return [0, 0, 0];
      if (k === 'first') return [1, 0, 0];
      if (k === 'before') return [2, mods.indexOf(p.h.mod), 0];
      if (k === 'for') return [2, mods.indexOf(p.h.mod), 1];
      if (k === 'after') return [2, mods.indexOf(p.h.mod), 2];
      if (k === 'last') return [3, mods.indexOf(p.h.mod), 0];
      return [4, 0, 0];
    };
    patches.sort((a, b) => { const ra = rank(a), rb = rank(b); for (let i = 0; i < 3; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i]; return a.seq - b.seq; });
    let applied = 0;
    for (const p of patches) {
      const touched = applyNodePatch(null, p.node, skipped, defs);
      if (touched) applied++; else skipped.push({ patch: p.node.name, file: p.file, reason: 'no node matched' });
    }
    const types = opts.types || ['PART'];
    const nodes = defs.filter((n) => types.indexOf(n.name.replace(/[:\[].*$/, '')) >= 0);
    return { nodes: nodes, text: nodes.map((n) => serialize(n)).join('\n'), applied: applied, skipped: skipped, patches: patches.length };
  }

  /** True when a text holds a patch (a node whose name starts with an operator or carries a pass or :NEEDS). */
  function hasPatches(text) { return parse(text).children.some((n) => /^[@%+\-!]/.test(n.name) || /:(FOR|BEFORE|AFTER|FIRST|LAST|FINAL|NEEDS|HAS)\b/.test(n.name)); }

  return { rewritePath: rewritePath, parse: parse, serialize: serialize, header: header, apply: apply, hasPatches: hasPatches, nameMatches: nameMatches };
});
