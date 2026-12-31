// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPBuilderCheck: staging, live analysis and automatic fixes for a craft document (js/builder.js). Pure logic, no DOM access.
 *
 * autoStage    puts engines, decouplers and parachutes into stages the way a careful player does (see its comment), and fills the fields the game saves with them.
 * analyze      writes the document as a craft file, reads it with the same code that reads an imported craft, and reports mass, price, delta-v per stage, thrust-to-weight,
 *              the centre of mass, how the air pushes the craft sideways (drag that pulls it left or right), how stable it is (pitch and yaw), and how far the engines' thrust
 *              is off the centre of mass.
 * check        turns the numbers into a list of problems, each with a fix that changes the document when it can.
 * Everything uses the game rules already in js/craft.js, js/aero.js and js/flightsim.js; none of the thresholds below is the game's, they are the usual rules of thumb and say so. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./builder.js'), require('./craft.js'), require('./aero.js'), require('./career-data.js'));
  else root.KSPBuilderCheck = factory(root.KSPBuilder, root.KSPCraft, root.KSPAero, root.KSPCareerData);
})(typeof self !== 'undefined' ? self : this, function (B, Craft, Aero, CD) {
  'use strict';
  const GLOBAL = typeof self !== 'undefined' ? self : globalThis;   // the page's globals (the UMD `root` above is not visible in here)

  const f0 = (x) => Math.round(x).toLocaleString('en-US');
  const f2 = (x) => x.toFixed(2);
  const has = (d, name) => !!(d && d.mod && d.mod.indexOf(name) >= 0);
  const isEngine = (d) => has(d, 'ModuleEngines') || has(d, 'ModuleEnginesFX');
  const isDecoupler = (d) => has(d, 'ModuleDecouple') || has(d, 'ModuleAnchoredDecoupler');
  const isChute = (d) => has(d, 'ModuleParachute');
  const isClamp = (d) => has(d, 'LaunchClamp');
  const isHeatShield = (d) => has(d, 'ModuleAblator') && isDecoupler(d);

  // ---- staging --------------------------------------------------------------------------------------------------------------------------------------------------------------
  /** Fill istg / dstg / sidx / sqor / sepI for every part.
   *  Order of events, from the launch pad down to the last stage (the same shape as the game's own Kerbal X):
   *    1. every engine that has nothing hanging below it on its exhaust side lights;
   *    2. the separators whose far side holds no further separator fire, one group at a time (a group = the same part in one symmetry set, at the same depth), deepest first;
   *    3. engines that those separators uncovered light in the next stage (opts.merge puts them in the same stage as the separator, "hot staging");
   *    4. repeat until nothing is left to separate; launch clamps go right after the first ignition, parachutes still on the craft last.
   *  Parts that are not staged take the separation group of their nearest separator (their `istg` equals `sepI`), exactly as the game saves them. */
  function autoStage(doc, opts) {
    opts = opts || {};
    const P = doc.parts, n = P.length;
    const defs = P.map((p) => B.def(p.key));
    const kids = P.map((p, i) => B.childrenOf(doc, i));
    const below = P.map((p, i) => new Set(B.subtree(doc, i)));
    const staged = P.map(() => false), stageOf = P.map(() => -1);
    const dec = [], eng = [], chutes = [], clamps = [];
    P.forEach((p, i) => {
      const d = defs[i];
      if (!d) return;
      if (isDecoupler(d) && !isHeatShield(d)) dec.push(i);
      else if (isEngine(d)) eng.push(i);
      if (isChute(d)) chutes.push(i);
      if (isClamp(d)) clamps.push(i);
    });
    // separation motors (Sepratron) are not launch engines: they fire with the separator that drops them
    const sepM = eng.filter((e) => /^sepMotor/i.test(P[e].key));
    for (const e of sepM) eng.splice(eng.indexOf(e), 1);
    // depth = how many separators sit between the root and a part (separators on the path, not counting itself)
    const depth = new Array(n).fill(0);
    const calcDepth = (i, dd) => { depth[i] = dd; for (const c of kids[i]) calcDepth(c, dd + (dec.indexOf(i) >= 0 ? 1 : 0)); };
    if (n) calcDepth(0, 0);
    // engines: the separators on its exhaust side (descendants that lie in the direction the exhaust goes) must be gone before it lights
    const blockers = new Map();
    for (const e of eng) {
      const ex = B.mul(B.qrot(P[e].rot, [0, 1, 0]), -1);
      const sets = [];
      for (const j of below[e]) {
        if (j === e || dec.indexOf(j) < 0) continue;
        if (B.dot(B.sub(P[j].pos, P[e].pos), ex) > 0.05) sets.push(j);
      }
      blockers.set(e, sets);
    }
    const alive = new Set(P.map((p, i) => i)), fired = new Set(), lit = new Set();
    const steps = [];
    const readyEngines = () => eng.filter((e) => alive.has(e) && !lit.has(e) && blockers.get(e).every((d) => fired.has(d) || !alive.has(d)));
    const symKey = (i) => defs[i].id + '|' + depth[i] + '|' + (P[i].sym.length ? [P[i].uid].concat(P[i].sym).sort().join(',') : 'x');
    const groupKey = (i) => defs[i].id + '|' + depth[i];
    for (let guard = 0; guard < 60; guard++) {
      const step = { engines: [], seps: [], chutes: [], clamps: [] };
      const ready = readyEngines();
      if (ready.length) { step.engines = ready; for (const e of ready) lit.add(e); }
      if (!opts.merge && ready.length) { steps.push(step); }
      // separators: alive, with no alive separator on their far side
      const leaves = dec.filter((d) => alive.has(d) && !fired.has(d) && ![...below[d]].some((j) => j !== d && dec.indexOf(j) >= 0 && alive.has(j) && !fired.has(j)));
      let pick = [];
      if (leaves.length) {
        leaves.sort((a, b) => depth[b] - depth[a] || a - b);
        const first = leaves[0], gk = groupKey(first);
        // symmetric copies and the same part at the same depth fire together
        pick = leaves.filter((d) => groupKey(d) === gk);
        // only one symmetry family at a time when several radial sets of the same part exist (the game's Kerbal X does the same)
        const fam = new Set([symKey(first)]);
        pick = pick.filter((d) => fam.has(symKey(d)));
      }
      if (opts.merge || !ready.length) {
        const s2 = opts.merge ? step : { engines: [], seps: [], chutes: [], clamps: [] };
        if (pick.length) {
          s2.seps = pick;
          for (const m of sepM) if (!lit.has(m) && pick.some((d) => below[d].has(m))) { s2.engines.push(m); lit.add(m); }
          for (const d of pick) { fired.add(d); for (const j of below[d]) alive.delete(j); }
          if (opts.merge) { const more = readyEngines(); if (more.length) { s2.engines = s2.engines.concat(more); for (const e of more) lit.add(e); } }
        }
        if (s2.engines.length || s2.seps.length) steps.push(s2);
        if (!pick.length && !s2.engines.length) break;
      } else if (pick.length) {
        // separators come in a stage of their own after the ignition stage
        const s3 = { engines: [], seps: pick, chutes: [], clamps: [] };
        for (const m of sepM) if (!lit.has(m) && pick.some((d) => below[d].has(m))) { s3.engines.push(m); lit.add(m); }
        for (const d of pick) { fired.add(d); for (const j of below[d]) alive.delete(j); }
        steps.push(s3);
      }
      if (!pick.length && !ready.length) break;
      if (!pick.length && ready.length) { const more = readyEngines(); if (!more.length) break; }
    }
    // clamps after the first ignition, parachutes (still attached) at the end
    const liveChutes = chutes.filter((c) => alive.has(c));
    // clamps let go in the launch stage itself; fairings are jettisoned in a stage of their own before the last ignition (once the air is thin)
    if (clamps.length) { const at = steps.findIndex((s) => s.engines.length); if (at >= 0) steps[at].clamps = clamps; else steps.unshift({ engines: [], seps: [], chutes: [], clamps: clamps }); }
    const fairings = P.map((p, i) => i).filter((i) => has(defs[i], 'ModuleProceduralFairing') && alive.has(i));
    if (fairings.length) {
      let at = -1;
      steps.forEach((st, k) => { if (k > 0 && st.engines.length) at = k; });
      const fs = { engines: [], seps: [], chutes: [], clamps: [], fairings: fairings };
      if (at > 0) steps.splice(at, 0, fs); else steps.push(fs);
    }
    if (liveChutes.length) steps.push({ engines: [], seps: [], chutes: liveChutes, clamps: [] });
    const nSteps = steps.length;
    // numbers
    steps.forEach((s, k) => { const st = nSteps - 1 - k; for (const i of s.engines.concat(s.seps, s.chutes, s.clamps, s.fairings || [])) { staged[i] = true; stageOf[i] = st; } });
    P.forEach((p, i) => { p.istg = -1; p.sqor = -1; p.sidx = -1; p.sepI = -1; p.dstg = 0; });
    // separation group: the stage of the nearest staged separator on the way to the root (or itself)
    const sepOf = new Array(n).fill(-1);
    const walk = (i, cur, parentStage) => {
      if (staged[i] && dec.indexOf(i) >= 0) cur = stageOf[i];
      sepOf[i] = cur;
      // a part that is not staged is in its parent's stage (tanks under a decoupler take the decoupler's; a nose cone on a booster, the booster's)
      P[i].sepI = cur; P[i].istg = staged[i] ? stageOf[i] : parentStage; P[i].sqor = staged[i] ? stageOf[i] : -1;
      for (const c of kids[i]) walk(c, cur, P[i].istg);
    };
    if (n) walk(0, -1, -1);
    // default stage: parent + [parent separates] + [this one separates]
    const isDecAny = P.map((p, i) => isDecoupler(defs[i]));
    const walkD = (i, v) => { P[i].dstg = v; for (const c of kids[i]) walkD(c, v + (isDecAny[i] ? 1 : 0) + (isDecAny[c] ? 1 : 0)); };
    if (n) walkD(0, 0 + (isDecAny[0] ? 1 : 0));
    // index in stage: symmetry sets share one, in order of first appearance
    const next = {};
    const seen = new Map();
    P.forEach((p, i) => {
      if (!staged[i]) return;
      const key = p.istg + '|' + [p.uid].concat(p.sym).sort().join(',') + '|' + defs[i].id;
      const fam = [p.uid].concat(p.sym).sort()[0] + '|' + p.istg;
      if (!seen.has(fam)) { seen.set(fam, next[p.istg] || 0); next[p.istg] = (next[p.istg] || 0) + 1; }
      p.sidx = seen.get(fam);
    });
    return { stages: steps.map((s, k) => ({ stage: nSteps - 1 - k, engines: s.engines, separators: s.seps, chutes: s.chutes, clamps: s.clamps, fairings: s.fairings || [] })), count: nSteps };
  }

  /** One line per stage, for display: "Stage 3: ignite LV-T45 ×1; separate TT-38K ×2". */
  function describeStages(doc, st) {
    const name = (i) => (B.def(doc.parts[i].key) || { t: doc.parts[i].name }).t;
    const group = (list) => { const m = new Map(); for (const i of list) m.set(name(i), (m.get(name(i)) || 0) + 1); return Array.from(m).map(([k, v]) => k + (v > 1 ? ' ×' + v : '')).join(', '); };
    return st.stages.map((s) => {
      const parts = [];
      if (s.engines.length) parts.push('ignite ' + group(s.engines));
      if (s.clamps.length) parts.push('release ' + group(s.clamps));
      if (s.fairings && s.fairings.length) parts.push('jettison ' + group(s.fairings));
      if (s.separators.length) parts.push('separate ' + group(s.separators));
      if (s.chutes.length) parts.push('deploy ' + group(s.chutes));
      return { stage: s.stage, text: parts.join('; ') };
    });
  }

  // ---- analysis -------------------------------------------------------------------------------------------------------------------------------------------------------------
  const KERBIN = { id: 'Kerbin', gm: 3.5316e12, radius: 600000, atmo: 70000 };
  /** Retired parts (the catalogue's `dep` ones) that old crafts still use: teach Craft their mass, price and tank contents so mass and cost add up. Engines and decouplers are not
   *  registered (their staging data is not in the catalogue), so a craft with one still reports it as missing from the game data. */
  let retiredDone = false;
  function registerRetired() {
    if (retiredDone || !Craft.addParts) return;
    retiredDone = true;
    const map = {};
    for (const d of Object.values(B.parts)) {
      if (!d.dep || Craft.part(d.id)) continue;
      if ((d.mod || []).some((m) => /^ModuleEngines|^ModuleDecouple|^ModuleAnchoredDecoupler|^ModuleRCS/.test(m))) continue;
      map[d.id] = { id: d.id, title: d.t, cost: d.$, mass: d.m, tech: d.tech, cat: d.c, res: d.res, retired: 1 };
    }
    Craft.addParts(map);
  }

  /** Report on a document. opts: body ({id, gm, radius}), gravity, speed (m/s for the air figures, default 100), alt (m, default 0), fuel (0..1). */
  function analyze(doc, opts) {
    opts = opts || {};
    const out = { ok: false, parts: doc.parts.length, warnings: [] };
    if (!doc.parts.length) return out;
    const text = B.serialize(doc);
    let craft;
    registerRetired();
    try { craft = Craft.parseCraft(text); } catch (e) { out.error = e.message; return out; }
    const missing = craft.parts.filter((p) => !p.db).map((p) => p.name);
    if (missing.length) out.warnings.push('Parts missing from the game data: ' + Array.from(new Set(missing)).join(', '));
    const sum = Craft.summarize(craft);
    out.cost = sum.cost; out.mass = sum.mass; out.dryMass = sum.dryMass; out.fuelCost = sum.fuelCost;
    out.crew = craft.parts.reduce((t, p) => t + ((p.db && p.db.crew) || 0), 0);
    const body = opts.body || KERBIN, g = opts.gravity || (body.gm / (body.radius * body.radius));
    out.gravity = g;
    let st = null;
    // the game's delta-v readout shows the figure for where you are: the engines' Isp curves read at the ambient pressure (kPa -> atm)
    const atm = Math.max(0, Aero.env(body, opts.alt || 0).p) / 101.325;
    out.here = { body: body.id || body.name, alt: opts.alt || 0, pressure: atm, gravity: g };
    try { st = Craft.stages(craft, { gravity: g, pressure: atm }); } catch (e) { out.warnings.push('Delta-v could not be worked out: ' + e.message); }
    out.stages = st ? st.stages : [];
    out.dv = st ? st.dv : 0; out.dvAsl = st ? st.dvAsl : 0; out.dvHere = st ? st.dvHere : 0;
    const first = out.stages.find((s) => s.dv > 0 || s.thrust > 0);
    out.twr = first ? first.twr : 0;                        // at sea level of the body the gravity belongs to
    out.thrust = first ? first.thrustAsl : 0;
    // geometry and aerodynamics
    let model;
    const plane = doc.type === 'SPH';
    try { model = Aero.build(craft, plane ? { fuel: opts.fuel === undefined ? 1 : opts.fuel } : { mode: 'closed', fuel: opts.fuel === undefined ? 1 : opts.fuel }); } catch (e) { out.warnings.push('The aerodynamic model could not be built: ' + e.message); return finish(out, craft); }
    out.model = model;
    model.warnings.forEach((w) => out.warnings.push(w));
    const mp = Aero.ready(model, opts.fuel === undefined ? 1 : opts.fuel);
    out.com = mp.cm; out.axes = { f: model.f, r: model.r, u: model.u };
    const a = Aero.env(body, opts.alt || 0), V = opts.speed || 100;
    const cm = mp.cm, f = model.f, r = model.r, u = model.u;
    const at = (al, be) => Aero.aero(model, a, V, al, 0, cm, { beta: be || 0 });
    const r0 = at(0, 0);
    out.aero = { V: V, drag: r0.D, side: Aero.dot(r0.F, r), lift: Aero.dot(r0.F, u),
      yaw: Aero.dot(r0.Mv, u), roll: Aero.dot(r0.Mv, f), pitch: r0.Mpitch };
    // slopes: per degree of angle of attack and of sideslip
    const rp = at(1, 0), rm = at(-1, 0), yp = at(0, 1), ym = at(0, -1);
    const dMp = (rp.Mpitch - rm.Mpitch) / 2, dLp = (rp.L - rm.L) / 2;
    // the sideways force perpendicular to the airflow (the yaw-plane twin of lift), so drag turning with the flow does not count as a side force
    const shat = (be) => { const b = (be * Math.PI) / 180; return Aero.add(Aero.mul(r, Math.cos(b)), Aero.mul(f, -Math.sin(b))); };
    const dMy = (Aero.dot(yp.Mv, u) - Aero.dot(ym.Mv, u)) / 2, dFy = (Aero.dot(yp.F, shat(1)) - Aero.dot(ym.F, shat(-1))) / 2;
    out.aero.pitchSlope = dMp; out.aero.liftSlope = dLp; out.aero.yawSlope = dMy; out.aero.sideSlope = dFy;
    // centre of lift along the axis: where the extra normal force from an angle of attack acts. margin > 0: behind the centre of mass (stable)
    out.aero.pitchMargin = Math.abs(dLp) > 1e-9 ? -dMp / dLp : null;
    out.aero.yawMargin = Math.abs(dFy) > 1e-9 ? -dMy / dFy : null;           // wind from the right pushes it left (dFy < 0); a restoring moment turns the nose right (dMy > 0)
    out.aero.pitchStable = dMp < 0;
    out.aero.yawStable = dMy > 0;
    // lengths
    let lo = Infinity, hi = -Infinity;
    for (const e of model.parts) { const p = Aero.dot(e.pos, f); lo = Math.min(lo, p); hi = Math.max(hi, p); }
    out.length = Math.max(0.5, hi - lo);
    out.cmAlong = Aero.dot(cm, f) - lo;
    // thrust
    let T = [0, 0, 0], M = [0, 0, 0];
    // engine by engine from the model (full throttle, the engine's own thrust and direction)
    for (const en of model.engines) {
      const m = en.modes.air.m || en.modes.own.m;
      const fN = (m ? m.thrust : 0) * en.pct;
      const dir = en.dir, force = Aero.mul(dir, fN);
      T = Aero.add(T, force); M = Aero.add(M, Aero.cross(Aero.sub(en.e.pos, cm), force));
    }
    out.thrustTotal = Aero.mul(T, 1);
    const tmag = Aero.len ? Aero.len(T) : Math.sqrt(T[0] * T[0] + T[1] * T[1] + T[2] * T[2]);
    out.thrustMag = tmag;
    out.thrustMoment = M;
    out.thrustOffAxis = tmag > 1e-9 ? { pitch: Aero.dot(M, r), yaw: -Aero.dot(M, u), roll: Aero.dot(M, f), arm: len3(M) / tmag, angle: Math.atan2(len3(M) / tmag, out.length) * 180 / Math.PI } : null;
    if (plane) { try { out.plane = planeFigures(model, craft, body, opts, out); } catch (e) { out.warnings.push('The flight figures could not be worked out: ' + e.message); } }
    return finish(out, craft);
  }

  /** What a plane needs to know before the runway: stall and top speed, take-off run, glide, how stable it is in pitch, and where the wheels are relative to the centre of mass. */
  function planeFigures(model, craft, body, opts, out) {
    const fuel = opts.fuel === undefined ? 1 : opts.fuel;
    const sp = Aero.speeds(model, body, 0, { fuel: fuel });
    const res = { stall: sp && sp.stall, vmax: sp && sp.vmax, glide: sp && sp.glide ? sp.glide.ld : null, sink: sp && sp.glide ? sp.glide.sink : null };
    let to = null;
    try { to = Aero.takeoff(model, body, { fuel: fuel, alt: 70 }); } catch (e) { to = null; }
    res.takeoff = to ? { distance: to.distance, time: to.time, speed: to.vRotate } : null;
    if (sp && sp.stall) {
      try { const st = Aero.stability(model, body, 1000, Math.max(sp.stall * 1.4, 60), { fuel: fuel }); res.stability = st ? st.full : null; } catch (e) { res.stability = null; }
    }
    // wheels: where they stand along the fuselage relative to the centre of mass
    const f = model.f, cm = out.com, along = [];
    craft.parts.forEach((p, i) => { const fd = p.db && FD().parts[p.db.id]; if (fd && fd.wheel) along.push(Aero.dot(Aero.sub(model.parts.find((e) => e.i === i) ? model.parts.find((e) => e.i === i).pos : p.pos, cm), f)); });
    res.wheels = along.length;
    if (along.length) { res.gearFront = Math.max.apply(null, along); res.gearBack = Math.min.apply(null, along); res.gearOk = res.gearFront > -0.4 && res.gearBack < 0.4; }
    return res;
  }
  const FD = () => { try { return typeof module === 'object' && module.exports ? require('./flight-data.js') : GLOBAL.KSPFlightData; } catch (e) { return { parts: {} }; } };
  const len3 = (v) => Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  function finish(out, craft) { out.craft = craft; out.ok = true; return out; }

  // ---- problems and fixes -----------------------------------------------------------------------------------------------------------------------------------------------
  /** Rules of thumb (not the game's): thresholds in one place so the page can show them. */
  const LIMITS = { yawShare: 0.01, thrustArm: 0.05, thrustArmPlane: 0.15, minTwrLaunch: 1.1 };      // yawShare: the drag's turning moment over (drag x length); thrustArm: metres the thrust line may miss the centre of mass

  /** The problems in an analysis, worst first. Each: {id, severity ('error'|'warn'|'info'), text, fix?: {label, apply(doc)}}. */
  function check(doc, an, opts) {
    opts = opts || {};
    const list = [];
    const defs = doc.parts.map((p) => B.def(p.key));
    const add = (id, severity, text, fix) => list.push({ id: id, severity: severity, text: text, fix: fix || null });
    if (!doc.parts.length) return list;
    const unknown = doc.parts.filter((p) => p.unknown).map((p) => p.name);
    // items carried in inventories: more than the slots or the volume the part holds, or items that cannot be carried at all
    const inv = [];
    an.craft.parts.forEach((cp) => {
      const rec = cp.stored && cp.db ? FD().parts[cp.db.id.replace(/\./g, '_')] : null, cap = rec && rec.inv;
      if (!cap) return;
      const bad = cp.stored.items.filter((x) => x.vol !== null && x.vol < 0).map((x) => x.name);
      if (cp.stored.slots > cap.slots || cp.stored.vol > cap.vol || bad.length) inv.push((cp.db.title || cp.db.id) + ': ' + cp.stored.slots + ' of ' + cap.slots + ' slots, ' + Math.round(cp.stored.vol) + ' of ' + cap.vol + ' L' + (bad.length ? ', cannot be carried: ' + bad.join(', ') : ''));
    });
    if (inv.length) add('inventory', 'warn', 'An inventory holds more than it can: ' + inv.join('; ') + '.');
    const retired = Array.from(new Set(doc.parts.filter((p) => { const d = B.def(p.key); return d && d.dep; }).map((p) => B.def(p.key).t)));
    if (retired.length) add('retired', 'info', 'Retired parts (the game still loads them, but they are gone from the part lists): ' + retired.join(', ') + '.');
    if (unknown.length) add('unknown', 'warn', 'These parts are not in the game data and are kept as they are: ' + Array.from(new Set(unknown)).join(', ') + '.');
    const hasCommand = defs.some((d) => has(d, 'ModuleCommand'));
    if (!hasCommand) add('nocommand', 'error', 'There is no command part (a pod or a probe core): nothing can fly this.');
    const engines = defs.filter(isEngine).length;
    const staged = doc.parts.some((p, i) => isEngine(defs[i]) && p.istg >= 0);
    if (engines && !staged) add('nostage', 'warn', 'The engines are not in any stage, so pressing space will not light them.', { label: 'Stage it', apply: (d) => { autoStage(d); } });
    if (!an || !an.ok) return list;
    for (const w of an.warnings) if (!/missing from the game data/.test(w)) add('warn:' + w.slice(0, 24), 'info', w);
    const g = an.gravity;
    const type = doc.type;
    if (engines && an.twr < LIMITS.minTwrLaunch && type === 'VAB') add('twr', 'warn', 'Thrust-to-weight at launch is ' + an.twr.toFixed(2) + ' (the first stage must beat 1 to leave the pad; about ' + LIMITS.minTwrLaunch + '-2 is comfortable).');
    if (engines && an.dv < 1) add('nodv', 'warn', 'No stage has delta-v: the engines have no propellant they can reach.');
    // thrust off the centre of mass
    const off = an.thrustOffAxis;
    // a plane's engines sit above or below the centre of mass by design (the elevators trim that); only a sideways miss is a fault there
    const sph = type === 'SPH';
    const mag = off ? Math.hypot(off.pitch, off.yaw, off.roll) : 0;
    const armShown = off ? (sph ? (mag > 0 ? off.arm * Math.abs(off.yaw) / mag : 0) : off.arm) : 0;
    if (off && armShown > (sph ? LIMITS.thrustArmPlane : LIMITS.thrustArm)) {
      add('thrustoff', 'warn', 'The engines push ' + (armShown * 100).toFixed(0) + ' cm ' + (sph ? 'to the side of' : 'off') + ' the centre of mass (' + Math.abs(off.pitch).toFixed(1) + ' kN m pitch, ' + Math.abs(off.yaw).toFixed(1) + ' kN m yaw, ' + Math.abs(off.roll).toFixed(1) + ' roll): the craft will want to turn under power.',
        { label: 'Balance the engines with thrust limiters', apply: (d) => balanceThrust(d, opts) });
    }
    const a = an.aero;
    // stability: a rocket must have its centre of lift behind its centre of mass in both pitch and yaw
    if (type === 'VAB' && an.parts > 3) {
      if (a.pitchMargin !== null && !a.pitchStable) {
        add('unstable', 'warn', 'It is aerodynamically unstable in pitch: the centre of lift is ' + Math.abs(a.pitchMargin).toFixed(1) + ' m ahead of the centre of mass, so it tends to tumble in the air.',
          { label: 'Add tail fins', apply: (d) => addFins(d, opts) });
      } else if (a.yawMargin !== null && !a.yawStable) {
        add('unstableyaw', 'warn', 'It is stable in pitch but not in yaw: parts on one side put the centre of lift ahead of the centre of mass sideways.', { label: 'Add tail fins', apply: (d) => addFins(d, opts) });
      }
    }
    // the air turns it left or right: drag is bigger on one side than the other
    const lever = Math.max(0.5, an.length) * Math.max(1e-6, a.drag);
    if (a.drag > 1e-6 && Math.abs(a.yaw) / lever > LIMITS.yawShare) {
      add('sidedrag', 'warn', 'At ' + a.V + ' m/s the drag is bigger on its ' + (a.yaw > 0 ? 'right' : 'left') + ' side and turns the nose ' + (a.yaw > 0 ? 'right' : 'left') + ' with ' + Math.abs(a.yaw).toFixed(2) + ' kN m (' + (Math.abs(a.yaw) / lever * 100).toFixed(1) + '% of drag x length). Put the same on the other side, or mirror the parts.');
    }
    if (Math.abs(a.roll) > 0.3 * Math.max(1e-6, Math.abs(a.drag)) && an.length > 0) add('roll', 'info', 'The air rolls it (' + a.roll.toFixed(2) + ' kN m): wings, fins or panels are not symmetric about the axis.');
    // plane checks
    if (type === 'SPH') {
      const pl = an.plane;
      if (pl && pl.vmax === null && pl.takeoff === null) add('ground', 'info', 'This does not look like an aircraft: it cannot hold level flight or take off, so the flight checks are skipped (a rover or a glider with no engines looks like this).');
      else if (pl) {
        if (!pl.stall) add('noflight', 'warn', 'It cannot hold level flight at any speed I tried (too heavy for its wings, or not enough thrust).');
        else if (pl.stall > 70) add('fastStall', 'info', 'It stalls at ' + f0(pl.stall) + ' m/s: take-off and landing will be fast. More wing area (or less mass) lowers it.');
        if (pl.takeoff === null && pl.stall) add('notakeoff', 'warn', 'It never leaves the ground on the runway: the engines are too weak, or it cannot raise its nose.');
        else if (pl.takeoff && pl.takeoff.distance > 1800) add('longrun', 'warn', 'It needs ' + f0(pl.takeoff.distance) + ' m of runway (the KSC runway is about 2,500 m).');
        if (pl.stability && pl.stability.margin !== null && pl.stability.margin !== undefined && !pl.stability.stable) add('planeUnstable', 'warn', 'It is unstable in pitch in flight: the centre of mass is behind the point where the lift acts (' + f2(Math.abs(pl.stability.margin)) + ' m). Move weight forward, wings back, or add tail surface.',
          { label: 'Slide the main wings back', apply: (d) => balancePlane(d, opts) });
        else if (pl.stability && pl.stability.share !== null && pl.stability.share !== undefined && pl.stability.share > 0.35) add('planeSluggish', 'info', 'It is very stable (the centre of mass is far ahead of the lift): it will be hard to pull the nose up.');
        if (pl.wheels === 0) add('nogear', 'info', 'No landing gear: it can only launch as a glider, or from a ramp.');
        else if (pl.gearBack > 0.4) add('gear', 'warn', 'The centre of mass is about ' + f2(pl.gearBack) + ' m behind the rearmost wheel (measured to the wheel parts, so give or take 0.3 m): it will sit on its tail.');
        else if (pl.gearFront < -0.4) add('gear', 'warn', 'The centre of mass is about ' + f2(-pl.gearFront) + ' m ahead of the foremost wheel: it will tip onto its nose.');
      }
    }
    if (an.warnings.some((w) => /no air intake/.test(w))) add('nointake', 'warn', 'The jet engines have no air intake part.');
    list.sort((x, y) => ['error', 'warn', 'info'].indexOf(x.severity) - ['error', 'warn', 'info'].indexOf(y.severity));
    return list;
  }

  /** Tail fins: radial copies of a fin near the bottom of the lowest tank, as many as it takes for the pitch margin to be positive. Returns what it did. */
  function addFins(doc, opts) {
    opts = opts || {};
    const defs = doc.parts.map((p) => B.def(p.key));
    // the lowest part that fins can sit on: a round tank/fuselage with a surface to carry them, lowest along the axis (VAB: -y)
    let host = -1, low = Infinity;
    doc.parts.forEach((p, i) => { const d = defs[i]; if (d && d.c === 'FuelTank' && B.isRound(p.key) && p.pos[1] < low) { low = p.pos[1]; host = i; } });
    if (host < 0) doc.parts.forEach((p, i) => { if (B.isRound(p.key) && !isEngine(defs[i]) && p.pos[1] < low) { low = p.pos[1]; host = i; } });
    if (host < 0) return { done: false, text: 'Nowhere to put fins.' };
    const box = B.boxOf(doc.parts[host].key);
    const fin = (opts.fin && B.def(opts.fin)) ? opts.fin : 'basicFin';
    let added = 0;
    for (const count of [3, 4]) {
      for (let k = 0; k < 3; k++) {
        const ids = B.addSurface(doc, host, fin, { count: count, angle: 45, height: -box.s[1] / 2 + 0.25 });
        added += ids.length;
        const an = analyze(doc, opts);
        if (an.ok && an.aero.pitchStable) return { done: true, text: 'Added ' + added + ' fins.', fins: added };
        if (k < 2) { /* try a second ring a little higher */ }
      }
    }
    return { done: true, text: 'Added ' + added + ' fins (it may need more).', fins: added };
  }

  /** Thrust limiter on each engine so the engines' combined thrust passes through the centre of mass (a least-squares search over the limiters, keeping them 20-100%). Writes thrustPercentage. */
  function balanceThrust(doc, opts) {
    opts = opts || {};
    const an = analyze(doc, opts);
    if (!an.ok || !an.model) return { done: false, text: 'Cannot analyse.' };
    const model = an.model, cm = an.com;
    const eng = model.engines.map((en) => {
      const m = en.modes.air.m || en.modes.own.m, f = (m ? m.thrust : 0);
      const dir = en.dir, arm = Aero.sub(en.e.pos, cm);
      return { en: en, f: f, dir: dir, mom: Aero.cross(arm, dir), idx: en.e.i };
    }).filter((x) => x.f > 0);
    if (eng.length < 2) return { done: false, text: 'Needs two or more engines to balance.' };
    const x = eng.map(() => 1);
    const cost = (v) => {
      let M = [0, 0, 0];
      eng.forEach((e, i) => { M = Aero.add(M, Aero.mul(e.mom, e.f * v[i])); });
      return M[0] * M[0] + M[1] * M[1] + M[2] * M[2] - 0.0002 * eng.reduce((t, e, i) => t + e.f * v[i], 0);   // prefer more thrust when the torque is equal
    };
    let step = 0.25;
    for (let it = 0; it < 200 && step > 1e-4; it++) {
      let improved = false;
      for (let i = 0; i < x.length; i++) for (const s of [step, -step]) {
        const y = x.slice(); y[i] = Math.max(0.2, Math.min(1, y[i] + s));
        if (cost(y) < cost(x) - 1e-12) { x[i] = y[i]; improved = true; }
      }
      if (!improved) step /= 2;
    }
    let changed = 0;
    eng.forEach((e, i) => {
      const part = doc.parts[e.idx];
      const pct = Math.round(x[i] * 1000) / 10;
      const mod = part.modules.find((m) => m.vals.some((v) => v[0] === 'name' && /^ModuleEngines/.test(v[1])));
      if (!mod) return;
      const v = mod.vals.find((q) => q[0] === 'thrustPercentage');
      if (v) v[1] = String(pct); else mod.vals.push(['thrustPercentage', String(pct)]);
      part.thrust = pct; changed++;
    });
    return { done: changed > 0, text: 'Set thrust limiters on ' + changed + ' engines.', limiters: x };
  }

  // ---- optimisers ------------------------------------------------------------------------------------------------------------------------------------------------------------------------
  const FUELS = ['LiquidFuel', 'Oxidizer'];
  const tanksOf = (doc) => doc.parts.filter((p) => FUELS.some((r) => p.res[r] && p.res[r][1] > 0));

  /** Delta-v of the craft as it stands (Kerbin gravity, as `analyze`), without the air figures: cheap enough to call in a search. */
  function dvQuick(doc, opts) {
    const g = (opts && opts.gravity) || (KERBIN.gm / (KERBIN.radius * KERBIN.radius));
    const st = Craft.stages(Craft.parseCraft(B.serialize(doc)), { gravity: g });
    return st.dv;
  }

  /** Fill every tank with liquid fuel and oxidiser to the brim. */
  function fillTanks(doc) {
    let n = 0;
    for (const p of tanksOf(doc)) for (const r of FUELS) if (p.res[r]) { p.res[r][0] = p.res[r][1]; n++; }
    return { done: n > 0, text: n ? 'Every tank is full.' : 'No tanks to fill.' };
  }

  /** Carry only the fuel a target delta-v needs: every tank is filled to the same share (liquid fuel and oxidiser together, so the mixture stays right), the smallest share that still
   *  gives `target` m/s, found by bisection. Less fuel is less mass and less money, and a lighter rocket has more thrust-to-weight. Returns what it did, including the delta-v at full
   *  tanks when the target cannot be reached. */
  function trimFuel(doc, target0, opts) {
    const margin = Math.max(0, (opts && opts.margin) || 0), target = target0 * (1 + margin / 100), mtxt = margin ? ' (' + Math.round(target0) + ' m/s plus a ' + margin + '% margin)' : '';
    const tanks = tanksOf(doc);
    if (!tanks.length) return { done: false, text: 'No tanks to trim.' };
    const full = tanks.map((p) => FUELS.map((r) => (p.res[r] ? p.res[r][1] : 0)));
    const set = (f) => tanks.forEach((p, i) => FUELS.forEach((r, k) => { if (p.res[r]) p.res[r][0] = full[i][k] * f; }));
    set(1);
    const top = dvQuick(doc, opts);
    if (!(top >= target)) return { done: false, dv: top, text: 'Even with every tank full the stages give ' + Math.round(top) + ' m/s, short of ' + Math.round(target) + mtxt + ': it needs more fuel or a better engine, not less.' };
    let lo = 0, hi = 1;
    for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; set(mid); if (dvQuick(doc, opts) >= target) hi = mid; else lo = mid; }
    set(hi);
    return { done: true, fraction: hi, dv: dvQuick(doc, opts), text: 'Tanks filled to ' + (hi * 100).toFixed(1) + '% (' + Math.round(dvQuick(doc, opts)) + ' m/s, the target is ' + Math.round(target) + mtxt + ').' };
  }

  /** Split the fuel between the stages for the lightest (or cheapest) rocket that still gives `target` m/s with at least `minTwr` thrust-to-weight at lift-off. Tanks that are dropped together
   *  (same separator, `sepI`) are one group and get one share of full; the search moves each share in steps of 5% (js/optimize.js). The same target with every tank trimmed to one share
   *  (`trimFuel`) is the baseline it is compared against. opts: objective 'mass' (default) or 'cost', minTwr (1.2 when the craft has engines), gravity. Leaves the best split in the tanks. */
  function optimizeFuel(doc, target0, opts) {
    const margin = Math.max(0, (opts && opts.margin) || 0), target = target0 * (1 + margin / 100), mtxt = margin ? ' (' + Math.round(target0) + ' m/s plus a ' + margin + '% margin)' : '';
    opts = opts || {};
    const Opt = typeof module === 'object' && module.exports ? require('./optimize.js') : GLOBAL.KSPOptimize;
    const tanks = tanksOf(doc);
    if (!tanks.length) return { done: false, text: 'No tanks to size.' };
    const g = opts.gravity || (KERBIN.gm / (KERBIN.radius * KERBIN.radius)), minTwr = opts.minTwr === undefined ? 1.2 : opts.minTwr, byCost = opts.objective === 'cost';
    const groups = new Map();
    for (const p of tanks) { const k = p.sepI; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    const keys = Array.from(groups.keys()).sort((a, b) => a - b);
    const full = new Map(tanks.map((p) => [p, FUELS.map((r) => (p.res[r] ? p.res[r][1] : 0))]));
    const apply = (x) => keys.forEach((k, i) => groups.get(k).forEach((p) => FUELS.forEach((r, j) => { if (p.res[r]) p.res[r][0] = full.get(p)[j] * x['g' + i]; })));
    const figures = () => {
      const craft = Craft.parseCraft(B.serialize(doc)), st = Craft.stages(craft, { gravity: g }), sum = Craft.summarize(craft);
      const first = st.stages.filter((x) => x.engines > 0).sort((a, b) => b.stage - a.stage)[0];
      return { dv: st.dv, mass: sum.mass, cost: sum.cost, twr: first ? first.twr : null };
    };
    apply(Object.fromEntries(keys.map((k, i) => ['g' + i, 1])));
    const top = figures();
    if (!(top.dv >= target)) return { done: false, dv: top.dv, text: 'Even with every tank full the stages give ' + Math.round(top.dv) + ' m/s, short of ' + Math.round(target) + mtxt + ': it needs more fuel or a better engine.' };
    const before = trimFuel(doc, target0, opts), base = figures();
    const dims = keys.map((k, i) => ({ name: 'g' + i, lo: 0.05, hi: 1, step: 0.05 }));
    const res = Opt.search((x) => {
      apply(x);
      const f = figures();
      if (f.dv < target) return 1e9 + (target - f.dv);
      const tw = f.twr !== null && f.twr < minTwr ? 1e6 * (minTwr - f.twr) : 0;
      return (byCost ? f.cost : f.mass) + tw;
    }, dims, { budget: 600, maxEval: 4000 });
    if (!res.best || !(res.best.score < 1e5)) { apply(Object.fromEntries(keys.map((k, i) => ['g' + i, before.fraction || 1]))); return { done: false, text: 'No split of the fuel reaches ' + Math.round(target) + ' m/s' + mtxt + ' with ' + minTwr + ' thrust-to-weight; trimmed every tank evenly instead.' }; }
    apply(res.best.x);
    const now = figures();
    const better = byCost ? now.cost < base.cost - 1 : now.mass < base.mass - 1e-4;
    if (!better) { apply(Object.fromEntries(keys.map((k, i) => ['g' + i, before.fraction]))); return { done: true, same: true, groups: keys.length, text: 'An even share in every tank is already the best split for ' + Math.round(target) + ' m/s' + mtxt + '.' }; }
    return { done: true, groups: keys.length, shares: keys.map((k, i) => res.best.x['g' + i]), dv: now.dv, mass: now.mass, cost: now.cost, twr: now.twr, evenMass: base.mass, evenCost: base.cost,
      text: 'Fuel split over ' + keys.length + ' stages (' + keys.map((k, i) => Math.round(res.best.x['g' + i] * 100) + '%').join(', ') + ' of full, top first): ' + now.mass.toFixed(2) + ' t instead of ' + base.mass.toFixed(2) + ' t, ' +
      Math.round(now.cost) + ' funds instead of ' + Math.round(base.cost) + ', ' + Math.round(now.dv) + ' m/s' + (now.twr !== null ? ', thrust-to-weight ' + now.twr.toFixed(2) + ' at lift-off' : '') + '.' };
  }

  /** The rules the game's craft loader holds a file to, applied to craft file TEXT (the whole file as it would be written, not the in-memory document). The loader itself cannot be run here, so
   *  this is a stand-in built from what a load needs: a header with a known type, a root part found the way the game finds it (the one part that is nobody's child), every part id unique and known to the part list, every link / symmetry / node
   *  reference pointing at a part that exists (and the mirror references agreeing), a single tree with every part reached from the root, resources the game knows with amounts inside their
   *  maxima, finite numbers and unit quaternions, and balanced braces. Returns [{ severity: 'error'|'warn', text }]; no errors is the best this tool can promise short of loading it in KSP. */
  function validateFile(text) {
    const out = [], err = (t) => out.push({ severity: 'error', text: t }), warn = (t) => out.push({ severity: 'warn', text: t });
    if (/\u0000/.test(text)) { err('The file contains NUL characters (a write was cut short).'); return out; }
    let depth = 0;
    for (const ch of text.split('\n')) { const t = ch.trim(); if (t === '{') depth++; else if (t === '}') depth--; if (depth < 0) break; }
    if (depth !== 0) { err('The braces do not balance (' + (depth > 0 ? depth + ' not closed' : 'a closing brace too many') + ').'); return out; }
    const Pr = typeof module === 'object' && module.exports ? require('./parsers.js') : GLOBAL.KSPParsers;
    const tree = Pr.parseConfig(text), top = new Map(tree.vals.map((v) => [v[0], v[1]]));
    const kids = tree.children.filter((c) => c.name === 'PART');
    for (const k of ['ship', 'version', 'type']) if (!top.has(k)) err('The header has no "' + k + '" line.');
    if (top.has('type') && !/^(VAB|SPH)$/.test(top.get('type'))) err('The type is "' + top.get('type') + '", not VAB or SPH.');
    if (top.has('version') && !/^\d+(\.\d+){1,3}$/.test(String(top.get('version')).trim())) warn('The version "' + top.get('version') + '" does not look like a game version.');
    if (!kids.length) { err('The file has no parts.'); return out; }
    const val = (n, k) => { const v = n.vals.find((x) => x[0] === k); return v ? String(v[1]).trim() : undefined; };
    const vals = (n, k) => n.vals.filter((x) => x[0] === k).map((x) => String(x[1]).trim());
    const ids = new Map();
    kids.forEach((n, i) => { const id = val(n, 'part'); if (!id) err('Part ' + (i + 1) + ' has no "part" line.'); else if (ids.has(id)) err('Part id ' + id + ' appears twice.'); else ids.set(id, i); });
    const known = (id) => { const nm = id.split('_')[0]; return !!(B.keyOf(nm) || B.def(nm)); };
    const nums = (str, n) => { const a = str.split(',').map(Number); return a.length === n && a.every(Number.isFinite) ? a : null; };
    const linked = new Map();
    kids.forEach((n, i) => {
      const id = val(n, 'part') || ('#' + (i + 1));
      if (val(n, 'part') && !known(id)) err(id + ': no part of that name exists in the part list, so the game would report a missing part.');
      for (const k of ['pos', 'attPos0']) { const v = val(n, k); if (v === undefined) err(id + ': no ' + k + ' line.'); else if (!nums(v, 3)) err(id + ': ' + k + ' is not three finite numbers.'); }
      for (const k of ['rot', 'attRot0']) { const v = val(n, k); if (v === undefined) err(id + ': no ' + k + ' line.'); else { const q = nums(v, 4); if (!q) err(id + ': ' + k + ' is not four finite numbers.'); else if (Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) > 0.01) err(id + ': ' + k + ' is not a unit quaternion.'); } }
      for (const l of vals(n, 'link')) { if (!ids.has(l)) err(id + ': links to ' + l + ', which is not in the file.'); else if (l === id) err(id + ': links to itself.'); else { if (linked.has(l)) warn(l + ' is linked from two parts (' + linked.get(l) + ' and ' + id + ').'); linked.set(l, id); } }
      for (const l of vals(n, 'sym')) { if (!ids.has(l)) err(id + ': symmetry partner ' + l + ' is not in the file.'); else if (!vals(kids[ids.get(l)], 'sym').includes(id)) warn(id + ': ' + l + ' does not list it back as a symmetry partner.'); }
      for (const a of vals(n, 'attN')) { const c = a.indexOf(','), m = c >= 0 ? a.slice(c + 1) : ''; if (m && !/^(None|Null)/.test(m) && !Array.from(ids.keys()).some((k) => m === k || m.startsWith(k + '_'))) err(id + ': attachment node ' + a.slice(0, c) + ' points at ' + m.split('_').slice(0, 2).join('_') + ', which is not in the file.'); }
      for (const k of ['istg', 'dstg']) { const v = val(n, k); if (v !== undefined && !Number.isFinite(+v)) err(id + ': ' + k + ' is not a number.'); }
      for (const r of n.children.filter((c) => c.name === 'RESOURCE')) {
        const rn = val(r, 'name'), a = +val(r, 'amount'), m = +val(r, 'maxAmount');
        if (!rn || !CD.resources[rn]) err(id + ': unknown resource "' + rn + '".');
        else if (!(a >= 0) || !(m >= 0)) err(id + ': ' + rn + ' has a missing or negative amount.');
        else if (a > m + 1e-6) err(id + ': ' + rn + ' amount ' + a + ' is above its maximum ' + m + '.');
      }
    });
    // the root as the game finds it (ShipTemplate.LoadShip): take every part id, strike out each one that is listed as somebody's child (`link`); exactly one must remain. None = "Could not locate
    // root part"; several = the game logs "entries remain after eliminating all parts listed as children. This is probably wrong." and carries on with the first.
    const left = Array.from(ids.keys()).filter((k) => !linked.has(k));
    if (!left.length) { err('No part is left once every linked child is struck out, so the game cannot locate the root part.'); return out; }
    if (left.length > 1) warn(left.length + ' parts are not the child of any part (' + left.slice(0, 3).join(', ') + (left.length > 3 ? ', ...' : '') + '); the game warns that this is probably wrong.');
    const root0 = left[0];
    // reachable from the root over every connection a part has (child links, stack and surface attachments), either way round
    const adj = new Map(Array.from(ids.keys()).map((k) => [k, new Set()]));
    const tie = (a, b) => { if (adj.has(a) && adj.has(b)) { adj.get(a).add(b); adj.get(b).add(a); } };
    kids.forEach((n) => {
      const id = val(n, 'part');
      for (const l of vals(n, 'link')) tie(id, l);
      for (const a of vals(n, 'attN').concat(vals(n, 'srfN'))) { const c = a.indexOf(','), m = c >= 0 ? a.slice(c + 1) : ''; for (const k of ids.keys()) if (m === k || m.startsWith(k + '_')) tie(id, k); }
    });
    const seen = new Set([root0]), todo = [root0];
    while (todo.length) { const c = todo.pop(); for (const l of adj.get(c) || []) if (!seen.has(l)) { seen.add(l); todo.push(l); } }
    for (const id of ids.keys()) if (!seen.has(id)) err(id + ' cannot be reached from the root part (it is not attached to anything that is).');
    return out;
  }

  /** Slide the main wings along the fuselage until the plane is stable in pitch in flight with a margin of about 4% of its length (neutral point behind the centre of mass). Tail surfaces stay
   *  where they are. A wing further back moves the lift back with it; the weight of the wing moves the centre of mass back too, so it iterates. Returns what it did. */
  function balancePlane(doc, opts) {
    opts = opts || {};
    const fdp = FD().parts;
    const defs = doc.parts.map((p) => B.def(p.key));
    const lifting = (i) => { const d = defs[i], fd = d && fdp[d.id.replace(/\./g, '_')]; return !!(fd && fd.lift && fd.lift.length); };
    const area = (i) => { const b = B.boxOf(doc.parts[i].key); const s = (b && b.s ? b.s : [0, 0, 0]).slice().sort((x, y) => y - x); return s[0] * s[1]; };
    const roots = doc.parts.map((p, i) => i).filter((i) => i > 0 && lifting(i) && !lifting(doc.parts[i].parent));
    if (!roots.length) return { done: false, text: 'No wings to move.' };
    const sum = (i) => B.subtree(doc, i).filter(lifting).reduce((s, j) => s + area(j), 0);
    const big = Math.max.apply(null, roots.map(sum));
    const main = roots.filter((i) => sum(i) >= 0.5 * big);
    const fwd = [0, 0, 1];                                          // the plane's nose (SPH)
    let moved = 0;
    for (let k = 0; k < 14; k++) {
      const an = analyze(doc, opts), st = an.plane && an.plane.stability;
      if (!st || st.margin === null || st.margin === undefined) return { done: false, text: 'The stability could not be worked out for this plane.' };
      const want = Math.max(0.3, 0.04 * an.length);
      if (st.margin >= want && st.margin <= 4 * want) return { done: moved !== 0, moved: moved, margin: st.margin, text: moved === 0 ? 'The wings are already where they should be (' + st.margin.toFixed(2) + ' m of margin).' : 'Wings moved ' + Math.abs(moved).toFixed(2) + ' m ' + (moved < 0 ? 'back' : 'forward') + ': the plane is now stable with ' + st.margin.toFixed(2) + ' m of margin.' };
      const d = Math.max(-1, Math.min(1, (want - st.margin) * 0.8)) * -1;   // positive margin shortfall: move the wings back (negative along the nose)
      const step = Math.sign(d) * Math.max(0.05, Math.abs(d));
      for (const i of main) B.translate(doc, i, B.mul(fwd, step));
      moved += step;
      if (Math.abs(moved) > 12) break;
    }
    const st = analyze(doc, opts).plane;
    return { done: moved !== 0, moved: moved, margin: st && st.stability ? st.stability.margin : null, text: 'Wings moved ' + Math.abs(moved).toFixed(2) + ' m; the margin is now ' + (st && st.stability && st.stability.margin !== null ? st.stability.margin.toFixed(2) + ' m' : 'unknown') + '.' };
  }

  return { fillTanks: fillTanks, trimFuel: trimFuel, optimizeFuel: optimizeFuel, validateFile: validateFile, balancePlane: balancePlane, dvQuick: dvQuick, autoStage: autoStage, describeStages: describeStages, analyze: analyze, check: check, addFins: addFins, balanceThrust: balanceThrust, LIMITS: LIMITS, isEngine: isEngine, isDecoupler: isDecoupler, isChute: isChute };
});
