// SPDX-License-Identifier: AGPL-3.0-or-later
/*
 * Ultimate KSP Workbench: powered flight in time. A two-dimensional point-mass simulation of a craft in the pitch plane about a body, with the game's own
 * aerodynamics, thrust, intake and fuel numbers from KSPAero (so the same assumptions and the same honest limits apply, see docs/flight.md).
 *
 *   simulate  a climb from a runway or the pad to orbit, with staging
 *   descend   an unpowered entry from orbit down through the air (g, dynamic pressure and heating figures, speed and height at the end)
 *   landing   approach, touchdown and roll-out of an aircraft
 *
 * Climb: integrates position and velocity about the body's centre (inertial frame, the atmosphere turning with the body), takes the lift, drag and thrust at the
 * angle of attack the guidance asks for, and burns propellant out of the actual tanks: each engine draws from the tanks it can reach (not through a decoupler or a
 * no-crossfeed part, solid fuel only from its own part), highest-priority tank first, as the game ranks them. Stages fire in the order of the craft file's stage
 * numbers: the first stage fires at the start; when every lit engine has run dry (or the next stage only drops spent parts) the next one fires, decouplers let go
 * of what hangs on them and the craft is rebuilt without it. The guidance is a plain heuristic: hold a dynamic pressure on the way up, switch a multi-mode engine
 * to its own oxidiser when the craft stops gaining energy, coast to the top, burn level.
 *
 * What it does not do: no roll or yaw in the flight, no steering loop (the craft is assumed to be trimmed; the share of the flight where the pitch surfaces could
 * not hold the trim is reported), no fairings, parachutes, landing legs or heating limits, and no better pilot than the heuristic. Hot staging (lighting the next
 * stage while the last is still burning) is not done.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./aero.js'), require('./career-data.js'), require('./thermal.js'), require('./data.js'), require('./chute.js'));
  else root.KSPFlightSim = factory(root.KSPAero, root.KSPCareerData, root.KSPThermal, root.KSPData, root.KSPChute);
})(typeof self !== 'undefined' ? self : this, function (A, CD, Th, Data, Chute) {
  'use strict';

  const DEG = Math.PI / 180;
  const G0 = 9.80665;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const dens = (k) => (CD.resources[k] || {}).density || 0;
  const noFlow = (k) => !!(CD.resources[k] || {}).noFlow;

  /** Apoapsis and periapsis altitude (m) of the orbit through a position and an inertial velocity about a body of gravitational parameter mu and radius R. */
  function orbitOf(mu, R, pos, vel) {
    const r = Math.hypot(pos[0], pos[1]), v2 = vel[0] * vel[0] + vel[1] * vel[1];
    const eps = v2 / 2 - mu / r, h = pos[0] * vel[1] - pos[1] * vel[0];
    const e = Math.sqrt(Math.max(0, 1 + (2 * eps * h * h) / (mu * mu)));
    const rp = (h * h) / (mu * (1 + e));
    const ra = e < 1 ? (h * h) / (mu * (1 - e)) : Infinity;
    return { ap: ra - R, pe: rp - R, e: e, bound: eps < 0 };
  }

  // ---- staging ------------------------------------------------------------------------------------------------------------------
  /** The state of a craft's parts through a flight: which are still attached, how much of each resource every part holds, which engines are lit and which have
   *  run dry. f = the fraction carried of the propellants the engines burn (everything else is as saved). */
  function makeStaging(craft, f, noStaging) {
    const P = craft.parts, n = P.length;
    const used = new Set();
    for (const p of P) if (p.db && p.db.eng) for (const m of p.db.eng) for (const q of m.props) if (q[0] !== 'IntakeAir') used.add(q[0]);
    const alive = P.map((p) => !!p.db && !/^launchClamp/i.test(p.name));                  // launch clamps are gone at lift-off
    const amt = P.map((p) => { const o = {}; for (const k of Object.keys(p.res || {})) o[k] = p.res[k][0] * (used.has(k) ? f : 1); return o; });
    const children = P.map(() => []);
    P.forEach((p, i) => { if (p.parent >= 0) children[p.parent].push(i); });
    const subtree = (i, out) => { out = out || []; out.push(i); for (const c of children[i]) subtree(c, out); return out; };
    const ducts = P.map(() => []);
    P.forEach((p, i) => { if (p.target >= 0) ducts[p.target].push(i); });
    const neighbours = (i) => { const o = children[i].slice(); if (P[i].parent >= 0) o.push(P[i].parent); for (const d of ducts[i]) o.push(d); return o; };
    const priority = (i) => (P[i].sepI < 0 ? -1 : P[i].sepI) * 10 + P[i].resPri;
    const isDec = (i) => !!(P[i].db && (P[i].db.dec === 1 || P[i].db.dec === 3));
    const blocks = (i) => !!(P[i].db && (P[i].db.noXfeed || isDec(i)));
    // fairings: the panels (the part's modMass) leave when the fairing's stage fires; while they are on, the parts inside them are out of the air
    const fOn = P.map((p) => !!(p.fairing && p.fairing.length > 1));
    const modM = (i) => (P[i].fairing && P[i].fairing.length > 1 ? (fOn[i] ? P[i].modMass || 0 : 0) : P[i].modMass || 0);
    const inside = P.map(() => []);
    P.forEach((fp, f) => {
      if (!fOn[f] || !fp.pos || !fp.rot) return;
      const S = fp.fairing.slice().sort((x, y) => x[0] - y[0]), ax = A.rot(fp.rot, [0, 1, 0]), Hm = S[S.length - 1][0];
      const radiusAt = (h) => { for (let k = 1; k < S.length; k++) if (h <= S[k][0]) { const t = (h - S[k - 1][0]) / ((S[k][0] - S[k - 1][0]) || 1); return S[k - 1][1] + t * (S[k][1] - S[k - 1][1]); } return S[S.length - 1][1]; };
      P.forEach((p, j) => {
        if (j === f || !p.pos) return;
        const d = [p.pos[0] - fp.pos[0], p.pos[1] - fp.pos[1], p.pos[2] - fp.pos[2]], h = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
        const rad = Math.hypot(d[0] - h * ax[0], d[1] - h * ax[1], d[2] - h * ax[2]);
        if (h > 0.05 && h < Hm && rad < 0.95 * radiusAt(h)) inside[j].push(f);
      });
    });
    const massOf = (i) => { let m = P[i].db.mass - (P[i].db.crew || 0) * 0.094 + modM(i) + (P[i].stored ? P[i].stored.mass : 0); for (const k of Object.keys(amt[i])) m += amt[i][k] * dens(k); return m; };
    const stageNums = noStaging ? [] : [...new Set(P.filter((p, i) => alive[i]).map((p) => p.istg).filter((s) => s >= 0))].sort((a, b) => b - a);
    const lit = new Set(), starved = new Set();
    // an engine in no stage burns from the start (and with staging off every engine does)
    P.forEach((p, i) => { if (alive[i] && p.db.eng && (p.istg < 0 || noStaging)) lit.add(i); });
    let next = 0, cache = new Map();

    const dropSet = (i) => {      // what a decoupler lets go of: a radial one leaves with what hangs on it; an inline one drops whatever hangs on its explosive node
      const d = P[i].db;
      let roots = subtree(i);
      if (d.dec === 1) {
        const c = d.decNode !== undefined && P[i].att ? P[i].att[d.decNode] : undefined;
        roots = c !== undefined && P[c].parent === i ? subtree(c) : children[i].reduce((a, k) => a.concat(subtree(k)), []);
      }
      return roots.filter((j) => alive[j]);
    };
    function reach(i) {            // tanks an engine can draw from: a walk that does not pass through a blocker
      if (cache.has(i)) return cache.get(i);
      const seen = new Set([i]), q = [i], tanks = [];
      while (q.length) {
        const x = q.pop();
        if (x !== i && alive[x] && P[x].db && Object.keys(amt[x]).length) tanks.push(x);
        if (x !== i && blocks(x)) continue;
        for (const y of neighbours(x)) if (!seen.has(y) && alive[y]) { seen.add(y); q.push(y); }
      }
      cache.set(i, tanks);
      return tanks;
    }
    const sourcesOf = (i, k) => {
      let have = (noFlow(k) ? [i] : reach(i)).filter((t) => (amt[t][k] || 0) > 1e-9);
      if (have.length > 1) { const top = Math.max(...have.map(priority)); have = have.filter((t) => priority(t) === top); }
      return have;
    };
    return {
      alive: alive, amt: amt, lit: lit, starved: starved, P: P, used: used,
      hasNext: () => next < stageNums.length,
      /** Is any lit engine still able to burn? */
      running() { for (const i of lit) if (alive[i] && !starved.has(i)) return true; return false; },
      /** Can engine i draw every propellant its current mode needs? */
      available(i, props) { return props.filter((q) => q[0] !== 'IntakeAir' && dens(q[0]) > 0).every((q) => sourcesOf(i, q[0]).length); },
      /** Burn `tonnes` of propellant through engine i (split over its propellants as the engine mixes them). Returns the tonnes actually taken. */
      drain(i, props, tonnes) {
        const ps = props.filter((q) => q[0] !== 'IntakeAir' && dens(q[0]) > 0);
        const w = ps.reduce((x, q) => x + q[1] * dens(q[0]), 0) || 1;
        let taken = 0;
        for (const q of ps) {
          let need = (tonnes * (q[1] * dens(q[0]))) / w / dens(q[0]);                  // units
          for (let pass = 0; pass < 6 && need > 1e-12; pass++) {
            const src = sourcesOf(i, q[0]);                               // again each pass: when the first-ranked tank empties mid-step, the next rank takes over
            if (!src.length) break;
            const each = need / src.length;
            for (const t of src) { const g = Math.min(each, amt[t][q[0]]); amt[t][q[0]] -= g; need -= g; taken += g * dens(q[0]); }
          }
        }
        return taken;
      },
      /** Fire the next stage: decouplers let go, engines light. */
      fire() {
        const s = stageNums[next++];
        const info = { stage: s, dropped: 0, mass: 0, lit: 0 };
        const fired = []; for (let i = 0; i < n; i++) if (alive[i] && P[i].istg === s) fired.push(i);
        for (const i of fired) if (alive[i] && isDec(i)) for (const j of dropSet(i)) { info.dropped++; info.mass += massOf(j); alive[j] = false; lit.delete(j); starved.delete(j); }
        for (const i of fired) if (alive[i] && P[i].db.eng) { lit.add(i); starved.delete(i); info.lit++; }
        for (const i of fired) if (alive[i] && fOn[i]) { info.mass += P[i].modMass || 0; info.dropped++; info.fairings = (info.fairings || 0) + 1; fOn[i] = false; }
        cache = new Map();
        return info;
      },
      /** Does the next stage light an engine? (staging while the last stage still has a moment of fuel left is a hot staging) */
      nextLights() { if (next >= stageNums.length) return false; const s = stageNums[next]; for (let i = 0; i < n; i++) if (alive[i] && P[i].istg === s && P[i].db.eng) return true; return false; },
      /** Does the next stage let go of anything (a decoupler fires in it)? Such a stage is never fired early: it would drop parts that still work. */
      nextSeparates() { if (next >= stageNums.length) return false; const s = stageNums[next]; for (let i = 0; i < n; i++) if (alive[i] && P[i].istg === s && isDec(i)) return true; return false; },
      /** Seconds the propellant within reach of engine i lasts at mdot (t/s). */
      left(i, props, mdot) {
        const ps = props.filter((q) => q[0] !== 'IntakeAir' && dens(q[0]) > 0);
        const w = ps.reduce((x, q) => x + q[1] * dens(q[0]), 0) || 1;
        let t = Infinity;
        for (const q of ps) {
          const tanks = noFlow(q[0]) ? [i] : reach(i);
          let have = 0; for (const x of tanks) have += (amt[x][q[0]] || 0) * dens(q[0]);
          t = Math.min(t, have / ((mdot * (q[1] * dens(q[0]))) / w));
        }
        return t;
      },
      /** Is the next stage only a drop of spent parts? Then it can fire without waiting for the engines to stop. */
      jettisonReady() {
        if (next >= stageNums.length) return false;
        const s = stageNums[next];
        let any = false;
        for (let i = 0; i < n; i++) {
          if (!alive[i] || P[i].istg !== s) continue;
          if (P[i].db.eng) return false;
          if (!isDec(i)) continue;
          any = true;
          for (const j of dropSet(i)) {
            if (P[j].db.eng && lit.has(j) && !starved.has(j)) return false;
            for (const k of Object.keys(amt[j])) if (used.has(k) && amt[j][k] > 1e-6) return false;
          }
        }
        return any;
      },
      /** The craft as it is now: only the parts still attached, with the propellant they hold, re-indexed. `orig` maps the new part numbers to the old. */
      sub() {
        const map = new Array(n).fill(-1), orig = [];
        for (let i = 0; i < n; i++) if (alive[i]) { map[i] = orig.length; orig.push(i); }
        const parts = orig.map((i) => {
          const p = P[i], q = Object.assign({}, p);
          q.parent = p.parent >= 0 && map[p.parent] >= 0 ? map[p.parent] : -1;
          q.links = (p.links || []).map((x) => map[x]).filter((x) => x >= 0);
          q.sym = (p.sym || []).map((x) => map[x]).filter((x) => x >= 0);
          q.att = {}; for (const [k, v] of Object.entries(p.att || {})) if (map[v] >= 0) q.att[k] = map[v];
          q.target = p.target >= 0 && map[p.target] >= 0 ? map[p.target] : -1;
          q.modMass = modM(i); q.fairingOn = fOn[i]; q.shielded = inside[i].some((f) => fOn[f] && alive[f]);
          q.res = {}; for (const k of Object.keys(amt[i])) q.res[k] = [amt[i][k], p.res && p.res[k] ? p.res[k][1] : amt[i][k]];
          return q;
        });
        return { craft: Object.assign({}, craft, { parts: parts }), orig: orig };
      },
    };
  }

  /**
   * Fly a craft up. craft = Craft.parseCraft(...); body = { id, gm, radius, rot (rotation period s), atmo (m) }.
   * opts: target (m, orbit altitude; default 10 km above the air or 80 km), fuel (0..1 of the propellant), start ('runway' | 'pad', default from the craft type),
   *   qMax (Pa, the dynamic pressure held on the way up, default 25000), alphaMax (deg, 15), rotate (deg, nose angle on the runway, 8), mu (rolling friction, 0.03),
   *   maxG (g of thrust over weight, 3.5), rotation (false = ignore the body's spin), switchMach (switch a multi-mode engine to closed cycle at this Mach even if
   *   air is left; 0 = only when needed), stage (false = ignore the stage numbers and decouplers: everything burns and nothing drops), gear, blade, tMax (s),
   *   forward / up (axis overrides), sampleEvery (s).
   * Returns { ok, reason, t, ap, pe, samples, events, stages, ... } (see the end of the function).
   */
  function simulate(craft, body, opts) {
    opts = opts || {};
    const R = body.radius, mu = body.gm;
    const top = body.atmo || 0;
    const target = opts.target || Math.max(top + 10000, 80000);
    const f = opts.fuel === undefined ? 1 : opts.fuel;
    const pad = opts.start ? opts.start === 'pad' : /vab/i.test(craft.type || '');
    const qMax = opts.qMax || 25000, alphaMax = (opts.alphaMax || 15) * DEG, rotate = (opts.rotate === undefined ? 8 : opts.rotate) * DEG;
    const fric = opts.mu === undefined ? 0.03 : opts.mu;
    const w = opts.rotation !== false && body.rot ? (2 * Math.PI) / body.rot : 0;

    if (!craft.parts.some((p) => p.db && p.db.eng && p.db.eng.length) && !craft.parts.some((p) => p.db && A.build && p.db.rotor)) return { ok: false, reason: 'This craft has no engine to fly.', ap: 0, pe: -R, target: target, samples: [], events: [], stages: [], t: 0, warnings: [], propellantUsed: 0, mass0: 0, mass1: 0, dropped: 0, maxQ: { q: 0, t: 0, alt: 0 }, maxMach: 0, trimBad: null, start: pad ? 'pad' : 'runway', speed: 0, alt: 0 };
    const noStaging = opts.stage === false;
    const S = makeStaging(craft, f, noStaging);
    const bo0 = { gear: opts.gear || 'up', blade: opts.blade === undefined ? 'auto' : opts.blade };
    // the axes come from the whole craft once, so a dropped stage does not change them
    const first = A.build(S.sub().craft, Object.assign({ mode: 'closed' }, bo0, { forward: opts.forward, up: opts.up }));
    const bo = Object.assign({}, bo0, { forward: first.f, up: first.u });

    let mAir, mRock, origOf, models, mass, hasRocket = false, hasMulti = false, hasSurfaces = false;
    function updateInactive() {
      const ina = new Set();
      for (const en of mRock.engines) { const o = origOf[en.e.i]; if (!S.lit.has(o) || S.starved.has(o)) ina.add(en.e.i); }
      mAir.inactive = ina; mRock.inactive = ina;
    }
    function rebuild() {
      const sc = S.sub();
      origOf = sc.orig;
      mAir = A.build(sc.craft, Object.assign({ mode: 'atmosphere' }, bo));
      mRock = A.build(sc.craft, Object.assign({ mode: 'closed' }, bo));
      models = { air: mAir, rocket: mRock };
      mass = mRock.mass(1).mass;
      hasRocket = mRock.engines.some((en) => en.multi || !(en.modes.air.m && en.modes.air.m.props.some((q) => q[0] === 'IntakeAir')));
      hasMulti = mRock.engines.some((en) => en.multi);
      hasSurfaces = mRock.parts.some((e) => e.fd.lift && e.fd.lift.some((l) => l.kind === 'ctrl' && !l.disp));   // pitch surfaces to trim with (a rocket steers with gimbals, which are not modelled)
      updateInactive();
    }
    const events = [], samples = [], stageLog = [];
    let t = 0;
    const ev = (what) => events.push({ t: t, what: what });
    // fire stages until something burns (a stage that only holds a clamp or a parachute does not count), and later whenever the lit engines are dry
    function stageUp(first0, hot) {
      let changed = false;
      for (let guard = 0; guard < 30 && S.hasNext() && (!S.running() || S.jettisonReady() || (hot && guard === 0 && S.nextLights() && !S.nextSeparates())); guard++) {
        const before = mass;
        const info = S.fire();
        changed = true;
        stageLog.push({ t: t, stage: info.stage, dropped: info.dropped, mass: info.mass });
        if (!first0) ev('Stage ' + info.stage + ': ' + (info.dropped ? 'drops ' + info.dropped + ' part(s), ' + info.mass.toFixed(1) + ' t' : 'no drop') + (info.lit ? ', ' + info.lit + ' engine(s) lit' : '') + (before ? ' (was ' + before.toFixed(1) + ' t)' : ''));
      }
      return changed;
    }
    stageUp(true);
    rebuild();
    const mass0 = mass;
    const warnings = first.warnings || [];

    let pos = [0, R], vel = [w * R, 0], phi = pad ? Math.PI / 2 : rotate;
    let ground = true, mode = 'air';
    let maxQ = { q: 0, t: 0, alt: 0 }, maxMach = 0, liftoff = null, switchedAt = null, trimBad = 0, trimN = 0;
    let reason = null, ok = false, nextSample = 0, lastSwitchCheck = 0, stagnant = 0;
    const hist = [];
    let kicked = false, turned = false;                        // the pilot's kick over and the follow-the-velocity phase
    let hotNow = false;                                       // the lit engines have less than `lead` seconds of propellant left
    const lead = opts.hot === false ? 0 : (opts.hot || 0.6);
    const basis = (p) => { const r = Math.hypot(p[0], p[1]); const rh = [p[0] / r, p[1] / r]; return { r: r, rh: rh, th: [rh[1], -rh[0]] }; };
    const dotp = (a, b) => a[0] * b[0] + a[1] * b[1];

    function air() {
      const b = basis(pos);
      const alt = b.r - R;
      const a = A.env(body, Math.max(0, alt));
      const vs = [w * pos[1], -w * pos[0]];
      const va = [vel[0] - vs[0], vel[1] - vs[1]];
      const V = Math.hypot(va[0], va[1]);
      const ga = V > 0.5 ? Math.atan2(dotp(va, b.rh), dotp(va, b.th)) : (pad ? Math.PI / 2 : 0);
      const vh = V > 1e-6 ? [va[0] / V, va[1] / V] : b.th;
      return { b: b, alt: alt, a: a, va: va, V: Math.max(V, 0.1), ga: ga, vh: vh, q: 0.5 * a.rho * V * V, mach: a.sound > 0 ? V / a.sound : 0 };
    }
    function forces(model, s, ph, tf, cm) {
      const al = wrap(ph - s.ga);
      const ae = A.aero(model, s.a, s.V, al / DEG, 0, cm);
      const Ff = A.dot(tf.F, model.f), Fu = A.dot(tf.F, model.u);
      const fh = [Math.cos(ph) * s.b.th[0] + Math.sin(ph) * s.b.rh[0], Math.cos(ph) * s.b.th[1] + Math.sin(ph) * s.b.rh[1]];
      const uh = [-Math.sin(ph) * s.b.th[0] + Math.cos(ph) * s.b.rh[0], -Math.sin(ph) * s.b.th[1] + Math.cos(ph) * s.b.rh[1]];
      const lh = [-Math.sin(s.ga) * s.b.th[0] + Math.cos(s.ga) * s.b.rh[0], -Math.sin(s.ga) * s.b.th[1] + Math.cos(s.ga) * s.b.rh[1]];
      const F = [-ae.D * s.vh[0] + ae.L * lh[0] + Ff * fh[0] + Fu * uh[0], -ae.D * s.vh[1] + ae.L * lh[1] + Ff * fh[1] + Fu * uh[1]];
      return { F: F, alpha: al };
    }
    function pickAlpha(model, s, tf, gcmd, cm) {
      const vt = dotp(vel, s.b.th);
      const gEff = mu / (s.b.r * s.b.r) - (vt * vt) / s.b.r;
      const need = mass * (s.V * 0.5 * (gcmd - s.ga) + gEff * Math.cos(s.ga));           // kN
      const Ff = A.dot(tf.F, model.f), Fu = A.dot(tf.F, model.u);
      const normal = (al) => A.aero(model, s.a, s.V, al / DEG, 0, cm).L + Ff * Math.sin(al) + Fu * Math.cos(al);
      let lo = -4 * DEG, hi = alphaMax;
      if (normal(hi) <= need) return hi;
      if (normal(lo) >= need) return lo;
      for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (normal(mid) < need) lo = mid; else hi = mid; }
      return (lo + hi) / 2;
    }

    const tMax = opts.tMax || 2400;
    let cm = A.ready(mRock, 1).cm;
    const phiRate = 7 * DEG;
    while (t < tMax) {
      // staging: when every lit engine has run dry (or the next stage only drops spent parts), fire the next stage
      if (stageUp(false, hotNow)) { rebuild(); cm = A.ready(mRock, 1).cm; lastSwitchCheck = t; stagnant = 0; hist.length = 0; }
      const model = models[mode === 'air' ? 'air' : 'rocket'];
      if (t >= nextSample - 1e-9) cm = A.ready(model, 1).cm;
      const s = air();
      const orb = orbitOf(mu, R, pos, vel);
      const vt = dotp(vel, s.b.th), vr = dotp(vel, s.b.rh);
      if (s.q > maxQ.q) maxQ = { q: s.q, t: t, alt: s.alt };
      if (s.mach > maxMach) maxMach = s.mach;

      if (orb.bound && orb.pe >= Math.max(0.9 * target, top + 1000) && orb.ap >= 0.9 * target && !ground) { ok = true; reason = 'in orbit'; break; }
      if (!ground && s.alt < -5 && vr < 0) { reason = 'it came back down (crashed)'; break; }
      if (!ground && s.V < 25 && s.alt > 150 && vr < 0 && top > 0 && s.alt < top) { reason = 'it stalled and fell'; break; }
      if (!S.running() && !S.hasNext()) { reason = 'out of propellant'; break; }
      if (ground && pad && t >= 3 && S.hasNext() && S.nextLights() && !S.nextSeparates()) {            // a pilot whose rocket will not rise presses space again
        if (stageUp(false, true)) { rebuild(); continue; }
      }
      if (ground && pad && t >= 6) {
        const tf6 = A.thrust(models.rocket, s.a, 0.1, 1, 0), F6 = Math.hypot(tf6.F[0], tf6.F[1], tf6.F[2]);
        reason = 'it never lifts off: the engines that are lit give ' + F6.toFixed(0) + ' kN at the pad against a weight of ' + (mass * mu / (R * R)).toFixed(0) + ' kN (a craft built to fire in space, or one that needs its first stage lit)';
        break;
      }

      // guidance: pitch phi and throttle
      let thr = 1, gcmd = null, phT = phi;
      // a rocket whose apoapsis is already above the air and whose pressure has fallen away no longer needs the gravity-turn profile (a weak upper stage could not hold it)
      const glNow = mu / (s.b.r * s.b.r);
      const twrNow = pad && s.alt > 15000 && s.q < 8000 ? Math.hypot(...A.thrust(models[mode === 'air' ? 'air' : 'rocket'], s.a, s.V, 1, 0).F) / (mass * glNow) : Infinity;
      const apOut = pad && s.alt > 15000 && s.q < 8000 && (twrNow < 1.6 || (orb.bound && orb.ap >= Math.max(top + 10000, 0.5 * target)));
      const inAir = s.alt < 0.85 * top && s.q > 300 && !apOut;
      if (ground) {
        phT = pad ? Math.PI / 2 : rotate;
      } else if (inAir || (top > 0 && s.alt < 0.5 * top && !apOut)) {
        if (pad && opts.kick) {
          // what a pilot does: straight up until about 80 m/s, a small kick over, then hold the nose on the velocity (no angle of attack) and let gravity bend the path
          const want = Math.PI / 2 - opts.kick * DEG;
          if (!kicked && s.V >= (opts.kickV || 80)) kicked = true;
          if (!kicked) { gcmd = null; phT = Math.PI / 2; }
          else if (s.ga > want + 0.3 * DEG && !turned) { gcmd = null; phT = want; }
          else { turned = true; gcmd = null; phT = s.ga; }
          if (orb.bound && orb.ap >= target * 1.03 && orb.pe < 0.9 * target && vr > 15 && s.alt > 0.3 * top) { thr = 0; phT = s.ga; }
        } else if (pad) {
          const hT = Math.max(0.6 * top, 25000);
          const x = clamp((s.alt - 500) / (hT - 500), 0, 1);
          if (s.alt < 500 || s.V < 60) { gcmd = null; phT = Math.PI / 2; }                // straight up while it is slow: the thrust, not the path, holds the nose
          else gcmd = Math.PI / 2 * (1 - Math.pow(x, 0.5));
          if (orb.bound && orb.ap >= target) gcmd = Math.min(gcmd, 2 * DEG);          // the apoapsis is high enough: level off and build speed
        } else {
          gcmd = clamp((mode === 'rocket' ? 22 : 6) * DEG + 25 * DEG * ((s.q - qMax) / qMax), s.alt < 150 ? 4 * DEG : -2 * DEG, 55 * DEG);     // the rocket phase climbs harder, out of the thick air
        }
        if (s.q > qMax * 1.2) thr = clamp(1 - (s.q - qMax * 1.2) / (0.3 * qMax), 0.15, 1);
        if (orb.bound && orb.ap >= target * 1.03 && orb.pe < 0.9 * target && vr > 15 && s.alt > 0.3 * top) { thr = 0; gcmd = null; phT = s.ga; }     // already high enough: coast up along the velocity and burn at the top
      } else {
        // above the air: climb to the target altitude and then fly level while the speed builds
        const tf0 = A.thrust(model, s.a, s.V, 1, 0);
        const aT = Math.max(1e-3, Math.hypot(tf0.F[0], tf0.F[1], tf0.F[2]) / mass);
        const gEff = mu / (s.b.r * s.b.r) - (vt * vt) / s.b.r;
        const high = orb.bound && orb.ap >= target * 1.03 && orb.pe < 0.9 * target;       // coast up when the apoapsis is high enough, then burn level at the top
        const hold = high ? Math.max(target, Math.min(orb.ap, s.alt + 2000)) : target;
        // coast to the top, but a long burn (a weak stage) starts early so that it is centred on the apoapsis, as a pilot times it: half the burn before, half after
        let early = false;
        if (high && vr > 15 && opts.early !== false && orb.ap > 0) {
          const ra = orb.ap + R, hh = Math.abs(pos[0] * vel[1] - pos[1] * vel[0]), dvNeed = Math.max(0, Math.sqrt(mu / ra) - hh / ra);
          const burnT = dvNeed / aT, etaAp = vr / Math.max(0.5, gEff);
          early = burnT > 20 && etaAp <= 0.5 * burnT;
        }
        if (high && vr > 15 && !early) thr = 0;
        const climbCap = Math.min(300, 0.3 * Math.abs(vt) + 100) * (opts.climbScale === undefined ? 1 : opts.climbScale);
        const vrDes = clamp((hold - s.alt) / 45, -50, climbCap);
        const vGain = opts.vGain || 0.5;
        // a stage that cannot hold its height (thrust under the net weight) burns along the velocity, as a pilot does, and lets the height go down to a floor above the air
        const floor = top + (opts.floorKm === undefined ? -20 : opts.floorKm) * 1000;
        const weak = opts.weak !== false && aT < gEff && s.alt > floor && vt > 0.3 * Math.sqrt(mu / s.b.r);
        phT = thr === 0 || weak ? Math.atan2(vr, vt) : Math.asin(clamp((gEff + vGain * (vrDes - vr)) / aT, -0.35, 1));
        // a pilot does not point the engines far above the path to chase an altitude: the speed has to come first (the path then bends up by itself), so once it has real speed (a third of the circular speed) in thin air (under 8 kPa) the nose stays within `lead` degrees of the velocity
        if (thr > 0 && !weak && opts.lead !== 0 && vt > 0.3 * Math.sqrt(mu / s.b.r) && s.q < (opts.leadQ || 8000)) phT = Math.min(phT, Math.atan2(vr, vt) + (opts.lead === undefined ? 25 : opts.lead) * DEG);
      }

      // a flight-path programme given by the caller (an optimiser's trial or a pilot's script): opts.program(t, state) returns the path angle to hold (rad) or null
      if (opts.program && pad && !ground) { const g = opts.program(t, s); if (g !== null && g !== undefined) { gcmd = g; thr = 1; } }

      // engine mode: stay on air while it carries the craft, then switch (or end if there is no closed cycle). "Carries" = the craft is still gaining
      // energy (speed squared over two plus gravity times height); when that stops for 20 s the air engines have given what they have.
      if (!ground && t - lastSwitchCheck >= 2) {
        lastSwitchCheck = t;
        const E = (vel[0] * vel[0] + vel[1] * vel[1]) / 2 + (mu / R - mu / s.b.r);
        hist.push({ t: t, E: E });
        while (hist.length > 1 && hist[1].t <= t - 20) hist.shift();
        const gain = hist.length > 1 && t - hist[0].t >= 18 ? (E - hist[0].E) / (t - hist[0].t) : Infinity;
        const mdl = models[mode === 'air' ? 'air' : 'rocket'];
        const pAvail = Math.max(1, (A.dot(A.thrust(mdl, s.a, s.V, 1, 0).F, mdl.f) * s.V) / mass);      // m^2/s^3 the engines could add at full throttle
        stagnant = thr > 0.5 && gain < Math.max(2, 0.04 * pAvail) ? stagnant + 2 : 0;     // only while the engines are pushing (a coast is not a stall)
        if (mode === 'air') {
          const byMach = opts.switchMach && s.mach >= opts.switchMach && hasMulti;
          if (stagnant >= 20 || byMach) {
            if (hasRocket) { mode = 'rocket'; switchedAt = { t: t, alt: s.alt, V: s.V, mach: s.mach }; stagnant = 0; hist.length = 0; if (hasMulti) ev('Engines to closed cycle at ' + Math.round(s.alt) + ' m, Mach ' + s.mach.toFixed(1)); }
            else if (stagnant >= 60) { reason = 'it stopped gaining speed and height (the air-breathing engines are at their limit and there is no closed-cycle engine)'; break; }
          }
        } else if (stagnant >= 60 && thr > 0.5) { reason = 'the rocket engines no longer gain speed or height'; break; }
      }

      const model2 = models[mode === 'air' ? 'air' : 'rocket'];
      let tf = A.thrust(model2, s.a, s.V, thr, wrap(phi - s.ga) / DEG);
      // limit the acceleration (g's of thrust over weight) so a strong stage does not burn out low and steep
      const fullF = Math.hypot(tf.F[0], tf.F[1], tf.F[2]);
      const gl = mu / (s.b.r * s.b.r);
      const gLimit = opts.maxG || 3.5;
      if (thr > 0 && fullF > 0 && (thr * fullF) / (mass * gl) > gLimit) { thr = (gLimit * mass * gl) / (fullF / thr); tf = A.thrust(model2, s.a, s.V, thr, wrap(phi - s.ga) / DEG); }
      if (gcmd !== null && !ground) phT = s.ga + pickAlpha(model2, s, tf, gcmd, cm);
      const dt = ground ? 0.1 : s.alt > top * 1.05 ? 0.5 : 0.2;
      if (ground) phi = phT; else phi += clamp(phT - phi, -phiRate * dt, phiRate * dt);

      const fo = forces(model2, s, phi, tf, cm);
      let acc = [fo.F[0] / mass, fo.F[1] / mass];
      acc[0] -= gl * s.b.rh[0]; acc[1] -= gl * s.b.rh[1];
      if (ground) {
        const ar = dotp(acc, s.b.rh);
        if (ar <= 0) {
          // on the ground: no vertical motion, rolling friction against the wheels' normal force
          const normalAcc = -ar;
          acc = [acc[0] - ar * s.b.rh[0], acc[1] - ar * s.b.rh[1]];
          const vsurfT = dotp(s.va, s.b.th);
          if (!pad && Math.abs(vsurfT) > 0.01) { const fr = fric * normalAcc * Math.sign(vsurfT); acc[0] -= fr * s.b.th[0]; acc[1] -= fr * s.b.th[1]; }
          const vrad = dotp(vel, s.b.rh); vel = [vel[0] - vrad * s.b.rh[0], vel[1] - vrad * s.b.rh[1]];
        } else {
          ground = false; liftoff = { t: t, V: s.V, distance: R * (Math.atan2(pos[0], pos[1]) - w * t) };
          ev('Lifts off at ' + s.V.toFixed(0) + ' m/s');
        }
      }

      // burn: every running engine takes its propellant from the tanks it can reach; one that cannot goes dark
      let minLeft = Infinity;
      for (const r of tf.rows) {
        if (!(r.mdot > 0)) continue;
        const o = origOf[r.en.e.i];
        minLeft = Math.min(minLeft, S.left(o, r.props || [], r.mdot));
        const taken = S.drain(o, r.props || [], r.mdot * dt);
        mass -= taken;
        if ((taken < r.mdot * dt * 0.999 || !S.available(o, r.props || [])) && !S.starved.has(o)) {
          S.starved.add(o); updateInactive();
          const last = events[events.length - 1];
          if (last && last.t === t && last.what.indexOf(S.P[o].name + ' runs dry') === 0) { last.n = (last.n || 1) + 1; last.what = S.P[o].name + ' runs dry (x' + last.n + ')'; } else ev(S.P[o].name + ' runs dry');
        }
      }

      hotNow = lead > 0 && isFinite(minLeft) && minLeft < lead;

      if (t >= nextSample - 1e-9) {
        // can the pitch surfaces hold this angle of attack? (moment at deflection 0 and 1)
        if (!ground && s.q > 500) {
          const al = wrap(phi - s.ga) / DEG;
          const m0 = A.aero(model2, s.a, s.V, al, 0, cm).Mpitch, m1 = A.aero(model2, s.a, s.V, al, 1, cm).Mpitch;
          const sl = m1 - m0;
          trimN++;
          const need = Math.abs(sl) > 1e-6 ? -(m0 + tf.Mpitch) / sl : Infinity;
          if (Math.abs(need) > 1.05) trimBad++;
        }
        samples.push({ t: t, alt: s.alt, V: s.V, vi: Math.hypot(vel[0], vel[1]), mach: s.mach, q: s.q, mass: mass, thr: thr, mode: mode, gamma: s.ga / DEG, phi: phi / DEG, alpha: fo.alpha / DEG, ap: Math.min(orb.ap, 1e9), pe: orb.pe, down: R * Math.atan2(pos[0], pos[1]) });
        nextSample += opts.sampleEvery || 2;
      }
      vel = [vel[0] + acc[0] * dt, vel[1] + acc[1] * dt];
      pos = [pos[0] + vel[0] * dt, pos[1] + vel[1] * dt];
      t += dt;
    }
    if (!reason) reason = 'out of time';
    const orb = orbitOf(mu, R, pos, vel);
    const dropped = stageLog.reduce((x, s) => x + (s.t > 0 ? s.mass : 0), 0);
    return {
      ok: ok, reason: reason, t: t, ap: orb.ap, pe: orb.pe, target: target, samples: samples, events: events, liftoff: liftoff, switchedAt: switchedAt, stages: stageLog,
      maxQ: maxQ, maxMach: maxMach, mass0: mass0, mass1: mass, dropped: dropped, propellantUsed: mass0 - mass - dropped, trimBad: trimN && hasSurfaces ? trimBad / trimN : null,
      start: pad ? 'pad' : 'runway', speed: Math.hypot(vel[0], vel[1]), alt: Math.hypot(pos[0], pos[1]) - R, warnings: warnings,
    };
  }

  // ---- entry ---------------------------------------------------------------------------------------------------------------------
  /**
   * An unpowered entry from orbit: the craft comes in from an orbit of apoapsis `orbitAlt` with its periapsis lowered to `periapsis` and glides down at a set angle of
   * attack. craft, body as for simulate. opts: orbitAlt (m, default 80 km or 10 km above the air), periapsis (m, default 30 km), alpha (deg nose up from the airflow; default
   * a schedule: 35 above Mach 5, easing to 10 below Mach 1.5), fuel (fraction of the propellant left, default 0.1), stopAlt (m, default 5 km), gear, forward/up, tMax.
   * Heating is the game's own per-part model (js/thermal.js): peakHeat is the hottest convective heat flux into a skin (kW/m2), heatLoad the heat taken in per square metre (MJ/m2)
   * and `thermal` the report (peak skin and core temperatures against each part's limits, ablator left). opts.thermal = false skips it; startT (K, default 300).
   * Returns { ok, reason, t, samples, peakG, peakQ, peakHeat, heatLoad, thermal, speedEnd, altEnd, downrangeKm, ... }.
   */
  function descend(craft, body, opts) {
    opts = opts || {};
    const R = body.radius, mu = body.gm, top = body.atmo || 0;
    if (!(top > 0)) return { ok: false, reason: (body.id || 'This body') + ' has no atmosphere to fly through.', samples: [] };
    const apAlt = opts.orbitAlt || Math.max(80000, top + 10000), pe = opts.periapsis === undefined ? 30000 : opts.periapsis;
    const model = A.build(craft, { mode: 'closed', gear: opts.gear || 'up', blade: 'auto', forward: opts.forward, up: opts.up });
    const frac = opts.fuel === undefined ? 0.1 : opts.fuel;
    const w = opts.rotation !== false && body.rot ? (2 * Math.PI) / body.rot : 0;
    const mp = A.ready(model, frac), mass = mp.mass, cm = mp.cm;
    // the entry state at the top of the air: from the angular momentum of the orbit through (apoapsis, periapsis)
    const ra = R + apAlt, rp = R + pe, rt = R + top;
    const aa = (ra + rp) / 2, h = Math.sqrt(mu * (2 * ra * rp) / (ra + rp));
    const vt0 = h / rt, v2 = mu * (2 / rt - 1 / aa), vr0 = -Math.sqrt(Math.max(0, v2 - vt0 * vt0));
    let pos = [0, rt], vel = [vt0, vr0];
    const alphaOf = (mach) => (opts.alpha !== undefined ? opts.alpha : clamp(10 + (mach - 1.5) * ((35 - 10) / 3.5), 10, 35)) * DEG;
    const stopAlt = opts.stopAlt === undefined ? 5000 : opts.stopAlt;
    const samples = [];
    let t = 0, peakG = 0, peakQ = 0, peakHeat = 0, heat = 0, ok = false, reason = null, next = 0, trimBad = 0, trimN = 0, down = 0, maxMach = 0, entered = false;
    const dotp = (a, b) => a[0] * b[0] + a[1] * b[1];
    const tMax = opts.tMax || 4000;
    const air0 = Data && Data.ATMOSPHERES ? Data.ATMOSPHERES[body.id] : null;
    const ts = opts.thermal === false || !Th ? null : Th.prepare(model, { fuel: frac, startT: opts.startT });
    const bodyHeat = { shock: air0 && air0.shock !== undefined ? air0.shock : 1, convection: air0 && air0.convection !== undefined ? air0.convection : 1 };
    let thStep = 0;
    while (t < tMax) {
      const r = Math.hypot(pos[0], pos[1]), rh = [pos[0] / r, pos[1] / r], th = [rh[1], -rh[0]], alt = r - R;
      const a = A.env(body, Math.max(0, alt));
      const vs = [w * pos[1], -w * pos[0]], va = [vel[0] - vs[0], vel[1] - vs[1]], V = Math.max(0.5, Math.hypot(va[0], va[1]));
      const ga = Math.atan2(dotp(va, rh), dotp(va, th));
      const mach = a.sound > 0 ? V / a.sound : 0;
      if (mach > maxMach) maxMach = mach;
      if (alt < top) entered = true;
      const al = alphaOf(mach), q = 0.5 * a.rho * V * V;
      const ae = A.aero(model, a, V, al / DEG, 0, cm);
      const vh = [va[0] / V, va[1] / V], lh = [-Math.sin(ga) * th[0] + Math.cos(ga) * rh[0], -Math.sin(ga) * th[1] + Math.cos(ga) * rh[1]];
      const F = [-ae.D * vh[0] + ae.L * lh[0], -ae.D * vh[1] + ae.L * lh[1]];
      const gl = mu / (r * r);
      const acc = [F[0] / mass - gl * rh[0], F[1] / mass - gl * rh[1]];
      const gAero = Math.hypot(F[0], F[1]) / mass / G0;
      const dt = a.rho > 1e-6 ? 0.25 : 1;
      let heatFlux = 0;
      if (ts && a.rho > 1e-9) {
        const vh3 = A.add(A.mul(model.f, Math.cos(al)), A.mul(model.u, -Math.sin(al)));
        Th.step(ts, { rho: a.rho, V: V, mach: mach, T: a.T, vh: vh3, body: bodyHeat, gamma: air0 && air0.gamma, redo: thStep++ % 4 === 0 }, dt);
        for (const p of ts.parts) if (p.convA > 0.01 && p.conv / p.convA > heatFlux) heatFlux = p.conv / p.convA;       // the hottest heat flux into any skin, kW/m2
      }
      if (gAero > peakG) peakG = gAero;
      if (q > peakQ) peakQ = q;
      if (heatFlux > peakHeat) peakHeat = heatFlux;
      heat += (heatFlux / 1000) * dt;                                                   // MJ/m2
      if (t >= next) {
        if (q > 300) { const m0 = A.aero(model, a, V, al / DEG, 0, cm).Mpitch, m1 = A.aero(model, a, V, al / DEG, 1, cm).Mpitch; const sl = m1 - m0; trimN++; if (!(Math.abs(sl) > 1e-6) || Math.abs(m0 / sl) > 1.05) trimBad++; }
        samples.push({ t: t, alt: alt, V: V, vi: Math.hypot(vel[0], vel[1]), mach: mach, q: q, g: gAero, heat: heatFlux, gamma: ga / DEG, alpha: al / DEG, down: down });
        next += 2;
      }
      if (entered && alt <= stopAlt) { ok = true; reason = 'reached ' + Math.round(stopAlt / 1000) + ' km'; break; }
      if (entered && alt > top * 1.02 && dotp(vel, rh) > 0) { reason = 'it skipped back out of the atmosphere (the entry is too shallow)'; break; }
      if (alt < -5) { reason = 'it hit the ground'; break; }
      vel = [vel[0] + acc[0] * dt, vel[1] + acc[1] * dt];
      pos = [pos[0] + vel[0] * dt, pos[1] + vel[1] * dt];
      down += (dotp(va, th) * dt) * (R / r);
      t += dt;
    }
    if (!reason) reason = 'out of time';
    const rr = Math.hypot(pos[0], pos[1]), last = samples[samples.length - 1];
    return {
      ok: ok, reason: reason, t: t, samples: samples, peakG: peakG, peakQ: peakQ, peakHeat: peakHeat, heatLoad: heat, maxMach: maxMach, speedEnd: last ? last.V : 0, altEnd: rr - R,
      thermal: ts ? Th.report(ts) : null, downrangeKm: down / 1000, machEnd: last ? last.mach : 0, trimBad: trimN ? trimBad / trimN : null, mass: mass, orbit: { apoapsis: apAlt, periapsis: pe },
    };
  }

  // ---- landing -------------------------------------------------------------------------------------------------------------------
  /**
   * Approach and landing of an aircraft at a body's surface: the stall speed with the gear down, the approach speed (1.3 times it), the glide angle and sink rate with
   * the engines idle, the touchdown speed (1.15 times) and the roll-out distance on the wheels with the brakes. craft, body as above. opts: fuel (fraction, default 0.2),
   * alt (m, the runway height, default 70), brake (wheel-brake friction, default 0.4), mu (rolling friction without brakes, 0.03), obstacle (m, height cleared on the
   * approach, default 15), approachFactor (1.3), forward/up.
   */
  function landing(craft, body, opts) {
    opts = opts || {};
    const model = A.build(craft, { mode: 'atmosphere', gear: 'down', blade: 'auto', forward: opts.forward, up: opts.up });
    const fuel = opts.fuel === undefined ? 0.2 : opts.fuel;
    const alt = opts.alt === undefined ? 70 : opts.alt;
    const mp = A.ready(model, fuel), a = A.env(body, alt), W = mp.mass * a.g;
    let vStall = null;
    for (let V = 10; V <= 300; V += 1) { const lv = A.level(model, body, alt, V, { fuel: fuel, alphaMax: opts.alphaMax || 20 }); if (lv.ok) { vStall = V; break; } }
    if (vStall === null) return { ok: false, reason: 'No speed up to 300 m/s gives this craft enough lift with the gear down.' };
    const vApp = vStall * (opts.approachFactor || 1.3), vTd = vStall * 1.15;
    const lv = A.level(model, body, alt, vApp, { fuel: fuel });
    // power-off glide: the angle is the arctangent of drag over lift
    const ld = lv.ok ? lv.L / Math.max(1e-9, lv.D) : null;
    const glide = ld ? Math.atan(1 / ld) / DEG : null;
    const obstacle = opts.obstacle === undefined ? 15 : opts.obstacle;
    const airDistance = glide ? obstacle / Math.tan(glide * DEG) : null;
    // roll-out: wheels braking, the lift still carrying part of the weight and the drag helping; the nose held at the touchdown angle
    const brake = opts.brake === undefined ? 0.4 : opts.brake, mu = opts.mu === undefined ? 0.03 : opts.mu;
    const tdLevel = A.level(model, body, alt, vTd, { fuel: fuel, alphaMax: opts.alphaMax || 20 });
    const tdAlpha = tdLevel.ok ? tdLevel.alpha : 8;
    const roll = (fr) => {
      let V = vTd, x = 0, tt = 0;
      for (let i = 0; i < 4000 && V > 0.5; i++) {
        const ae = A.aero(model, a, V, tdAlpha, 0, mp.cm);
        const normal = Math.max(0, W - ae.L);
        const dec = (ae.D + fr * normal) / mp.mass;
        const dt = Math.min(0.5, V / Math.max(dec, 0.5) / 4);
        V -= dec * dt; x += V * dt; tt += dt;
      }
      return { distance: x, time: tt };
    };
    const withBrakes = roll(brake), coasting = roll(mu);
    return {
      ok: true, vStall: vStall, vApproach: vApp, vTouchdown: vTd, ld: ld, glideAngle: glide, sinkRate: glide ? vApp * Math.sin(glide * DEG) : null, airDistance: airDistance,
      rollBraking: withBrakes.distance, rollCoasting: coasting.distance, timeBraking: withBrakes.time, mass: mp.mass, alt: alt,
      total: airDistance !== null ? airDistance + withBrakes.distance : null, fuel: fuel,
    };
  }

  // ---- parachutes -----------------------------------------------------------------------------------------------------------------
  /** The speed the craft comes down at under its parachutes at several heights on a body, with the propellant fraction left (default 10%): { ok, rows: [{ alt, speed }],
   *  chutes, mass }. The rest of the craft's drag is left out, so the speeds are a little high; opening height, semi-deployed time and the chutes' failure above a
   *  speed are not modelled. */
  function parachute(craft, body, opts) {
    opts = opts || {};
    if (!(body.atmo > 0)) return { ok: false, reason: (body.id || 'This body') + ' has no air for parachutes.' };
    const model = A.build(craft, { chutes: true, gear: 'up', fuel: opts.fuel === undefined ? 0.1 : opts.fuel, forward: opts.forward, up: opts.up });
    const alts = opts.alts || [0, 500, 1000, 3000, 5000].filter((h) => h < body.atmo);
    const rows = [];
    let chutes = 0, mass = 0;
    for (const alt of alts) { const r = A.chuteSpeed(model, body, alt, { fuel: opts.fuel === undefined ? 0.1 : opts.fuel }); if (!r) return { ok: false, reason: 'This craft has no parachute.' }; chutes = r.chutes; mass = r.mass || mass; rows.push({ alt: alt, speed: r.speed, reason: r.reason }); }
    return { ok: true, rows: rows, chutes: chutes, mass: mass };
  }

  /** A descent under the parachutes with the game's opening sequence (armed, semi-deployed above the opening pressure, fully deployed under the deploy height): see Aero.chuteDescent.
   *  opts: alt, speed, ground, fuel (default 0.1). Returns { ok, ... } with the events, the touchdown speed and the worst opening load. */
  function chuteOpening(craft, body, opts) {
    opts = opts || {};
    if (!(body.atmo > 0)) return { ok: false, reason: (body.id || 'This body') + ' has no air for parachutes.' };
    const model = A.build(craft, { chutes: true, gear: 'up', fuel: opts.fuel === undefined ? 0.1 : opts.fuel, forward: opts.forward, up: opts.up });
    const r = A.chuteDescent(model, body, opts);
    return r ? Object.assign({ ok: true }, r) : { ok: false, reason: 'This craft has no parachute.' };
  }

  /** The heat on every parachute of a craft when it is deployed at a height and speed, and the fastest safe speed there: { ok, rows: [{ id, area, status, shockTemp, limit, finalTemp,
   *  safeSpeed, riskySpeed, refSpeed }] }. opts: alt (m), speed (m/s). */
  function chuteHeat(craft, body, opts) {
    opts = opts || {};
    if (!(body.atmo > 0)) return { ok: false, reason: (body.id || 'This body') + ' has no air for parachutes.' };
    const model = A.build(craft, { chutes: true, gear: 'up', fuel: 0.1 });
    const list = model.parts.filter((e) => e.chuteCubes && e.fd && e.fd.chute);
    if (!list.length) return { ok: false, reason: 'This craft has no parachute.' };
    const seen = {}, rows = [];
    for (const e of list) {
      const key = e.id || 'chute';
      if (seen[key]) { seen[key].count++; continue; }
      const area = A.chuteArea(e), ch = e.fd.chute, sf = Chute.safety(ch, area, body, opts.alt || 0, opts.speed || 0);
      seen[key] = { id: key, count: 1, area: area, status: sf.status, shockTemp: sf.shockTemp, limit: sf.limit, finalTemp: sf.finalTemp, maxTemp: ch.maxTemp,
        safeSpeed: Chute.maxSpeed(ch, area, body, opts.alt || 0, 'safe'), riskySpeed: Chute.maxSpeed(ch, area, body, opts.alt || 0, 'risky'), refSpeed: Chute.refSpeed(ch) };
      rows.push(seen[key]);
    }
    return { ok: true, rows: rows };
  }

  /** How good a result is, for comparing runs: an orbit beats everything (less propellant is better), otherwise the higher periapsis wins. */
  const score = (r) => (r.ok ? 1e6 - r.propellantUsed : r.pe);
  /** The dynamic-pressure limits worth trying when the guidance is searched (Pa). */
  const QLIST = [15000, 20000, 25000, 30000, 40000];
  /** The guidance settings worth trying when the flight is searched: for a pad launch the pilot's kick-over (0 = the altitude schedule) against the pressure limit, with
   *  a few acceleration limits; for a runway take-off the pressure limits only. Each is { qMax (Pa), kick (deg, 0 = none), maxG }. */
  function candidates(pad) {
    if (!pad) return QLIST.map((q) => ({ qMax: q, kick: 0, maxG: 3.5 }));
    const out = [];
    for (const kick of [0, 3, 6, 10]) for (const q of [15000, 25000, 40000]) out.push({ qMax: q, kick: kick, maxG: 3.5 });
    out.push({ qMax: 25000, kick: 0, maxG: 2.5 }, { qMax: 25000, kick: 6, maxG: 2.5 }, { qMax: 25000, kick: 6, maxG: 5 });
    return out;
  }
  /** Fly every candidate and keep the best (an orbit with the least propellant, else the highest periapsis). Synchronous; the UI runs the same list a step at a time. */
  function search(craft, body, opts) {
    opts = opts || {};
    const pad = opts.start ? opts.start === 'pad' : /vab/i.test(craft.type || '');
    let best = null;
    for (const c of candidates(pad)) {
      let r; try { r = simulate(craft, body, Object.assign({}, opts, c)); } catch (e) { continue; }
      if (!best || score(r) > score(best.r)) best = { cand: c, r: r };
    }
    return best;
  }

  return { simulate: simulate, descend: descend, landing: landing, parachute: parachute, chuteOpening: chuteOpening, chuteHeat: chuteHeat, orbitOf: orbitOf, makeStaging: makeStaging, score: score, QLIST: QLIST, candidates: candidates, search: search };
});
