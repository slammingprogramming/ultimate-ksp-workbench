// SPDX-License-Identifier: AGPL-3.0-or-later
/* Air route planner (KSPAirRoute). Pure logic, no DOM access.
 *
 * Plans a flight of a fixed-wing or propeller craft between two points on a body with air: the take-off run and the climb out, the climb to cruise, the cruise (the speed and
 * altitude chosen for the objective), the descent, the approach and the landing roll, with the time, the distance, the fuel, the speeds to fly and the runway length needed at each end;
 * a round trip with the time on the ground; and a search for flat strips long enough to land on.
 *
 * It uses what the Aircraft tab uses: Aero.level (the game's lift, drag and thrust solved for straight and level flight at an altitude and speed), Aero.takeoff, Aero.speeds and
 * the landing of Sim.landing, with these additions that are this tool's own:
 *  - the climb is flown at the speed that gives the best climb rate at every altitude, engines at full throttle, with the mass falling as the propellant burns;
 *  - the cruise is solved again every few steps as the craft gets lighter; the lift needed is cut by the centrifugal relief of the speed round the planet (and by the planet's own
 *    spin for an eastward flight: the atmosphere turns with the planet, so there is no wind; the surface speed is the air speed);
 *  - the descent is a power-off glide at the cruise speed (at most 1.6 times the best glide speed): the angle is the arctangent of drag over lift; idle fuel is not counted;
 *  - the approach is a 3 degree path (or the glide angle if that is steeper) from `approachHeight` above the runway at 1.3 times the stall speed with the gear down, with the
 *    thrust the path needs; the landing roll is Sim.landing's with the wheel brakes;
 *  - fuel for the reserve is held back; cruise altitudes run up to the ceiling.
 * The fastest plan is the one with the least total time among the plans that reach the destination with the reserve left; "efficient" is the one with the least fuel; "balanced" is the
 * fastest among those within a quarter of the least fuel. No wind, no weather, no air traffic: the real flight needs eyes. Not compared with flights in the game.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./aero.js'), require('./flightsim.js'), require('./data.js'), require('./chassis.js'));
  else root.KSPAirRoute = factory(root.KSPAero, root.KSPFlightSim, root.KSPData, root.KSPChassis);
})(typeof self !== 'undefined' ? self : this, function (Aero, Sim, Data, Chassis) {
  'use strict';

  const D2R = Math.PI / 180, G0 = 9.80665;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  /** Runways known from the player's own saves (a vessel landed on them): the west end of the KSC runway. The length is from the wiki and was not measured here; edit it. */
  const SITES = [
    { id: 'ksc', name: 'KSC runway (west end, facing east)', body: 'Kerbin', lat: -0.0486, lon: -74.72447, alt: 70, heading: 90, length: 2500, width: 70, note: 'position from a vessel landed on the runway in the saves; length from the wiki, not measured here' },
  ];

  // ---- geometry ------------------------------------------------------------------------------------------------------------------
  /** Great circle between two points on a sphere of radius R: { dist (m), bearing0, bearing1 (deg true at the start and at the end), at(frac) -> { lat, lon, bearing } }. */
  function greatCircle(R, a, b) {
    const f1 = a.lat * D2R, f2 = b.lat * D2R, l1 = a.lon * D2R, dl = (b.lon - a.lon) * D2R;
    const v = (lat, lon) => [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
    const A = v(f1, l1), B = v(f2, b.lon * D2R), dotAB = clamp(A[0] * B[0] + A[1] * B[1] + A[2] * B[2], -1, 1), ang = Math.acos(dotAB);
    const brg = (la1, lo1, la2, lo2) => { const d = lo2 - lo1; return ((Math.atan2(Math.sin(d) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(d)) / D2R) + 360) % 360; };
    const bearing0 = ang < 1e-12 ? 0 : brg(f1, l1, f2, b.lon * D2R);
    const bearing1 = ang < 1e-12 ? 0 : (brg(f2, b.lon * D2R, f1, l1) + 180) % 360;
    const at = (t) => {
      if (ang < 1e-12) return { lat: a.lat, lon: a.lon, bearing: 0 };
      const sa = Math.sin((1 - t) * ang) / Math.sin(ang), sb = Math.sin(t * ang) / Math.sin(ang);
      const x = sa * A[0] + sb * B[0], y = sa * A[1] + sb * B[1], z = sa * A[2] + sb * B[2];
      const lat = Math.asin(clamp(z, -1, 1)), lon = Math.atan2(y, x);
      const t2 = Math.min(1, t + 0.001), sa2 = Math.sin((1 - t2) * ang) / Math.sin(ang), sb2 = Math.sin(t2 * ang) / Math.sin(ang);
      const p2 = [Math.asin(clamp(sa2 * A[2] + sb2 * B[2], -1, 1)), Math.atan2(sa2 * A[1] + sb2 * B[1], sa2 * A[0] + sb2 * B[0])];
      return { lat: lat / D2R, lon: lon / D2R, bearing: t >= 1 ? bearing1 : brg(lat, lon, p2[0], p2[1]) };
    };
    return { dist: ang * R, angle: ang, bearing0: bearing0, bearing1: bearing1, at: at };
  }

  /** Surface speed of the planet's spin at the equator (m/s): the air turns with it, so it is not a wind, but it eases the weight of an eastward flight. */
  const spinSpeed = (body) => (body.rot ? (2 * Math.PI * body.radius) / body.rot : 0);

  /** The share of its weight the wings must carry at ground speed V (m/s) on a heading (deg) at latitude `lat`, the centrifugal relief of going round the planet in its spin included. */
  function loadFactor(body, alt, V, bearing, lat) {
    const g = body.gm / Math.pow(body.radius + alt, 2), w = spinSpeed(body) * Math.cos((lat || 0) * D2R);
    const east = Math.sin((bearing || 0) * D2R);
    return clamp(1 - (V * V + 2 * V * w * east) / (g * (body.radius + alt)), 0.05, 1.6);
  }

  // ---- the craft ------------------------------------------------------------------------------------------------------------------
  /** The craft with the gear up (to fly) and down (for take-off and landing). o: the options the Aircraft tab builds with (mode, rpm, blade, forward, up). */
  function models(craft, o, fuel) {
    const b = Object.assign({}, o || {}, { fuel: fuel });
    return { up: Aero.build(craft, Object.assign({}, b, { gear: 'up' })), down: Aero.build(craft, Object.assign({}, b, { gear: 'down' })) };
  }

  const ceilingOf = (body) => (Data.ATMOSPHERES[body.id] || { depth: 0 }).depth;

  /** A level-flight solver with a small cache, for one model on one body. */
  function solver(model, body) {
    const cache = new Map();
    return (alt, V, f, load) => {
      const key = Math.round(alt / 50) + '|' + Math.round(V) + '|' + Math.round(f * 200) + '|' + Math.round(load * 100);
      let r = cache.get(key);
      if (!r) { r = Aero.level(model, body, alt, V, { fuel: f, load: load }); cache.set(key, r); }
      return r;
    };
  }

  /** The propellant flow (t/s) or charge flow (per s) of a solved level flight at the throttle it needs. */
  function flowOf(lv) {
    const share = lv.thrustAvailable > 0 ? clamp(lv.thrustNeeded / lv.thrustAvailable, 0, 1) : 0;
    const t = lv.fuelFlow * share;
    if (t > 0) return { t: t, ec: 0 };
    return { t: 0, ec: (lv.ec || 0) * (lv.rotors ? 1 : share) };
  }

  /** Field lengths and the speeds of take-off and landing at a place of height `alt` with the tanks at fraction f. */
  function fields(craft, body, o, alt, f, mUp, mDn) {
    o = o || {};
    const pitch = o.pitch === undefined ? 8 : o.pitch, mu = o.mu === undefined ? 0.03 : o.mu;
    const out = { alt: alt };
    const to = Aero.takeoff(mDn, body, { alt: alt, fuel: f, pitch: pitch, mu: mu });
    if (to) {
      // after lift-off the climb out to the obstacle height at 1.2 times the lift-off speed
      const v2 = to.vRotate * 1.2, lv = Aero.level(mDn, body, alt + 15, v2, { fuel: f }), cl = lv.ok ? Aero.climb(lv) : null;
      const obstacle = o.obstacle === undefined ? 15 : o.obstacle, clearDist = cl && cl.gamma > 0.2 ? obstacle / Math.tan(cl.gamma * D2R) : null;
      out.takeoff = { roll: to.distance, time: to.time, vRotate: to.vRotate, v2: v2, climbAngle: cl ? cl.gamma : null, clear: clearDist, field: clearDist === null ? null : to.distance + clearDist, pitch: pitch };
    } else out.takeoff = null;
    const ld = Sim.landing(craft, body, { fuel: Math.max(0.05, f), alt: alt, brake: o.brake, obstacle: o.obstacle, forward: o.forward, up: o.up, alphaMax: o.alphaMax });
    out.landing = ld && ld.ok ? { vStall: ld.vStall, vApproach: ld.vApproach, vTouchdown: ld.vTouchdown, glideAngle: ld.glideAngle, sink: ld.sinkRate, air: ld.airDistance, roll: ld.rollBraking, rollCoasting: ld.rollCoasting, field: ld.total, ld: ld.ld, time: ld.timeBraking } : null;
    out.landingReason = ld && !ld.ok ? ld.reason : null;
    return out;
  }

  // ---- phases ---------------------------------------------------------------------------------------------------------------------
  /**
   * The climb from altitude alt0 up to `top` at the best rate at every height, in steps of dh. Each row: { alt, V, rate, gamma, t, x, burn (t of propellant), ec }.
   * The speed is searched from the previous step's best by hill climbing; the load factor follows the heading. Stops at the height where the best rate falls under 0.5 m/s.
   */
  function climbProfile(model, body, lv, alt0, top, f0, F1, bearing, lat, dh, vStart) {
    const rows = [{ alt: alt0, V: vStart || 0, rate: 0, gamma: 0, t: 0, x: 0, burn: 0, ec: 0 }];
    let t = 0, x = 0, burn = 0, ec = 0, V = vStart || 0;
    const speedList = []; for (let v = 20; v <= 1500; v *= 1.12) speedList.push(Math.round(v));
    for (let alt = alt0; alt < top; alt += dh) {
      const am = alt + dh / 2, f = clamp(f0 - burn / Math.max(1e-9, F1), 0, 1);
      const eval1 = (v) => { const L = lv(am, v, f, loadFactor(body, am, v, bearing, lat)); if (!L.ok || L.excess <= 0) return null; const c = Aero.climb(L); return { v: v, lv: L, rate: c.rate, gamma: c.gamma }; };
      let best = null;
      if (V > 0) {                                                        // hill climb from the last speed
        best = eval1(V);
        for (let it = 0; it < 12; it++) {
          const up = eval1(V * 1.06), dn = eval1(V / 1.06);
          const cand = [best, up, dn].filter(Boolean).sort((a, b) => b.rate - a.rate)[0];
          if (!cand || cand === best) break;
          best = cand; V = cand.v;
        }
      }
      if (!best || best.rate < 1) {                                       // a full scan when the hill climb has nothing
        best = null;
        for (const v of speedList) { const c = eval1(v); if (c && (!best || c.rate > best.rate)) best = c; }
        if (best) V = best.v;
      }
      if (!best || best.rate < 0.5) break;
      const dt = dh / best.rate, fl = flowOf(best.lv);
      t += dt; x += best.v * Math.cos(best.gamma * D2R) * dt; burn += fl.t * dt; ec += fl.ec * dt;
      rows.push({ alt: alt + dh, V: best.v, rate: best.rate, gamma: best.gamma, t: t, x: x, burn: burn, ec: ec, mach: best.lv.mach, trimmed: best.lv.trimmed !== false });
    }
    return rows;
  }

  const rowAt = (rows, alt) => {
    if (alt <= rows[0].alt) return rows[0];
    for (let i = 1; i < rows.length; i++) if (alt <= rows[i].alt) { const a = rows[i - 1], b = rows[i], u = (alt - a.alt) / ((b.alt - a.alt) || 1); const lerp = (k) => a[k] + (b[k] - a[k]) * u; return { alt: alt, V: lerp('V'), rate: lerp('rate'), gamma: lerp('gamma'), t: lerp('t'), x: lerp('x'), burn: lerp('burn'), ec: lerp('ec'), mach: lerp('mach') }; }
    return rows[rows.length - 1];
  };

  /** Cruise for `dist` metres at (alt, V): steps of equal distance, the trim solved again as the mass falls. Returns { ok, t, burn, ec, ld, throttle, mach, alpha }. */
  function cruiseLeg(lv, body, alt, V, dist, f0, F1, bearing, lat, steps) {
    let burn = 0, ec = 0, t = 0, ldSum = 0, thSum = 0, mach = 0, alpha = 0, loose = 0;
    const dx = dist / steps;
    for (let i = 0; i < steps; i++) {
      const f = clamp(f0 - burn / Math.max(1e-9, F1), 0, 1);
      const L = lv(alt, V, f, loadFactor(body, alt, V, bearing, lat));
      if (!L.ok || L.thrustAvailable < L.thrustNeeded * 0.999) return { ok: false, reason: !L.ok ? L.reason : 'not enough thrust', t: t, burn: burn };
      const fl = flowOf(L), dt = dx / V;
      if (!(fl.t > 0) && !(fl.ec > 0)) return { ok: false, reason: 'no propellant flow found', t: t, burn: burn };
      t += dt; burn += fl.t * dt; ec += fl.ec * dt; ldSum += L.ld; thSum += L.throttle; mach = L.mach; alpha = L.alpha;
      if (L.trimmed === false) loose++;
    }
    return { ok: true, t: t, burn: burn, ec: ec, ld: ldSum / steps, throttle: thSum / steps, mach: mach, alpha: alpha, loose: loose / steps };
  }

  // ---- the plan -------------------------------------------------------------------------------------------------------------------
  /**
   * Plan a flight. from / to: { lat, lon, alt (m, runway height), heading? }; body: a world record { id, radius, gm, rot, atmo }. o:
   *   objective 'fastest' | 'efficient' | 'balanced', fuel (fraction of the saved propellant aboard, 1), reserve (share of the propellant held back, 0.1), approachHeight (m, 300),
   *   build (options for Aero.build: mode, rpm, blade, forward, up), pitch / mu (take-off), brake (wheel-brake friction for the landing roll), maxAlt (m), dh (m, climb step), exact: more cruise steps.
   * Returns { ok, reason?, ... } with the legs, totals, speeds, the runway lengths and the options considered.
   */
  function plan(craft, body, from, to, o) {
    o = Object.assign({ objective: 'fastest', fuel: 1, reserve: 0.1, approachHeight: 300, dh: 0 }, Object.fromEntries(Object.entries(o || {}).filter((e) => e[1] !== undefined)));
    if (!(Data.ATMOSPHERES[body.id])) return { ok: false, reason: body.id + ' has no atmosphere to fly in.' };
    const gc = greatCircle(body.radius, from, to);
    const m = models(craft, o.build, o.fuel), mUp = m.up, mDn = m.down;
    if (!mUp.engines.length && !mUp.rotors.length) return { ok: false, reason: 'This craft has no engine or rotor to fly with.' };
    const fz = Aero.ready(mUp, o.fuel), mass0 = fz.mass, fuel0 = fz.fuel;
    const F1 = Aero.ready(mUp, 1).fuel;                                      // propellant of the full saved tanks
    const electric = !(F1 > 0);
    const bearing = gc.dist > 1 ? gc.bearing0 : 0, lat = (from.lat + to.lat) / 2, fAlt = from.alt || 0, tAlt = to.alt || 0;
    const top = Math.min(o.maxAlt || Infinity, ceilingOf(body) * 0.98);
    const lv = solver(mUp, body);
    const fl = fields(craft, body, Object.assign({}, o, o.build || {}), fAlt, o.fuel, mUp, mDn);
    const out = { ok: false, body: body.id, gc: { dist: gc.dist, bearing0: gc.bearing0, bearing1: gc.bearing1 }, from: from, to: to, fields: fl, mass0: mass0, fuelMass: fuel0, electric: electric, fuelFraction: o.fuel, objective: o.objective };
    if (!fl.takeoff) { out.reason = 'The craft cannot take off from ' + body.id + ' at this height with this pitch and friction (it never reaches lift-off speed).'; return out; }
    // fuel and charge budget
    const budgetT = fuel0 * (1 - o.reserve), budgetEc = mUp.ecCap * (1 - o.reserve);
    // the roll and the climb out
    const tt = Aero.thrust(mDn, Aero.env(body, fAlt), fl.takeoff.vRotate / 2, 1, fl.takeoff.pitch);
    const burnRoll = (tt.mdot || 0) * fl.takeoff.time, ecRoll = (tt.ec || 0) * fl.takeoff.time;
    const dh = o.dh || Math.max(100, Math.round((Math.min(top, 25000) - fAlt) / 60 / 50) * 50);
    // the climb table up to the ceiling at the start mass (fuel after the roll)
    const fAfterRoll = clamp(o.fuel - burnRoll / Math.max(1e-9, F1), 0, 1);
    const vStart = fl.takeoff.v2;
    const climb = climbProfile(mUp, body, lv, fAlt, top, fAfterRoll, F1, bearing, lat, dh, vStart);
    const ceiling = climb[climb.length - 1].alt;
    out.ceiling = ceiling;
    if (climb.length < 2) { out.reason = 'The craft cannot climb after take-off (the best climb rate is under 0.5 m/s at once).'; return out; }
    // the landing at the other end (mass after the flight is unknown: use 25% propellant for the speeds and the roll)
    const fLand = Math.max(0.05, Math.min(0.3, o.fuel * (o.reserve + 0.15)));
    const flEnd = fields(craft, body, Object.assign({}, o, o.build || {}), tAlt, fLand, mUp, mDn);
    out.fieldsEnd = flEnd;
    if (!flEnd.landing) { out.reason = 'The craft cannot land: ' + (flEnd.landingReason || 'no stall speed found with the gear down.'); return out; }
    const vApp = flEnd.landing.vApproach, gammaApp = Math.max(3, flEnd.landing.glideAngle || 3);
    const hApp = o.approachHeight, dApp = hApp / Math.tan(gammaApp * D2R), vsApp = vApp * Math.sin(gammaApp * D2R), tApp = hApp / vsApp;
    // thrust for the approach: level thrust at the approach speed minus the weight component down the path
    const mApp = Aero.ready(mDn, fLand);
    const lApp = Aero.level(mDn, body, tAlt + hApp / 2, vApp, { fuel: fLand });
    let burnApp = 0, ecApp = 0;
    if (lApp.ok) { const need = Math.max(0, lApp.thrustNeeded - lApp.W * Math.sin(gammaApp * D2R)); const share = lApp.thrustAvailable > 0 ? clamp(need / lApp.thrustAvailable, 0, 1) : 0; burnApp = lApp.fuelFlow * share * tApp; ecApp = (lApp.ec || 0) * (lApp.rotors ? 1 : share) * tApp; }
    // the glide at the end of the cruise (a descent table by altitude): at the cruise speed, at most 1.6 times the best glide speed of the landing mass
    const descent = (alt, V) => {
      const hA = tAlt + hApp;
      if (alt <= hA + 1) return { x: 0, t: 0, V: V };
      let x = 0, t = 0, vv = V;
      const steps = 8;
      for (let i = 0; i < steps; i++) {
        const a1 = alt - ((alt - hA) * (i + 0.5)) / steps, L = lv(a1, vv, fLand, loadFactor(body, a1, vv, gc.bearing1, lat));
        let ld = L.ok ? L.ld : 8;
        if (!L.ok) { const g = Aero.speeds(mUp, body, a1, { fuel: fLand }); if (g && g.glide) { vv = g.glide.V; ld = g.glide.ld; } }
        const gam = Math.atan(1 / Math.max(2, ld)), dh2 = (alt - hA) / steps;
        x += dh2 / Math.tan(gam); t += dh2 / (vv * Math.sin(gam));
      }
      return { x: x, t: t, V: vv };
    };
    // candidates: altitudes x speeds
    const options = [];
    const budget = (burnT, burnEc) => (electric ? burnEc <= budgetEc : burnT <= budgetT);
    const altList = [];
    for (let k = 0; k < 12; k++) altList.push(Math.round((fAlt + ((ceiling - fAlt) * (k + 1)) / 12) / 100) * 100);
    const altSet = Array.from(new Set(altList.concat([clamp(Math.round(Math.min(3000 + fAlt, ceiling) / 100) * 100, fAlt + 100, ceiling)]))).filter((a) => a > fAlt + 50 && a <= ceiling + 1).sort((a, b) => a - b);
    for (const alt of altSet) {
      const cl = rowAt(climb, alt);
      const sp = Aero.speeds(mUp, body, alt, { fuel: Math.max(fLand, fAfterRoll * 0.6) });
      if (!sp || !sp.vmax) continue;
      const vLow = Math.max(sp.stall * 1.15, sp.range ? sp.range.V * 0.9 : sp.stall * 1.3), vHigh = sp.vmax;
      const speedsHere = []; for (let k = 0; k <= 7; k++) speedsHere.push(vLow * Math.pow(vHigh / Math.max(vLow, 1), k / 7));
      for (const V0 of speedsHere) {
        const V = Math.round(V0);
        const ds = descent(alt, Math.min(V, (sp.glide ? sp.glide.V : V) * 1.6));
        const xCruise = gc.dist - cl.x - ds.x - dApp;
        if (xCruise < 0) continue;
        const f1 = clamp(fAfterRoll - cl.burn / Math.max(1e-9, F1), 0, 1);
        const cr = xCruise > 1000 ? cruiseLeg(lv, body, alt, V, xCruise, f1, F1, bearing, lat, 6) : { ok: true, t: 0, burn: 0, ec: 0, ld: 0, throttle: 0, mach: 0 };
        if (!cr.ok) continue;
        const burnT = burnRoll + cl.burn + cr.burn + burnApp, burnEc = ecRoll + cl.ec + cr.ec + ecApp;
        const time = fl.takeoff.time + cl.t + cr.t + ds.t + tApp + flEnd.landing.time;
        options.push({ alt: alt, V: V, mach: cr.mach, time: time, burn: burnT, ec: burnEc, ok: budget(burnT, burnEc), xCruise: xCruise, ld: cr.ld, loose: cr.loose || 0 });
      }
    }
    // a route too short for any cruise: climb to the height where the climb and the descent fill it
    if (!options.length) {
      let alt = null;
      for (const r of climb) { const ds = descent(r.alt, climb[climb.length - 1].V); if (r.x + ds.x + dApp <= gc.dist) alt = r.alt; }
      if (alt !== null && alt > fAlt + 50) {
        const cl = rowAt(climb, alt), ds = descent(alt, rowAt(climb, alt).V);
        const burnT = burnRoll + cl.burn + burnApp, burnEc = ecRoll + cl.ec + ecApp;
        options.push({ alt: alt, V: cl.V, mach: cl.mach, time: fl.takeoff.time + cl.t + ds.t + tApp + flEnd.landing.time, burn: burnT, ec: burnEc, ok: budget(burnT, burnEc), xCruise: Math.max(0, gc.dist - cl.x - ds.x - dApp), ld: 0, shortRoute: true });
      }
    }
    out.options = options;
    // the range the craft has at best (for the message when the route is too long)
    // an option whose cruise needs more pitch control than the craft has (the elevators at their stops) is only used when nothing trims
    const fed = options.filter((x) => x.ok), steady = fed.filter((x) => !(x.loose > 0));
    const feasible = steady.length ? steady : fed;
    out.warnings = [];
    if (fed.length && !steady.length) out.warnings.push('Every cruise altitude and speed that fits asks for more pitch control than the craft has (the elevators are at their stops), so the plan is optimistic: the model cannot trim this craft there.');
    else if (fed.length > steady.length) out.warnings.push((fed.length - steady.length) + ' of ' + fed.length + ' cruise options were left out because the craft cannot trim there (the elevators run out).');
    if (!feasible.length) {
      out.reason = options.length ? 'The route is longer than the craft can fly with a ' + Math.round(o.reserve * 100) + '% reserve: every cruise altitude and speed tried needs more ' + (electric ? 'charge' : 'propellant') + ' than the ' + (electric ? 'batteries hold' : 'tanks hold') + '.' : 'No cruise altitude and speed fits: the craft cannot fly level above ' + Math.round(fAlt) + ' m or the route is too short to climb.';
      const best = options.length ? options.slice().sort((a, b) => (electric ? a.ec - b.ec : a.burn - b.burn))[0] : null;
      if (best) {
        const used = electric ? best.ec : best.burn, have = electric ? budgetEc : budgetT;
        // longest route at that altitude and speed: scale the cruise distance
        const perM = best.xCruise > 1000 ? (used - (electric ? ecRoll + rowAt(climb, best.alt).ec + ecApp : burnRoll + rowAt(climb, best.alt).burn + burnApp)) / best.xCruise : null;
        out.shortfall = { needed: used, have: have, ratio: used / Math.max(1e-9, have), bestAlt: best.alt, bestV: best.V, maxRange: perM && perM > 0 ? Math.max(0, gc.dist - (used - have) / perM) : null };
        out.stops = out.shortfall.maxRange ? Math.ceil(gc.dist / out.shortfall.maxRange) - 1 : null;
      }
      return out;
    }
    const key = { fastest: (x) => x.time, efficient: (x) => (electric ? x.ec : x.burn), balanced: (x) => x.time };
    let chosen;
    if (o.objective === 'efficient') chosen = feasible.slice().sort((a, b) => key.efficient(a) - key.efficient(b))[0];
    else if (o.objective === 'balanced') { const least = Math.min(...feasible.map(key.efficient)); chosen = feasible.filter((x) => key.efficient(x) <= least * 1.25).sort((a, b) => a.time - b.time)[0]; }
    else chosen = feasible.slice().sort((a, b) => a.time - b.time)[0];
    // the chosen plan again, in more steps
    const cl = rowAt(climb, chosen.alt);
    const f1 = clamp(fAfterRoll - cl.burn / Math.max(1e-9, F1), 0, 1);
    const spC = Aero.speeds(mUp, body, chosen.alt, { fuel: fLand });
    const ds = descent(chosen.alt, Math.min(chosen.V, (spC && spC.glide ? spC.glide.V : chosen.V) * 1.6));
    const xCruise = Math.max(0, gc.dist - cl.x - ds.x - dApp);
    const cr = xCruise > 1000 ? cruiseLeg(lv, body, chosen.alt, chosen.V, xCruise, f1, F1, bearing, lat, 24) : { ok: true, t: 0, burn: 0, ec: 0, ld: 0, throttle: 0, mach: 0, alpha: 0 };
    if (!cr.ok) { out.reason = 'The chosen cruise failed when solved in finer steps: ' + cr.reason; return out; }
    const legs = [];
    const add = (name, dist, time, burn, ec, a0, a1, V, note) => legs.push({ name: name, dist: dist, time: time, burn: burn, ec: ec, alt0: a0, alt1: a1, V: V, note: note || '' });
    add('Take-off roll', fl.takeoff.roll, fl.takeoff.time, burnRoll, ecRoll, fAlt, fAlt, fl.takeoff.vRotate, 'full throttle, lift-off at ' + Math.round(fl.takeoff.vRotate) + ' m/s');
    add('Climb', cl.x, cl.t, cl.burn, cl.ec, fAlt, chosen.alt, cl.V, 'best climb rate at each height (' + Math.round(climb[1].V) + ' m/s low down, ' + Math.round(cl.V) + ' m/s at the top)');
    if (xCruise > 1) add('Cruise', xCruise, cr.t, cr.burn, cr.ec, chosen.alt, chosen.alt, chosen.V, 'Mach ' + (cr.mach || 0).toFixed(2) + ', throttle ' + Math.round((cr.throttle || 0) * 100) + '%, lift to drag ' + (cr.ld || 0).toFixed(1));
    add('Descent', ds.x, ds.t, 0, 0, chosen.alt, tAlt + hApp, ds.V, 'engines idle, glide at ' + Math.round(ds.V) + ' m/s');
    add('Approach', dApp, tApp, burnApp, ecApp, tAlt + hApp, tAlt, vApp, gammaApp.toFixed(1) + '° path at ' + Math.round(vApp) + ' m/s, sink ' + vsApp.toFixed(1) + ' m/s');
    add('Landing roll', flEnd.landing.roll, flEnd.landing.time, 0, 0, tAlt, tAlt, flEnd.landing.vTouchdown, 'touchdown at ' + Math.round(flEnd.landing.vTouchdown) + ' m/s, wheel brakes');
    const tot = legs.reduce((a, l) => ({ time: a.time + l.time, burn: a.burn + l.burn, ec: a.ec + l.ec }), { time: 0, burn: 0, ec: 0 });
    let T = 0;
    const wps = [{ name: 'Lift-off', lat: from.lat, lon: from.lon, alt: fAlt, t: fl.takeoff.time, bearing: gc.bearing0 }];
    let xAcc = 0;
    const along = (x) => gc.at(clamp(x / Math.max(1, gc.dist), 0, 1));
    const topClimb = along(cl.x), startDescent = along(gc.dist - ds.x - dApp), finalApp = along(gc.dist - dApp);
    T = fl.takeoff.time + cl.t;
    wps.push({ name: 'Top of climb', lat: topClimb.lat, lon: topClimb.lon, alt: chosen.alt, t: T, bearing: topClimb.bearing, x: cl.x });
    T += cr.t;
    wps.push({ name: 'Start of descent', lat: startDescent.lat, lon: startDescent.lon, alt: chosen.alt, t: T, bearing: startDescent.bearing, x: gc.dist - ds.x - dApp });
    T += ds.t;
    wps.push({ name: 'Final approach', lat: finalApp.lat, lon: finalApp.lon, alt: tAlt + hApp, t: T, bearing: gc.bearing1, x: gc.dist - dApp });
    T += tApp;
    wps.push({ name: 'Touchdown', lat: to.lat, lon: to.lon, alt: tAlt, t: T, bearing: gc.bearing1, x: gc.dist });
    void xAcc;
    const used = electric ? tot.ec : tot.burn, have = electric ? mUp.ecCap : fuel0;
    const looseClimb = climb.filter((r, i) => i > 0 && r.trimmed === false).length / Math.max(1, climb.length - 1);
    if (looseClimb > 0.2) out.warnings.push(Math.round(looseClimb * 100) + '% of the climb is flown with the elevators at their stops (not trimmed), so its time and propellant are optimistic.');
    if (cr.loose > 0 && steady.length === 0) out.cruise.loose = cr.loose;
    out.ok = true;
    out.chosen = chosen;
    out.legs = legs;
    out.waypoints = wps;
    out.totals = { time: tot.time, burn: tot.burn, ec: tot.ec, used: used, have: have, leftShare: have > 0 ? 1 - used / have : 0, distance: gc.dist, mass1: mass0 - tot.burn };
    out.cruise = { alt: chosen.alt, V: chosen.V, mach: cr.mach, throttle: cr.throttle, ld: cr.ld, alpha: cr.alpha, loose: cr.loose || 0, dist: xCruise, load: loadFactor(body, chosen.alt, chosen.V, bearing, lat) };
    out.speeds = { vRotate: fl.takeoff.vRotate, v2: fl.takeoff.v2, climbLow: climb[1].V, climbTop: cl.V, cruise: chosen.V, descent: ds.V, approach: vApp, touchdown: flEnd.landing.vTouchdown, stallLanding: flEnd.landing.vStall };
    out.runway = {
      takeoffRoll: fl.takeoff.roll, takeoffField: fl.takeoff.field, takeoffRecommended: fl.takeoff.field ? fl.takeoff.field * 1.3 : fl.takeoff.roll * 1.5,
      landingRoll: flEnd.landing.roll, landingField: flEnd.landing.field, landingRecommended: flEnd.landing.field * 1.5, landingRollRecommended: flEnd.landing.roll * 1.5,
    };
    // turning round in the air: a sustained turn at the cruise speed
    try { const tn = Aero.turn(mUp, body, chosen.alt, chosen.V, { fuel: fLand, load: out.cruise.load }); out.uturn = tn.ok ? { radius: tn.sustained.radius, time: tn.sustained.rate > 0 ? 180 / tn.sustained.rate : null, rate: tn.sustained.rate, bank: tn.sustained.bank, n: tn.sustained.n, instantRadius: tn.instant.radius } : null; } catch (e) { out.uturn = null; }
    return out;
  }

  /**
   * Out and back: the outward plan, the time on the ground (`groundMin` minutes; with `refuel` the tanks are full again, otherwise the return flies on what is left), and the return plan.
   * Returns { ok, out, back, groundS, totals, reason? }.
   */
  function roundTrip(craft, body, a, b, o) {
    o = Object.assign({ groundMin: 30, refuel: true, fuel: 1 }, o || {});
    const out = plan(craft, body, a, b, o);
    if (!out.ok) return { ok: false, reason: 'Outward flight: ' + out.reason, out: out };
    let fBack = o.fuel;
    if (!o.refuel && !out.electric) fBack = clamp(o.fuel - out.totals.burn / Math.max(1e-9, Aero.ready(models(craft, o.build, 1).up, 1).fuel), 0, 1);
    const back = plan(craft, body, b, a, Object.assign({}, o, { fuel: fBack }));
    if (!back.ok) return { ok: false, reason: 'Return flight: ' + back.reason, out: out, back: back };
    const groundS = o.groundMin * 60;
    return { ok: true, out: out, back: back, groundS: groundS, totals: { time: out.totals.time + groundS + back.totals.time, burn: out.totals.burn + back.totals.burn, distance: out.totals.distance + back.totals.distance }, refuel: o.refuel };
  }

  // ---- places to land ---------------------------------------------------------------------------------------------------------------
  /**
   * How flat a strip is: `length` m long along `heading` (deg true) through (lat, lon), measured with a height function (the exact ground of the terrain pack). Samples every `step`
   * metres; returns { ok, slope: { max, p90, mean } (deg between samples), rise (largest height difference end to end, m), relief (highest minus lowest, m), grade (end to end, deg),
   * lat0, lon0, lat1, lon1, alt (mean height) }. P = KSPPqs (offset, profile).
   */
  function strip(fn, R, P, lat, lon, heading, length, step) {
    step = step || Math.max(10, length / 120);
    const h = heading * D2R, dE = (Math.sin(h) * length) / 2, dN = (Math.cos(h) * length) / 2;
    const a = P.offset(R, lat, lon, -dE, -dN), b = P.offset(R, lat, lon, dE, dN);
    const pr = P.profile(fn, R, [a.lat, a.lon], [b.lat, b.lon], step);
    const sl = pr.slope.slice().sort((x, y) => x - y), n = sl.length;
    const hs = pr.height, hmax = Math.max(...hs), hmin = Math.min(...hs);
    const mean = hs.reduce((x, y) => x + y, 0) / hs.length;
    return { slope: { max: pr.maxSlope, p90: sl[Math.min(n - 1, Math.floor(n * 0.9))], mean: sl.reduce((x, y) => x + y, 0) / n }, rise: hs[hs.length - 1] - hs[0], relief: hmax - hmin, grade: Math.atan((hs[hs.length - 1] - hs[0]) / Math.max(1, pr.length)) / D2R, lat0: a.lat, lon0: a.lon, lat1: b.lat, lon1: b.lon, alt: mean, length: pr.length };
  }

  /**
   * Search the ground round (lat, lon) within radiusKm for flat strips at least `length` m long: a generator (it yields { done, total } now and then) that returns the best strips,
   * flattest first. Each grid point is tried along `headings` directions. A strip passes when no step is steeper than maxSlope degrees, the end-to-end grade is under maxGrade and
   * the relief under maxRelief; `dry` drops strips whose mean height is at or below sea level. opts: gridKm (spacing, default radius/8), headings (4), maxSlope (4), maxGrade (1.5), maxRelief (6), count (10), dry (true).
   */
  function* findStripsGen(fn, R, P, lat, lon, radiusKm, length, opts) {
    opts = Object.assign({ headings: 4, maxSlope: 4, maxGrade: 1.5, maxRelief: 8, count: 10, dry: true }, opts || {});
    const spacing = (opts.gridKm || Math.max(0.2, radiusKm / 8)) * 1000, n = Math.max(1, Math.round((radiusKm * 1000) / spacing));
    const pts = [];
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (Math.hypot(i, j) * spacing <= radiusKm * 1000) pts.push([i * spacing, j * spacing]);
    const rows = [];
    for (let k = 0; k < pts.length; k++) {
      const c = P.offset(R, lat, lon, pts[k][0], pts[k][1]);
      for (let hI = 0; hI < opts.headings; hI++) {
        const heading = (hI * 180) / opts.headings;
        const s = strip(fn, R, P, c.lat, c.lon, heading, length);
        if (opts.dry && s.alt <= 0.5) continue;
        if (s.slope.max > opts.maxSlope || Math.abs(s.grade) > opts.maxGrade || s.relief > opts.maxRelief) continue;
        rows.push(Object.assign({ lat: c.lat, lon: c.lon, heading: heading, distKm: Math.hypot(pts[k][0], pts[k][1]) / 1000 }, s));
      }
      if (k % 8 === 0) yield { done: k, total: pts.length };
    }
    // flattest first (relief and the steepest step), the near ones before the far
    rows.sort((a, b) => a.relief + a.slope.max * 2 + a.distKm * 0.05 - (b.relief + b.slope.max * 2 + b.distKm * 0.05));
    const keep = [];
    for (const r of rows) { if (keep.every((q) => Math.hypot(q.lat - r.lat, q.lon - r.lon) * D2R * R > length * 0.6)) keep.push(r); if (keep.length >= opts.count) break; }
    return { rows: keep, tried: pts.length * opts.headings };
  }

  return { plan: plan, roundTrip: roundTrip, fields: fields, greatCircle: greatCircle, loadFactor: loadFactor, strip: strip, findStripsGen: findStripsGen, climbProfile: climbProfile, SITES: SITES, spinSpeed: spinSpeed };
});
