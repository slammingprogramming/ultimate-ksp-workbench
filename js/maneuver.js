// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPManeuver: the manoeuvres a player flies between launch and landing that need their own maths. Pure logic, no DOM access.
 *
 *   flyby        a gravity assist: the turn a hyperbolic pass gives, the periapsis a wanted turn needs, and what it does to the heliocentric orbit
 *   pass / aerobrake / lifetime   drag in an atmosphere on an orbit (one pass, a series of passes down to a wanted apoapsis, how long an orbit lasts)
 *   burnSchedule when to light the engine for a burn of a given size, from the stage list (js/craft.js)
 *   deltaVMap    the delta-v table of the system between a low parking orbit and every world
 *
 * The flyby is the patched-conic rule the game uses (a hyperbola about the body's sphere of influence, no n-body effects). The drag uses the same
 * atmosphere curves as the Reentry tab (Data.ATMOSPHERES from the game's files) and the game's drag law, a = rho v^2 / (2 beta) with beta = mass / (Cd A) in
 * kg/m^2, but with ONE constant beta: the game's drag cubes change with Mach number and with the way the craft points, so the numbers are a guide for how deep
 * to aim and how many passes it takes, not a replacement for a test flight (the Aircraft tab's entry card flies a real craft). No heating here either: the
 * Aircraft tab's entry card has the part-by-part model. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reentry.js'), require('./mission.js'));
  else root.KSPManeuver = factory(root.KSPReentry, root.KSPMission);
})(typeof self !== 'undefined' ? self : this, function (Re, Mission) {
  'use strict';

  const G0 = 9.80665;
  const DEG = Math.PI / 180;

  // ---------------------------------------------------------------------------------------------------------------- gravity assists

  /** The orbit (a, e, pe, ap in metres from the centre) of a state: radius r, radial speed vr, tangential speed vt about a body of gravitational parameter gm. */
  function orbitOfState(gm, r, vr, vt) {
    const v2 = vr * vr + vt * vt, E = 0.5 * v2 - gm / r, h = r * vt;
    const e = Math.sqrt(Math.max(0, 1 + (2 * E * h * h) / (gm * gm)));
    if (E >= 0) return { a: null, e: e, escape: true, pe: (h * h) / (gm * (1 + e)), ap: null, E: E };
    const a = -gm / (2 * E);
    return { a: a, e: e, escape: false, pe: a * (1 - e), ap: a * (1 + e), E: E };
  }

  /** Turn angle (degrees) of a hyperbolic pass with speed at infinity vinf (m/s) and periapsis radius rp (m from the centre) about a body of parameter gm. */
  function turnAngle(gm, vinf, rp) {
    const e = 1 + (rp * vinf * vinf) / gm;
    return (2 * Math.asin(1 / e)) / DEG;
  }
  /** Periapsis radius (m from the centre) that turns the path by `delta` degrees; null when delta is not reachable (delta >= 180). */
  function periapsisForTurn(gm, vinf, delta) {
    const s = Math.sin((delta * DEG) / 2);
    if (!(s > 0) || !(delta < 180)) return null;
    return (gm / (vinf * vinf)) * (1 / s - 1);
  }

  /** A gravity assist.
   *  o = { gm, radius, atmo (m, height of the air: the pass must stay above it), vinf (m/s, speed relative to the body), rp (periapsis radius, m) or alt (periapsis altitude, m),
   *        bodySpeed (m/s, the body's speed about the star), bodyRadius (m, its distance from the star), angle (deg, the angle between the arriving relative velocity and the body's
   *        own velocity: 0 = the craft comes up from behind, 180 = head-on), margin (m above the air or the ground the pass must keep, default 10 000), star (gm of the star) }
   *  Returns { rp, alt, ok (the pass clears the air), turn, maxTurn, minRp, vinf, e, in/outL/outR: heliocentric speeds and orbits for a pass on either side, best }.
   *  The body is taken to move on a circle at bodyRadius (the game's bodies are close to circular except Moho, Dres and Eeloo); the craft's own heliocentric velocity follows from it. */
  function flyby(o) {
    const margin = o.margin == null ? 10000 : o.margin;
    const minRp = o.radius + (o.atmo || 0) + margin;
    const rp = o.rp != null ? o.rp : o.radius + (o.alt != null ? o.alt : margin);
    const turn = turnAngle(o.gm, o.vinf, rp), maxTurn = turnAngle(o.gm, o.vinf, minRp);
    const out = { rp: rp, alt: rp - o.radius, ok: rp >= minRp, minRp: minRp, turn: turn, maxTurn: maxTurn, vinf: o.vinf, e: 1 + (rp * o.vinf * o.vinf) / o.gm,
      periapsisSpeed: Math.sqrt(o.vinf * o.vinf + (2 * o.gm) / rp) };
    if (o.bodySpeed && o.bodyRadius && o.star) {
      // frame: x along the body's velocity, y outward from the star. The relative velocity arrives at `angle` from +x.
      const u = o.bodySpeed, ang = (o.angle == null ? 180 : o.angle) * DEG, vi = [o.vinf * Math.cos(ang), o.vinf * Math.sin(ang)];
      const helio = (v) => [u + v[0], v[1]];
      const rot = (v, d) => [v[0] * Math.cos(d) - v[1] * Math.sin(d), v[0] * Math.sin(d) + v[1] * Math.cos(d)];
      const orb = (w) => orbitOfState(o.star, o.bodyRadius, w[1], w[0]);   // y = radial, x = tangential
      const side = (d) => { const w = helio(rot(vi, d * turn * DEG)); return { speed: Math.hypot(w[0], w[1]), orbit: orb(w) }; };
      const w0 = helio(vi);
      out.before = { speed: Math.hypot(w0[0], w0[1]), orbit: orb(w0) };
      out.left = side(1);
      out.right = side(-1);
      out.best = out.left.speed >= out.right.speed ? 'left' : 'right';
      out.gain = Math.max(out.left.speed, out.right.speed) - out.before.speed;
      out.loss = Math.min(out.left.speed, out.right.speed) - out.before.speed;
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------------------------- drag on an orbit

  /** One trip through the atmosphere, from the top of the air back out (or into the ground). o = { body: { id, gm, radius, atmo }, ap, pe (radii in metres from the centre of the orbit
   *  the craft is on), beta (kg/m^2) }. Starts on the way down at the top of the air. Returns { crashed, escaped, minAlt, peakG, peakQ (kPa), time (s in the air), speedIn, speedOut,
   *  dv (m/s of speed lost), ap, pe (the orbit it leaves on, radii), orbit }. */
  function pass(o) {
    const b = o.body, gm = b.gm, top = b.radius + b.atmo, beta = o.beta || 200;
    const a = (o.ap + o.pe) / 2, e = (o.ap - o.pe) / (o.ap + o.pe), h = Math.sqrt(gm * a * (1 - e * e));
    if (o.pe >= top) return { crashed: false, noContact: true, ap: o.ap, pe: o.pe, minAlt: o.pe - b.radius, peakG: 0, peakQ: 0, time: 0, dv: 0 };
    const v0 = Math.sqrt(Math.max(0, gm * (2 / top - 1 / a))), vt0 = h / top, vr0 = -Math.sqrt(Math.max(0, v0 * v0 - vt0 * vt0));
    let r = top, vr = vr0, vt = vt0, t = 0, minR = top, peakG = 0, peakQ = 0;
    const acc = (r, vr, vt) => {
      const alt = r - b.radius, rho = Re.air(b.id, alt).density, v = Math.hypot(vr, vt);
      const ad = rho > 0 ? (rho * v * v) / (2 * beta) : 0;
      return { ar: (vt * vt) / r - gm / (r * r) - (v > 0 ? ad * vr / v : 0), at: (-vr * vt) / r - (v > 0 ? ad * vt / v : 0), ad: ad, rho: rho, v: v };
    };
    for (let n = 0; n < 400000; n++) {
      const k1 = acc(r, vr, vt);
      const dt = Math.max(0.02, Math.min(1, 0.002 * Math.sqrt(r * r * r / gm) + 0.02));
      // midpoint step: good enough for a smooth atmosphere at these time steps
      const rm = r + vr * dt / 2, vrm = vr + k1.ar * dt / 2, vtm = vt + k1.at * dt / 2, k2 = acc(rm, vrm, vtm);
      r += vrm * dt; vr += k2.ar * dt; vt += k2.at * dt; t += dt;
      if (r < minR) minR = r;
      if (k2.ad / G0 > peakG) peakG = k2.ad / G0;
      const q = 0.0005 * k2.rho * k2.v * k2.v; if (q > peakQ) peakQ = q;
      if (r <= b.radius) return { crashed: true, minAlt: 0, peakG: peakG, peakQ: peakQ, time: t, dv: 0 };
      if (r >= top && vr > 0) break;
    }
    const orb = orbitOfState(gm, r, vr, vt), vOut = Math.hypot(vr, vt);
    return { crashed: false, escaped: orb.escape, minAlt: minR - b.radius, peakG: peakG, peakQ: peakQ, time: t, speedIn: v0, speedOut: vOut, dv: v0 - vOut,
      ap: orb.escape ? null : orb.ap, pe: orb.pe, orbit: orb };
  }

  /** The periapsis altitude (m) at which ONE pass brings the apoapsis down to `targetAp` (radius from the centre, m): scans down from the top of the air in 1% steps and bisects the
   *  step where the result crosses the target. body as in pass; ap = the apoapsis radius now. Returns { alt, enough, ap (what the pass leaves) } (enough: even grazing the top gives the
   *  target), or null when the craft reaches the ground before one pass is enough (more than one pass is needed: use aerobrake). */
  function periapsisFor(body, ap, targetAp, beta) {
    const step = body.atmo / 100, after = (alt) => pass({ body: body, ap: ap, pe: body.radius + alt, beta: beta });
    let prev = body.atmo - 1;
    const top = after(prev);
    if (top.noContact || top.escaped) return null;
    if (top.ap <= targetAp) return { alt: prev, enough: true, ap: top.ap };
    for (let alt = body.atmo - step; alt > 0; alt -= step) {
      const r = after(alt);
      if (r.crashed) return null;
      if (!r.escaped && r.ap <= targetAp) {
        let hi = prev, lo = alt;                          // hi: shallow (ap too high), lo: deep (ap low enough)
        for (let i = 0; i < 40; i++) { const mid = (hi + lo) / 2, m = after(mid); if (!m.crashed && !m.escaped && m.ap <= targetAp) lo = mid; else hi = mid; }
        return { alt: lo, enough: false, ap: after(lo).ap };
      }
      prev = alt;
    }
    return null;
  }

  /** Series of passes from an orbit until the apoapsis is at or below targetAp (radius, m) or the craft falls out of it. Each entry: the pass result plus the pass number, the
   *  orbit's period and the elapsed time. o = { body, ap, pe, beta, targetAp, max (passes, default 60) }. */
  function aerobrake(o) {
    const gm = o.body.gm, rows = [], max = o.max || 60;
    let ap = o.ap, pe = o.pe, t = 0, dv = 0;
    for (let n = 1; n <= max; n++) {
      const p = pass({ body: o.body, ap: ap, pe: pe, beta: o.beta });
      if (p.noContact) { rows.push(Object.assign({ n: n }, p)); break; }
      const period = 2 * Math.PI * Math.sqrt(Math.pow((ap + pe) / 2, 3) / gm);
      t += period; dv += p.dv || 0;
      rows.push(Object.assign({ n: n, period: period, t: t, dvTotal: dv }, p));
      if (p.crashed || p.escaped) break;
      ap = p.ap; pe = p.pe;
      if (ap <= o.targetAp) break;
    }
    return { passes: rows, finalAp: rows.length ? rows[rows.length - 1].ap : o.ap, done: rows.length > 0 && !rows[rows.length - 1].crashed && rows[rows.length - 1].ap <= o.targetAp, crashed: rows.some((r) => r.crashed) };
  }

  /** How long an orbit lasts in an atmosphere: passes until the orbit no longer reaches the air (it is stable), or the craft falls into the ground. o = { body, ap, pe, beta, maxYears }.
   *  Returns { seconds, orbits, outcome: 'stable' | 'decays' | 'longer than the limit', finalAp, finalPe }. An orbit that lies wholly inside the air is flown step by step. */
  function lifetime(o) {
    const b = o.body, gm = b.gm, top = b.radius + b.atmo, limit = o.maxSeconds || (o.maxYears || 20) * 426 * 6 * 3600;                 // Kerbin years of 426 days of 6 hours
    let ap = o.ap, pe = o.pe, t = 0, orbits = 0;
    if (pe >= top) return { seconds: Infinity, orbits: 0, outcome: 'stable', finalAp: ap, finalPe: pe };
    for (let n = 0; n < 200000; n++) {
      if (ap <= top) return inside(ap, pe, t, orbits);
      const p = pass({ body: b, ap: ap, pe: pe, beta: o.beta });
      const period = 2 * Math.PI * Math.sqrt(Math.pow((ap + pe) / 2, 3) / gm);
      t += period; orbits++;
      if (p.crashed) return { seconds: t, orbits: orbits, outcome: 'decays', finalAp: ap, finalPe: pe };
      if (p.noContact || p.escaped) return { seconds: Infinity, orbits: orbits, outcome: 'stable', finalAp: ap, finalPe: pe };
      ap = p.ap; pe = p.pe;
      if (pe >= top) return { seconds: Infinity, orbits: orbits, outcome: 'stable', finalAp: ap, finalPe: pe };
      if (t > limit) return { seconds: t, orbits: orbits, outcome: 'longer than the limit', finalAp: ap, finalPe: pe };
    }
    return { seconds: t, orbits: orbits, outcome: 'longer than the limit', finalAp: ap, finalPe: pe };
    // an orbit inside the air: step the flight from the apoapsis until the ground or the limit
    function inside(ap0, pe0, t0, orbits0) {
      const a = (ap0 + pe0) / 2, e = (ap0 - pe0) / (ap0 + pe0), h = Math.sqrt(gm * a * (1 - e * e));
      let r = ap0, vr = 0, vt = h / ap0, t1 = t0;
      for (let n = 0; n < 3000000; n++) {
        const alt = r - b.radius, rho = Re.air(b.id, alt).density, v = Math.hypot(vr, vt), ad = rho > 0 ? (rho * v * v) / (2 * (o.beta || 200)) : 0;
        const dt = Math.max(0.05, Math.min(5, 0.003 * Math.sqrt(r * r * r / gm)));
        const ar = (vt * vt) / r - gm / (r * r) - (v > 0 ? ad * vr / v : 0), at = (-vr * vt) / r - (v > 0 ? ad * vt / v : 0);
        vr += ar * dt; vt += at * dt; r += vr * dt; t1 += dt;
        if (r <= b.radius) return { seconds: t1, orbits: orbits0 + Math.round((t1 - t0) / (2 * Math.PI * Math.sqrt(a * a * a / gm))), outcome: 'decays', finalAp: ap0, finalPe: pe0 };
        if (t1 > limit) return { seconds: t1, orbits: orbits0, outcome: 'longer than the limit', finalAp: ap0, finalPe: pe0 };
      }
      return { seconds: t1, orbits: orbits0, outcome: 'longer than the limit', finalAp: ap0, finalPe: pe0 };
    }
  }

  // ---------------------------------------------------------------------------------------------------------------- when to light the engine

  /** The burn for a delta-v from a stage list (Craft.stages output: dv, m0, m1, thrust per stage, in the order they fire). Returns { time (s), startBefore (s before the node: the
   *  burn is centred on it, the usual rule, so half the delta-v is delivered before the node), halfDv, stages used, enough (the craft has the delta-v), short (m/s missing), accel0, accelEnd }. */
  function burnSchedule(stageList, dv, opts) {
    opts = opts || {};
    const st = stageList.filter((s) => s.dv > 0 && s.thrust > 0 && s.m0 > s.m1);
    const timeFor = (want) => {
      let left = want, t = 0;
      for (const s of st) {
        if (left <= 0) break;
        const ve = s.dv / Math.log(s.m0 / s.m1), mdot = s.thrust / ve;      // kN, t: thrust/ve in t/s
        const take = Math.min(left, s.dv);
        t += (s.m0 / mdot) * (1 - Math.exp(-take / ve));
        left -= take;
      }
      return { t: t, left: left };
    };
    const full = timeFor(dv), half = timeFor(dv / 2);
    const first = st[0], last = st[st.length - 1];
    return { time: full.t, startBefore: opts.centred === false ? full.t : half.t, short: Math.max(0, full.left), enough: full.left <= 1e-6, stages: st.length,
      accel0: first ? first.thrust / first.m0 : 0, accelEnd: last ? last.thrust / last.m1 : 0 };
  }

  // ---------------------------------------------------------------------------------------------------------------- the delta-v table

  /** The delta-v table of the system from a low parking orbit of the home body (default Kerbin, 100 km): for every world, its own low orbit, the climb from the surface to it, the landing
   *  from it and the cost of getting there from the home orbit (the cheapest window within a synodic period, the capture burn included). `world` is the KSPWorld, `ut` where the windows are
   *  searched from. Rows: { id, name, parent, lowAlt, vcirc, up (ascent, simulated at thrust-to-weight 1.5, or null), down (vacuum landing from the low orbit: the circular speed, a lower bound
   *  without hovering; null where air does the braking), transfer: { dv, days, label } or { error } }. Slow: it searches windows for every world. */
  function deltaVMap(world, opts) {
    opts = opts || {};
    const home = opts.home || 'Kerbin', park = opts.park == null ? 100 : opts.park, ut = opts.ut || 0;
    const rows = [];
    for (const b of Array.from(world.index.values())) {
      if (!b.parentBody || b.id === home) continue;
      const low = b.gas ? b.atmo + 20000 : b.hasAtmo ? b.atmo + 10000 : Math.max(10000, Math.round(b.radius * 0.07 / 1000) * 1000);
      const vc = Math.sqrt(b.gm / (b.radius + low));
      const rec = { id: b.id, name: b.name, parent: b.parentBody.id, lowAlt: low, vcirc: vc, hasAtmo: !!b.hasAtmo, gas: !!b.gas, up: null, down: null };
      if (!b.gas) { const a = Mission.ascent(b, { twr: 1.5, alt: low }); rec.up = a ? a.dv : null; }
      rec.down = b.hasAtmo || b.gas ? null : vc;
      let dv = 0, days = 0, error = null, at = ut;
      // route: home -> the planet of the target (or the target itself if it orbits the star) -> the moon
      const planet = b.parentBody.id === 'Kerbol' ? b : (b.parentBody.parentBody && b.parentBody.parentBody.id === 'Kerbol' ? b.parentBody : null);
      const legs = [];
      if (b.parentBody.id === home) legs.push({ from: home, to: b.id, cap: low });
      else if (planet) {
        legs.push({ from: home, to: planet.id, cap: planet.gas ? planet.atmo + 20000 : planet.hasAtmo ? planet.atmo + 10000 : Math.max(10000, Math.round(planet.radius * 0.07 / 1000) * 1000) });
        if (planet !== b) legs.push({ from: planet.id, to: b.id, cap: low, park: legs[0].cap });
      }
      for (const l of legs) {
        const r = Mission.leg(world, { type: 'transfer', from: l.from, to: l.to, park: l.park != null ? l.park / 1000 : park, capture: l.cap / 1000, pick: 'cheapest' }, at);
        if (r.error) { error = r.error; break; }
        dv += r.dv; days += (r.t1 - r.t0) / 21600; at = r.t1;
      }
      rec.transfer = error ? { error: error } : { dv: dv, days: days, legs: legs.length };
      rows.push(rec);
    }
    return rows;
  }

  return { orbitOfState: orbitOfState, turnAngle: turnAngle, periapsisForTurn: periapsisForTurn, flyby: flyby, pass: pass, periapsisFor: periapsisFor, aerobrake: aerobrake,
    lifetime: lifetime, burnSchedule: burnSchedule, deltaVMap: deltaVMap };
});
