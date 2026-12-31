// SPDX-License-Identifier: AGPL-3.0-or-later
/* Builder tab: build a craft in a plain VAB or SPH, with the game's rules checked as you go, then download it as a .craft file the game loads.
 * Parts come from js/parts-data.js (every stock part's attach nodes, price, mass, modules); the page draws them as plain boxes from their drag-cube sizes, not as the game's models.
 * The analysis (mass, delta-v, thrust-to-weight, stability, sideways drag, thrust off the centre of mass) comes from js/builder-check.js, which uses the same craft, aero and
 * staging code as the rest of the app. Imported crafts can be edited too. */
(function () {
  'use strict';

  const App = window.KSPApp;
  const B = window.KSPBuilder;
  const C = window.KSPBuilderCheck;
  const h = App.h;
  if (!B || !C) return;

  const COLORS = { Pods: '#4f8cff', FuelTank: '#f2c14e', Engine: '#e5604d', Coupling: '#a66bd0', Structural: '#8a8f98', Control: '#2fb7a3', Aero: '#58b368', Utility: '#c0792f', Electrical: '#d8c93a',
    Science: '#d86ab3', Communication: '#5dc2e8', Ground: '#7d6b5a', Payload: '#9aa0ff', Thermal: '#e08d6a', Propulsion: '#d96a6a', Robotics: '#6a9bd9' };
  const ORDER = ['Pods', 'FuelTank', 'Engine', 'Coupling', 'Structural', 'Control', 'Aero', 'Utility', 'Electrical', 'Science', 'Communication', 'Ground', 'Payload', 'Thermal', 'Propulsion', 'Robotics'];
  const LABEL = { FuelTank: 'Tanks', Pods: 'Pods', Engine: 'Engines', Coupling: 'Decouplers', Structural: 'Structure', Control: 'Control', Aero: 'Aero', Utility: 'Utility', Electrical: 'Power', Science: 'Science',
    Communication: 'Comms', Ground: 'Ground', Payload: 'Payload', Thermal: 'Thermal', Propulsion: 'RCS', Robotics: 'Robotics' };
  const f1 = (x) => (isFinite(x) ? x.toFixed(1) : '–');
  const f2 = (x) => (isFinite(x) ? x.toFixed(2) : '–');
  const f0 = (x) => (isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');

  function build(root) {
    const S = () => App.state.builder;
    let doc = null, an = null, issues = [], stageText = [], status = '';
    let zoom = 1, pan = [0, 0], dragging = null, hover = -1, lastDraw = [];
    const hist = { undo: [], redo: [], last: '' };      // snapshots of the document (plain data) for undo and redo
    const out = h('div', { class: 'bld' });
    root.append(out);

    // ---- document ------------------------------------------------------------------------------------------------------------------------------------------------
    function load() {
      const s = S();
      try { doc = s.text ? B.fromCraft(s.text) : B.newDoc({ type: s.type }); } catch (e) { doc = B.newDoc({ type: s.type }); }
      if (!s.text) doc.type = s.type;
      hist.undo = []; hist.redo = []; hist.last = JSON.stringify(doc);
    }
    let timer = null;
    function changed(skipStage) {
      if (!skipStage && S().auto && doc.parts.length) C.autoStage(doc);
      const snap = JSON.stringify(doc);
      if (snap !== hist.last) { hist.undo.push(hist.last); if (hist.undo.length > 100) hist.undo.shift(); hist.redo = []; hist.last = snap; }
      S().text = doc.parts.length ? B.serialize(doc) : '';
      S().type = doc.type;
      App.saveState();
      refresh();
    }
    function jump(from, to) {
      if (!from.length) return;
      to.push(hist.last);
      hist.last = from.pop();
      doc = JSON.parse(hist.last);
      S().sel = -1; status = '';
      S().text = doc.parts.length ? B.serialize(doc) : ''; S().type = doc.type;
      App.saveState();
      refresh();
    }
    const undo = () => jump(hist.undo, hist.redo), redo = () => jump(hist.redo, hist.undo);
    document.addEventListener('keydown', (ev) => {
      if (!out.isConnected || out.offsetParent === null || !(ev.ctrlKey || ev.metaKey)) return;
      const tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (ev.key === 'z' || ev.key === 'Z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
      else if (ev.key === 'y' || ev.key === 'Y') { ev.preventDefault(); redo(); }
    });
    // the world the delta-v, thrust-to-weight and air figures are read for (stock and imported bodies)
    function bodyOf(id) {
      const list = (window.KSPData && window.KSPData.bodies) || [];
      return list.find((b) => b.id === id && !b.star) || list.find((b) => b.id === 'Kerbin');
    }
    function refresh() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          an = doc.parts.length ? C.analyze(doc, { speed: S().speed, alt: S().alt, body: bodyOf(S().body) }) : null;
          issues = an ? C.check(doc, an) : [];
          stageText = doc.parts.length ? describe() : [];
        } catch (e) { an = null; issues = []; status = 'Analysis failed: ' + e.message; }
        render();
      }, 60);
    }
    function describe() {
      const rows = new Map();
      doc.parts.forEach((p, i) => {
        if (p.sqor < 0) return;
        const d = B.def(p.key);
        const list = rows.get(p.sqor) || rows.set(p.sqor, []).get(p.sqor);
        const kind = C.isEngine(d) ? 'ignite' : C.isDecoupler(d) ? 'separate' : C.isChute(d) ? 'deploy' : 'activate';
        list.push(kind + ' ' + d.t);
      });
      return Array.from(rows.keys()).sort((a, b) => b - a).map((k) => {
        const m = new Map(); for (const t of rows.get(k)) m.set(t, (m.get(t) || 0) + 1);
        return { stage: k, text: Array.from(m).map(([t, n]) => t + (n > 1 ? ' ×' + n : '')).join('; ') };
      });
    }

    // ---- the picture ----------------------------------------------------------------------------------------------------------------------------------------------
    const canvas = h('canvas', { width: 700, height: 520, class: 'bld-canvas', 'aria-label': 'Craft view', tabindex: '0' });
    const proj = (view) => {
      const sph = doc.type === 'SPH';
      // returns [horizontal, vertical, depth] of a world point
      if (view === 'top') return sph ? (p) => [p[2], p[0], -p[1]] : (p) => [p[0], -p[2], -p[1]];
      if (view === 'front') return sph ? (p) => [p[0], p[1], p[2]] : (p) => [p[2], p[1], p[0]];
      return sph ? (p) => [p[2], p[1], p[0]] : (p) => [p[0], p[1], p[2]];
    };
    function corners(p) {
      const b = B.boxOf(p.key), out = [];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        out.push(B.add(p.pos, B.qrot(p.rot, B.mv(p, [b.c[0] + (sx * b.s[0]) / 2, b.c[1] + (sy * b.s[1]) / 2, b.c[2] + (sz * b.s[2]) / 2]))));
      }
      return out;
    }
    function hull(pts) {
      pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const lo = [], up = [];
      for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
      for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
      lo.pop(); up.pop();
      return lo.concat(up);
    }
    const inside = (poly, x, y) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i][1] > y) !== (poly[j][1] > y) && x < ((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c;
      return c;
    };
    function draw() {
      const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      ctx.fillStyle = dark ? '#161b22' : '#f4f6f8'; ctx.fillRect(0, 0, W, H);
      lastDraw = [];
      if (!doc.parts.length) {
        ctx.fillStyle = dark ? '#9aa4b2' : '#667'; ctx.font = '15px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('Pick a part on the left and press "Add" to start.', W / 2, H / 2 - 8);
        ctx.fillText(doc.type === 'VAB' ? 'A rocket starts with a pod or a probe core.' : 'A plane starts with a cockpit.', W / 2, H / 2 + 14);
        return;
      }
      const pr = proj(S().view);
      const items = doc.parts.map((p, i) => ({ i: i, p: p, pts: corners(p).map(pr) }));
      let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      for (const it of items) for (const q of it.pts) { lo = [Math.min(lo[0], q[0]), Math.min(lo[1], q[1])]; hi = [Math.max(hi[0], q[0]), Math.max(hi[1], q[1])]; }
      const margin = 40, sc0 = Math.min((W - 2 * margin) / Math.max(0.5, hi[0] - lo[0]), (H - 2 * margin) / Math.max(0.5, hi[1] - lo[1])), sc = Math.min(sc0, 120) * zoom;
      const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2;
      const sx = (x) => W / 2 + (x - cx) * sc + pan[0], sy = (y) => H / 2 - (y - cy) * sc + pan[1];
      draw.map = { sx: sx, sy: sy, sc: sc, cx: cx, cy: cy };
      // far parts first
      items.sort((a, b) => Math.max.apply(null, a.pts.map((q) => q[2])) - Math.max.apply(null, b.pts.map((q) => q[2])));
      const sel = S().sel;
      for (const it of items) {
        const poly = hull(it.pts.map((q) => [sx(q[0]), sy(q[1])]));
        const d = B.def(it.p.key), col = (d && COLORS[d.c]) || '#999';
        ctx.beginPath(); poly.forEach((q, k) => (k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath();
        ctx.globalAlpha = it.i === sel ? 0.95 : 0.7; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1;
        ctx.lineWidth = it.i === sel ? 3 : it.i === hover ? 2 : 1; ctx.strokeStyle = it.i === sel ? '#ffffff' : (dark ? '#0d1117' : '#33414f'); ctx.stroke();
        if (it.i === sel) { ctx.lineWidth = 1.5; ctx.strokeStyle = '#d33'; ctx.stroke(); }
        lastDraw.push({ i: it.i, poly: poly });
      }
      // free nodes of the selected part
      if (sel >= 0 && doc.parts[sel]) {
        const P = doc.parts[sel], d = B.def(P.key);
        ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
        for (const n of B.freeNodes(doc, sel)) {
          const w = B.worldNode(P, d, n), q = pr(w.pos), x = sx(q[0]), y = sy(q[1]);
          ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fillStyle = '#00c853'; ctx.fill(); ctx.strokeStyle = '#003d1a'; ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = dark ? '#d0ffd8' : '#064'; ctx.fillText(n[0], x + 6, y - 5);
        }
      }
      // markers
      const over = S().over;
      const mark = (pos, color, label, shape) => {
        const q = pr(pos), x = sx(q[0]), y = sy(q[1]);
        ctx.beginPath();
        if (shape === 'sq') ctx.rect(x - 6, y - 6, 12, 12); else if (shape === 'tri') { ctx.moveTo(x, y - 8); ctx.lineTo(x + 7, y + 6); ctx.lineTo(x - 7, y + 6); ctx.closePath(); } else ctx.arc(x, y, 7, 0, 7);
        ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#000'; ctx.stroke();
        ctx.fillStyle = dark ? '#fff' : '#000'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(label, x + 10, y + 4);
      };
      if (an && an.ok) {
        const f = an.axes.f;
        if (over.com) mark(an.com, '#ffe14a', 'CoM', 'o');
        if (over.col && an.aero.pitchMargin !== null && isFinite(an.aero.pitchMargin)) mark(B.sub(an.com, B.mul(f, an.aero.pitchMargin)), '#4aa8ff', 'CoL', 'sq');
        if (over.cot && an.thrustMag > 0) {
          // where the engines' thrust acts: thrust-weighted engine position
          let w = 0, c = [0, 0, 0];
          for (const en of an.model.engines) { const m = en.modes.air.m || en.modes.own.m, t = (m ? m.thrust : 0) * en.pct; w += t; c = B.add(c, B.mul(en.e.pos, t)); }
          if (w > 0) mark(B.mul(c, 1 / w), '#ff5d5d', 'CoT', 'tri');
        }
      }
      // ground line for planes and a scale bar
      ctx.fillStyle = dark ? '#9aa4b2' : '#556'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(f1(1 / sc * 100) + ' m per 100 px', W - 10, H - 8);
    }
    function pick(ev) {
      const r = canvas.getBoundingClientRect(), x = ((ev.clientX - r.left) / r.width) * canvas.width, y = ((ev.clientY - r.top) / r.height) * canvas.height;
      for (let k = lastDraw.length - 1; k >= 0; k--) if (inside(lastDraw[k].poly, x, y)) return lastDraw[k].i;
      return -1;
    }
    canvas.addEventListener('mousedown', (ev) => { dragging = { x: ev.clientX, y: ev.clientY, moved: false }; });
    window.addEventListener('mouseup', (ev) => {
      if (!dragging) return;
      const d = dragging; dragging = null;
      if (!d.moved && ev.target === canvas) { S().sel = pick(ev); App.saveState(); render(); }
    });
    canvas.addEventListener('mousemove', (ev) => {
      if (dragging) {
        const k = canvas.width / canvas.getBoundingClientRect().width;
        const dx = (ev.clientX - dragging.x) * k, dy = (ev.clientY - dragging.y) * k;
        if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
        if (dragging.moved) { pan = [pan[0] + dx, pan[1] + dy]; dragging.x = ev.clientX; dragging.y = ev.clientY; draw(); }
      } else { const n = pick(ev); if (n !== hover) { hover = n; draw(); canvas.title = n >= 0 ? (B.def(doc.parts[n].key) || {}).t || '' : ''; } }
    });
    canvas.addEventListener('wheel', (ev) => { ev.preventDefault(); zoom = Math.max(0.2, Math.min(8, zoom * (ev.deltaY < 0 ? 1.15 : 1 / 1.15))); draw(); }, { passive: false });

    // ---- small controls ---------------------------------------------------------------------------------------------------------------------------------------------
    const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
    const num = (value, onChange, o) => {
      const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: (o && o.step) || 'any', size: (o && o.size) || 5, 'aria-label': (o && o.label) || 'number' });
      if (o && o.min !== undefined) i.min = o.min; if (o && o.max !== undefined) i.max = o.max;
      i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); });
      return i;
    };
    const select = (options, value, onChange, label) => {
      const s = h('select', { 'aria-label': label }, options.map((o) => h('option', { value: String(o[0]), text: o[1] })));
      s.value = String(value);
      s.addEventListener('change', () => onChange(s.value));
      return s;
    };
    const btn = (text, fn, cls) => h('button', { class: 'btn' + (cls ? ' ' + cls : ''), type: 'button', onclick: fn }, text);
    const say = (t) => { status = t; render(); };

    // ---- the palette ----------------------------------------------------------------------------------------------------------------------------------------------------
    function palette() {
      const s = S(), pal = s.pal;
      const cats = ORDER.filter((c) => Object.values(B.parts).some((p) => p.c === c));
      const q = pal.q.trim().toLowerCase();
      let list = Object.keys(B.parts).filter((k) => B.parts[k].c === pal.cat && !B.parts[k].dep && (!q || (B.parts[k].t + ' ' + B.parts[k].id).toLowerCase().indexOf(q) >= 0));
      if (q) list = Object.keys(B.parts).filter((k) => !B.parts[k].dep && B.parts[k].c !== 'none' && B.parts[k].c !== 'Cargo' && (B.parts[k].t + ' ' + B.parts[k].id).toLowerCase().indexOf(q) >= 0);
      list.sort((a, b) => B.parts[a].t.localeCompare(B.parts[b].t));
      const search = h('input', { type: 'text', value: pal.q, placeholder: 'Search parts…', 'aria-label': 'Search parts', size: 16 });
      search.addEventListener('input', () => { pal.q = search.value; renderPaletteList(); });
      const box = h('div', { class: 'bld-list' });
      function renderPaletteList() {
        const qq = pal.q.trim().toLowerCase();
        let l = Object.keys(B.parts).filter((k) => B.parts[k].c === pal.cat && !B.parts[k].dep);
        if (qq) l = Object.keys(B.parts).filter((k) => !B.parts[k].dep && B.parts[k].c !== 'none' && B.parts[k].c !== 'Cargo' && (B.parts[k].t + ' ' + B.parts[k].id).toLowerCase().indexOf(qq) >= 0);
        l.sort((a, b) => B.parts[a].t.localeCompare(B.parts[b].t));
        box.replaceChildren(...l.map((k) => {
          const d = B.parts[k];
          return h('button', { type: 'button', class: 'bld-part' + (pal.sel === k ? ' on' : ''), title: d.id + ' · ' + d.m + ' t · ' + d.$ + ' funds', onclick: () => { pal.sel = k; App.saveState(); render(); } },
            h('span', { class: 'sw', style: 'background:' + (COLORS[d.c] || '#999') }), h('span', { class: 'nm', text: d.t }), h('span', { class: 'sm', text: f2(d.m) + ' t · ' + f0(d.$) }));
        }));
      }
      renderPaletteList();
      return h('div', { class: 'card bld-pal' }, h('h3', { text: 'Parts' }),
        h('div', { class: 'bld-cats' }, cats.map((c) => h('button', { type: 'button', class: 'chip' + (pal.cat === c && !pal.q ? ' on' : ''), onclick: () => { pal.cat = c; pal.q = ''; App.saveState(); render(); } }, LABEL[c] || c))),
        search, box);
    }

    // ---- placing ------------------------------------------------------------------------------------------------------------------------------------------------------------
    function placeCard() {
      const s = S(), pal = s.pal, pl = s.place;
      const key = pal.sel, d = key ? B.def(key) : null;
      if (!d) return h('div', { class: 'card' }, h('h3', { text: 'Add a part' }), h('p', { class: 'hint', text: 'Choose a part from the list.' }));
      const empty = !doc.parts.length;
      const parent = !empty ? (s.sel >= 0 && doc.parts[s.sel] ? s.sel : 0) : -1;
      const free = parent >= 0 ? B.freeNodes(doc, parent) : [];
      const canStack = !empty && free.length > 0 && !!(d.n && d.n.length), canSrf = !empty && !!d.a;
      if (!canStack && pl.mode === 'stack') pl.mode = 'srf';
      if (!canSrf && pl.mode === 'srf' && canStack) pl.mode = 'stack';
      const modeSel = select([['stack', 'On a stack node'], ['srf', 'On the surface']], pl.mode, (v) => { pl.mode = v; App.saveState(); render(); }, 'Attach mode');
      const rows = [h('div', { class: 'bld-sub', text: d.t })];
      if (empty) rows.push(h('p', { class: 'hint', text: 'This will be the first part (the root): everything else hangs from it.' }));
      else {
        rows.push(h('p', { class: 'hint', text: 'Attach to: ' + (B.def(doc.parts[parent].key).t) + (s.sel >= 0 ? '' : ' (nothing selected: the root)') }));
        rows.push(h('div', { class: 'row' }, field('How', modeSel)));
        if (pl.mode === 'stack' && canStack) {
          const cn = (d.n || []).map((n) => [n[0], n[0]]);
          rows.push(h('div', { class: 'row' },
            field('Parent node', select(free.map((n) => [n[0], n[0]]), free.some((n) => n[0] === pl.node) ? pl.node : free[0][0], (v) => { pl.node = v; App.saveState(); }, 'Parent node')),
            field('This part\'s node', select([['', 'automatic']].concat(cn), pl.cnode, (v) => { pl.cnode = v; App.saveState(); }, 'Own node')),
            field('Roll °', num(pl.roll, (v) => { pl.roll = v || 0; App.saveState(); }, { size: 4, label: 'Roll' })),
            field('Copies round the axis', num(pl.count, (v) => { pl.count = Math.max(1, Math.round(v || 1)); App.saveState(); }, { size: 3, label: 'Copies', min: 1 }))));
        } else if (canSrf) {
          if (doc.type === 'SPH') rows.push(h('div', { class: 'row' }, h('span', { class: 'hint', text: 'Round a fuselage: ' }),
            [['Right', 0], ['Below', 90], ['Left', 180], ['Above', 270]].map(([t, a2]) => h('button', { type: 'button', class: 'chip' + (Math.round(pl.angle) % 360 === a2 ? ' on' : ''), onclick: () => { pl.angle = a2; App.saveState(); render(); } }, t))));
          rows.push(h('div', { class: 'row' },
            field('Round the part °', num(pl.angle, (v) => { pl.angle = v || 0; App.saveState(); }, { size: 4, label: 'Angle' })),
            field('Height m', num(pl.height, (v) => { pl.height = v || 0; App.saveState(); }, { size: 4, label: 'Height' })),
            field('Spin °', num(pl.spin, (v) => { pl.spin = v || 0; App.saveState(); }, { size: 4, label: 'Spin' })),
            field('Copies', num(pl.count, (v) => { pl.count = Math.max(1, Math.round(v || 1)); App.saveState(); }, { size: 3, label: 'Copies', min: 1 })),
            field('Where', select([['', 'on the side'], ['top', 'on the top face'], ['bottom', 'on the bottom face']], pl.face, (v) => { pl.face = v; App.saveState(); }, 'Face'))));
        } else rows.push(h('p', { class: 'status bad', text: 'This part cannot attach there: no free stack node on the selected part and no surface node on this one.' }));
        if (doc.type === 'SPH') rows.push(h('label', { class: 'chk' }, (() => { const c = h('input', { type: 'checkbox', checked: !!pl.mirror }); c.addEventListener('change', () => { pl.mirror = c.checked; App.saveState(); }); return c; })(), ' Mirror it to the other side (wings, gear, tail)'));
      }
      rows.push(btn(empty ? 'Start with this part' : 'Add', () => place(), 'primary'));
      return h('div', { class: 'card' }, h('h3', { text: 'Add a part' }), rows);
    }
    function place() {
      const s = S(), pal = s.pal, pl = s.place, key = pal.sel;
      try {
        let ids;
        if (!doc.parts.length) { ids = [B.addRoot(doc, key)]; }
        else {
          const parent = s.sel >= 0 && doc.parts[s.sel] ? s.sel : 0, d = B.def(key), free = B.freeNodes(doc, parent);
          if (pl.mode === 'stack' && d.n && d.n.length && free.length) {
            const node = free.some((n) => n[0] === pl.node) ? pl.node : undefined;
            ids = pl.count > 1 ? B.addStackRadial(doc, parent, key, { node: node, cnode: pl.cnode || undefined, roll: pl.roll, count: pl.count }) : [B.addStack(doc, parent, key, { node: node, cnode: pl.cnode || undefined, roll: pl.roll })];
          } else ids = B.addSurface(doc, parent, key, { angle: pl.angle, height: pl.height, spin: pl.spin, count: pl.count, face: pl.face || undefined });
          if (pl.mirror && doc.type === 'SPH') ids = ids.concat(ids.map((i) => B.addMirror(doc, i)));
        }
        s.sel = ids[ids.length - 1];
        status = '';
        changed();
      } catch (e) { say(e.message); }
    }

    // ---- the selected part ------------------------------------------------------------------------------------------------------------------------------------------
    function inspector() {
      const i = S().sel, P = doc.parts[i];
      if (!P) return h('div', { class: 'card' }, h('h3', { text: 'Selected part' }), h('p', { class: 'hint', text: 'Click a part in the picture or the list.' }));
      const d = B.def(P.key) || { t: P.name, m: 0, $: 0, c: '?' };
      const rows = [h('div', { class: 'bld-sub', text: d.t }), h('p', { class: 'hint', text: P.name + (P.parent >= 0 ? ' · on ' + (B.def(doc.parts[P.parent].key) || { t: doc.parts[P.parent].name }).t : ' · root') + (P.att ? ' · ' + (P.att.kind === 'stack' ? 'stack ' + (P.att.node || '?') + ' → ' + (P.att.pnode || '?') : 'surface') : '') })];
      const tools = [];
      tools.push(btn('Remove' + (B.childrenOf(doc, i).length ? ' with what hangs on it' : ''), () => { B.remove(doc, i); S().sel = -1; changed(); }));
      if (P.att && P.att.kind === 'stack') tools.push(btn('Roll 90°', () => { const par = doc.parts[P.parent], pn = B.nodeOf(B.def(par.key), P.att.pnode); if (!pn) return; const w = B.worldNode(par, B.def(par.key), pn); B.rotateAbout(doc, i, w.pos, w.dir, 90); changed(); }));
      if (P.att && P.att.kind === 'srf') tools.push(btn('Spin 90°', () => { const n = B.qrot(P.rot, [B.def(P.key).a[3], B.def(P.key).a[4], B.def(P.key).a[5]]); const a = B.def(P.key).a; const w = B.add(P.pos, B.qrot(P.rot, B.mv(P, [a[0], a[1], a[2]]))); B.rotateAbout(doc, i, w, n, 90); changed(); }));
      if (doc.type === 'SPH') tools.push(btn('Mirror it', () => { S().sel = B.addMirror(doc, i); changed(); }));
      rows.push(h('div', { class: 'row' }, tools));
      // tank contents
      const res = Object.keys(P.res).filter((r) => P.res[r][1] > 0);
      for (const r of res) {
        const sl = h('input', { type: 'range', min: 0, max: P.res[r][1], step: Math.max(0.01, P.res[r][1] / 200), value: P.res[r][0], 'aria-label': r + ' amount' });
        const lab = h('span', { text: r + ': ' + f1(P.res[r][0]) + ' / ' + f1(P.res[r][1]) });
        sl.addEventListener('input', () => { P.res[r][0] = parseFloat(sl.value); lab.textContent = r + ': ' + f1(P.res[r][0]) + ' / ' + f1(P.res[r][1]); });
        sl.addEventListener('change', () => changed(true));
        rows.push(h('div', { class: 'bld-sl' }, lab, sl));
      }
      // engine thrust limiter
      if (C.isEngine(d)) {
        const mod = P.modules.find((m) => m.vals.some((v) => v[0] === 'name' && /^ModuleEngines/.test(v[1])));
        const cur = mod && mod.vals.find((v) => v[0] === 'thrustPercentage');
        const sl = h('input', { type: 'range', min: 0, max: 100, step: 0.5, value: cur ? parseFloat(cur[1]) : 100, 'aria-label': 'Thrust limiter' });
        const lab = h('span', { text: 'Thrust limiter: ' + f1(cur ? parseFloat(cur[1]) : 100) + ' %' });
        sl.addEventListener('input', () => { lab.textContent = 'Thrust limiter: ' + f1(parseFloat(sl.value)) + ' %'; });
        sl.addEventListener('change', () => { if (!mod) return; const v = mod.vals.find((q) => q[0] === 'thrustPercentage'); if (v) v[1] = sl.value; else mod.vals.push(['thrustPercentage', sl.value]); changed(true); });
        rows.push(h('div', { class: 'bld-sl' }, lab, sl));
      }
      // stage
      rows.push(h('div', { class: 'row' }, field('Stage (higher goes first)', num(P.sqor >= 0 ? P.sqor : '', (v) => { if (v === null) { P.sqor = -1; P.istg = -1; } else { P.sqor = Math.max(0, Math.round(v)); P.istg = P.sqor; } changed(true); }, { size: 4, label: 'Stage' })),
        h('span', { class: 'hint', text: 'Auto-staging is ' + (S().auto ? 'on: it rewrites the stages after every change.' : 'off: the stages are yours.') })));
      return h('div', { class: 'card' }, h('h3', { text: 'Selected part' }), rows);
    }
    function tree() {
      const rows = [];
      const walk = (i, depth) => {
        const P = doc.parts[i], d = B.def(P.key) || { t: P.name };
        rows.push(h('button', { type: 'button', class: 'bld-node' + (S().sel === i ? ' on' : ''), style: 'padding-left:' + (6 + depth * 12) + 'px', onclick: () => { S().sel = i; App.saveState(); render(); } },
          h('span', { text: d.t }), P.sym.length ? h('span', { class: 'sm', text: ' ×' + (P.sym.length + 1) }) : null));
        for (const c of B.childrenOf(doc, i)) walk(c, depth + 1);
      };
      if (doc.parts.length) walk(0, 0);
      return h('details', { class: 'card' }, h('summary', { text: 'Parts list (' + doc.parts.length + ')' }), h('div', { class: 'bld-tree' }, rows));
    }

    // ---- the analysis -----------------------------------------------------------------------------------------------------------------------------------------------------
    function analysis() {
      if (!doc.parts.length || !an) return h('div', { class: 'card' }, h('h3', { text: 'Analysis' }), h('p', { class: 'hint', text: 'It appears as soon as there are parts.' }));
      const a = an.aero || {};
      const rows = [
        ['Mass', f2(an.mass) + ' t (dry ' + f2(an.dryMass) + ')'], ['Price', f0(an.cost) + ' funds'], ['Parts', String(an.parts) + (an.crew ? ' · crew ' + an.crew : '')],
        [doc.type === 'SPH' ? 'Delta-v in a vacuum (engines as rockets)' : 'Delta-v in a vacuum', f0(an.dv) + ' m/s'], ['Delta-v at sea level', f0(an.dvAsl) + ' m/s'],
        [an.here ? 'Delta-v here (' + an.here.body + ', ' + (an.here.alt >= 1000 ? f1(an.here.alt / 1000) + ' km' : f0(an.here.alt) + ' m') + ', ' + f2(an.here.pressure) + ' atm)' : 'Delta-v here', f0(an.dvHere) + ' m/s'], ['Thrust-to-weight', f2(an.twr) + ' · ' + f0(an.thrust) + ' kN at sea level'],
        ['Centre of mass', f2(an.cmAlong) + ' m from the tail of ' + f1(an.length) + ' m'],
      ];
      if (a.pitchMargin !== null && a.pitchMargin !== undefined) rows.push(['Stability (pitch)', (a.pitchStable ? 'stable, ' : 'UNSTABLE, ') + f2(Math.abs(a.pitchMargin)) + ' m ' + (a.pitchMargin >= 0 ? 'behind' : 'ahead of') + ' the centre of mass']);
      if (a.yawMargin !== null && a.yawMargin !== undefined) rows.push(['Stability (yaw)', (a.yawStable ? 'stable, ' : 'UNSTABLE, ') + f2(Math.abs(a.yawMargin)) + ' m ' + (a.yawMargin >= 0 ? 'behind' : 'ahead of') + ' the centre of mass']);
      rows.push(['Drag at ' + a.V + ' m/s', f2(a.drag) + ' kN · turns it ' + (Math.abs(a.yaw) < 0.005 ? 'not at all' : f2(Math.abs(a.yaw)) + ' kN m to the ' + (a.yaw > 0 ? 'right' : 'left')) + (Math.abs(a.roll) > 0.005 ? ' · rolls ' + f2(Math.abs(a.roll)) + ' kN m' : '')]);
      if (an.thrustOffAxis) rows.push(['Thrust line', an.thrustOffAxis.arm < 0.005 ? 'through the centre of mass' : f1(an.thrustOffAxis.arm * 100) + ' cm off it (' + f1(an.thrustOffAxis.angle) + '°)']);
      if (an.plane) {
        const pl = an.plane;
        rows.push(['Stall speed', pl.stall ? f0(pl.stall) + ' m/s (level flight, full tanks, sea level)' : 'it cannot hold level flight']);
        if (pl.vmax) rows.push(['Top speed', f0(pl.vmax) + ' m/s at sea level']);
        rows.push(['Take-off', pl.takeoff ? f0(pl.takeoff.distance) + ' m run, off the ground at ' + f0(pl.takeoff.speed) + ' m/s' : (pl.stall ? 'never leaves the ground' : '–')]);
        if (pl.glide) rows.push(['Glide', 'lift-to-drag ' + f1(pl.glide) + (pl.sink ? ', sinking ' + f1(pl.sink) + ' m/s at the best speed' : '')]);
        if (pl.stability && pl.stability.margin !== null && pl.stability.margin !== undefined) rows.push(['Stability in flight', (pl.stability.stable ? 'stable, ' : 'UNSTABLE, ') + f2(Math.abs(pl.stability.margin)) + ' m ' + (pl.stability.margin >= 0 ? 'behind' : 'ahead of') + ' the centre of mass']);
        if (pl.wheels) rows.push(['Wheels', pl.wheels + (pl.gearOk ? ', centre of mass between them' : ', centre of mass outside them')]);
      }
      const speed = num(S().speed, (v) => { S().speed = v || 100; App.saveState(); refresh(); }, { size: 5, label: 'Speed for the air figures' });
      const worldSel = h('select', { 'aria-label': 'World for the delta-v and air figures' }, ((window.KSPData && window.KSPData.bodies) || []).filter((b) => !b.star).map((b) => h('option', { value: b.id, text: b.name || b.id })));
      worldSel.value = S().body || 'Kerbin';
      worldSel.addEventListener('change', () => { S().body = worldSel.value; App.saveState(); refresh(); });
      const alt = num(S().alt, (v) => { S().alt = v || 0; App.saveState(); refresh(); }, { size: 6, label: 'Altitude for the air figures' });
      const issueEls = issues.map((it) => h('li', { class: 'bld-issue ' + it.severity }, h('span', { text: (it.severity === 'error' ? 'Problem: ' : it.severity === 'warn' ? 'Check: ' : 'Note: ') + it.text }),
        it.fix ? btn(it.fix.label, () => { const r = it.fix.apply(doc); if (r && r.text) status = r.text; changed(); }) : null));
      return h('div', {},
        h('div', { class: 'card' }, h('h3', { text: 'Analysis' }), h('table', { class: 'bld-tab' }, h('tbody', {}, rows.map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] }))))),
          h('div', { class: 'row' }, field('World', worldSel), field('Air speed m/s', speed), field('Altitude m', alt)),
          h('p', { class: 'hint', text: 'The world, altitude and speed set the pressure and gravity: the delta-v "here" reads the Isp curve of each engine at that pressure, as the readout in the game does, and the thrust-to-weight uses the gravity of the chosen world. Air figures are at zero angle of attack. Fuel is as set on the tanks.' })),
        h('div', { class: 'card' }, h('h3', { text: issues.filter((x) => x.severity !== 'info').length ? 'What to look at' : 'No problems found' }), issueEls.length ? h('ul', { class: 'bld-issues' }, issueEls) : h('p', { class: 'hint', text: 'Nothing the checks can see. They cover staging, command, thrust balance, stability, one-sided drag and fuel reach; not everything that can go wrong in flight.' })),
        optimiseCard(),
        h('div', { class: 'card' }, h('h3', { text: 'Stages' }), stageText.length ? h('ol', { class: 'bld-stages', reversed: true }, stageText.map((s) => h('li', { value: s.stage, text: 'Stage ' + s.stage + ': ' + s.text }))) : h('p', { class: 'hint', text: 'Nothing is staged yet.' }),
          an.stages && an.stages.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Stage', 'Vacuum', 'Sea level', 'Here', 'Isp here', 'Burn', 'Thrust/weight (here)', 'Mass'].map((t, k) => h('th', { class: k ? 'num' : '', text: t })))),
            h('tbody', {}, an.stages.filter((s) => s.dv > 0).map((s) => h('tr', {}, h('td', { text: String(s.stage) }), h('td', { class: 'num', text: f0(s.dv) + ' m/s' }), h('td', { class: 'num', text: f0(s.dvAsl) + ' m/s' }), h('td', { class: 'num', text: f0(s.dvHere || 0) + ' m/s' }), h('td', { class: 'num', text: s.ispHere ? f0(s.ispHere) + ' s' : '–' }), h('td', { class: 'num', text: s.time ? f0(s.time) + ' s' : '–' }), h('td', { class: 'num', text: f2(s.twrHere !== undefined ? s.twrHere : s.twr) }), h('td', { class: 'num', text: f2(s.m0) + ' → ' + f2(s.m1) + ' t' })))))) : null));
    }

    // ---- optimisers ----------------------------------------------------------------------------------------------------------------------------------------------------------
    function optimiseCard() {
      const s = S();
      const run = (fn) => { try { const r = fn(); status = r && r.text ? r.text : ''; changed(true); } catch (e) { say(e.message); } };
      const rows = [];
      if (doc.type === 'VAB') {
        rows.push(h('p', { class: 'hint', text: 'Carry only the fuel a delta-v needs (every tank filled to the same share, so the mixture stays right): less mass, less money, more thrust-to-weight. About 3,400 m/s reaches a low Kerbin orbit; the Maneuvers tab has the delta-v of every other trip.' }));
        rows.push(h('div', { class: 'row' }, field('Target delta-v (m/s)', num(s.target, (v) => { s.target = v === null ? 3400 : Math.max(0, v); App.saveState(); }, { size: 6, label: 'Target delta-v' })),
          btn('Trim fuel to the target', () => run(() => C.trimFuel(doc, s.target || 3400, { margin: s.margin || 0 }))), btn('Best fuel split (lightest)', () => run(() => C.optimizeFuel(doc, s.target || 3400, { margin: s.margin || 0 }))), btn('Best fuel split (cheapest)', () => run(() => C.optimizeFuel(doc, s.target || 3400, { objective: 'cost', margin: s.margin || 0 }))), btn('Fill every tank', () => run(() => C.fillTanks(doc)))));
        const mv = h('span', { class: 'hint', text: (s.margin || 0) + '%' });
        const msl = h('input', { type: 'range', min: 0, max: 50, step: 1, value: s.margin || 0, 'aria-label': 'Fuel margin' });
        msl.addEventListener('input', () => { s.margin = +msl.value; mv.textContent = s.margin + '%'; });
        msl.addEventListener('change', () => App.saveState());
        rows.push(h('div', { class: 'row' }, field('Margin for breathing room', msl), mv, h('span', { class: 'hint', text: 'Size the fuel for the target plus this much extra delta-v, so a rough ascent or a small mistake does not strand the craft.' })));
      } else {
        rows.push(h('p', { class: 'hint', text: 'A plane is steady in pitch when its centre of mass is a little ahead of the point where the lift acts. This slides the main wings along the fuselage (tail surfaces stay) until the margin is about 4% of the length.' }));
        rows.push(h('div', { class: 'row' }, btn('Balance the wings', () => run(() => C.balancePlane(doc))), btn('Fill every tank', () => run(() => C.fillTanks(doc)))));
      }
      rows.push(h('p', { class: 'hint', text: 'Each button changes the craft you see; the delta-v, mass and checks above follow at once. Nothing is saved to a file until you press Download.' }));
      return h('div', { class: 'card' }, h('h3', { text: 'Optimise' }), rows);
    }

    // ---- top bar -----------------------------------------------------------------------------------------------------------------------------------------------------------
    function bar() {
      const s = S();
      const file = h('input', { type: 'file', accept: '.craft,.txt', class: 'visually-hidden', 'aria-label': 'Craft file to open' });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        if (!f) return;
        f.text().then((t) => {
          try { doc = B.fromCraft(t); if (!doc.parts.length) throw new Error('That file has no parts'); s.sel = -1; zoom = 1; pan = [0, 0]; status = 'Opened ' + doc.name + ' (' + doc.parts.length + ' parts).' + (doc.warnings.length ? ' ' + doc.warnings.join(' ') : ''); changed(true); }
          catch (e) { say('Could not read that craft: ' + e.message); }
        });
        file.value = '';
      });
      const nameIn = h('input', { type: 'text', value: doc.name, size: 24, 'aria-label': 'Craft name' });
      nameIn.addEventListener('change', () => { doc.name = nameIn.value.trim() || 'New craft'; changed(true); });
      const viewBtn = (v, t) => h('button', { type: 'button', class: 'chip' + (s.view === v ? ' on' : ''), onclick: () => { s.view = v; zoom = 1; pan = [0, 0]; App.saveState(); render(); } }, t);
      const ov = (k, t) => h('label', { class: 'chk' }, (() => { const c = h('input', { type: 'checkbox', checked: !!s.over[k] }); c.addEventListener('change', () => { s.over[k] = c.checked; App.saveState(); draw(); }); return c; })(), ' ' + t);
      const autoBox = (() => { const c = h('input', { type: 'checkbox', checked: !!s.auto }); c.addEventListener('change', () => { s.auto = c.checked; App.saveState(); if (c.checked) changed(); }); return c; })();
      return h('div', { class: 'card bld-bar' },
        h('div', { class: 'row' },
          field('Craft', nameIn),
          field('Hangar', select([['VAB', 'VAB (rocket)'], ['SPH', 'SPH (plane)']], doc.type, (v) => { if (doc.parts.length && !confirm('Start a new, empty craft in the ' + v + '?')) { render(); return; } doc = B.newDoc({ type: v, name: doc.name }); s.sel = -1; changed(true); }, 'Hangar')),
          btn('Undo', undo, hist.undo.length ? '' : 'disabled-look'), btn('Redo', redo, hist.redo.length ? '' : 'disabled-look'),
          btn('New', () => { if (!doc.parts.length || confirm('Throw away this craft and start a new one?')) { doc = B.newDoc({ type: doc.type }); s.sel = -1; zoom = 1; pan = [0, 0]; changed(true); } }),
          btn('Open .craft…', () => file.click()), file,
          btn('Download .craft', () => {
            if (!doc.parts.length) { say('There is nothing to save yet.'); return; }
            const text = B.serialize(doc);
            const bad = C.validateFile(text).filter((x) => x.severity === 'error');
            if (bad.length && !confirm('The loader check found ' + bad.length + ' problem(s): ' + bad.slice(0, 3).map((x) => x.text).join(' ') + ' Save anyway?')) return;
            const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
            const a = h('a', { href: url, download: doc.name.replace(/[^\w .-]+/g, '_') + '.craft' });
            document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
          }, 'primary'),
          btn('Stage it', () => { C.autoStage(doc); changed(true); }),
          h('label', { class: 'chk' }, autoBox, ' keep staging up to date')),
        h('div', { class: 'row' }, viewBtn('side', 'Side'), viewBtn('front', 'Front'), viewBtn('top', 'Top'), ov('com', 'centre of mass'), ov('col', 'centre of lift'), ov('cot', 'centre of thrust'),
          btn('Reset view', () => { zoom = 1; pan = [0, 0]; draw(); })),
        status ? h('p', { class: 'status ok', text: status }) : null);
    }

    function render() {
      const s = S();
      if (s.sel >= doc.parts.length) s.sel = -1;
      canvas.width = Math.max(420, Math.min(900, (out.clientWidth || 900) - 20));
      out.replaceChildren(
        bar(),
        h('div', { class: 'bld-grid' },
          h('div', { class: 'bld-left' }, palette(), placeCard()),
          h('div', { class: 'bld-mid' }, h('div', { class: 'card' }, canvas, h('p', { class: 'hint', text: 'Boxes are the sizes of the parts, not the game\'s models. Click a part to select it; drag to pan; wheel to zoom. Green dots are free attach nodes of the selected part.' })), inspector(), tree()),
          h('div', { class: 'bld-right' }, analysis())));
      draw();
    }
    load();
    refresh();
    render();
    return { update: () => { load(); refresh(); } };
  }

  App.registerTab('builder', 'Builder', build, 'antennas');
})();
