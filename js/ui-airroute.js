// SPDX-License-Identifier: AGPL-3.0-or-later
/* Route planner card for the Aircraft tab: the fastest (or thriftiest) flight of a craft from one runway to another, with take-off, climb, cruise, descent, approach and
 * landing, the runway length it needs at both ends, how it turns round, an out-and-back with the time on the ground, and a search for flat strips to land on (with the
 * terrain pack loaded). Uses js/airroute.js; loaded before js/ui-flight.js, which calls KSPAirRouteUI.card(ctx). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const AR = window.KSPAirRoute;
  const h = App.h;
  const f1 = (x) => (isFinite(x) ? x.toFixed(1) : '–');
  const f0 = (x) => (isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');
  const f3 = (x) => (isFinite(x) ? x.toFixed(3) : '–');
  const km = (x) => (x / 1000).toFixed(x < 10000 ? 1 : 0) + ' km';
  const clock = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 3600) > 0 ? Math.floor(s / 3600) + ' h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + ' min' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s'; };
  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const num = (value, onChange, o) => {
    const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: 'any', size: (o && o.size) || 7, 'aria-label': (o && o.label) || 'number' });
    i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); });
    return i;
  };
  const select = (options, value, onChange, label) => {
    const s = h('select', { 'aria-label': label || 'choice' }, options.map((o) => h('option', { value: o[0], text: o[1] })));
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const rows = (list) => h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, list.filter(Boolean).map((x) => h('tr', {}, h('th', { text: x[0] }), h('td', { text: x[1] }))))));

  /** Default state of the card (stored in state.flight.route). */
  const DEFAULTS = { site: 'ksc', from: { lat: -0.0486, lon: -74.72447, alt: 70, length: 2500 }, to: { lat: -0.0486, lon: -50, alt: 70, length: 2500 }, objective: 'fastest', reserve: 10, groundMin: 30, refuel: true, round: false, approach: 300, strip: { km: 40, length: 1200, slope: 4, relief: 8, grade: 1.5 } };

  function sameSite(p, site) { return Math.abs(p.lat - site.lat) < 1e-6 && Math.abs(p.lon - site.lon) < 1e-6; }

  function legTable(r) {
    return h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Phase', 'Distance', 'Time', r.electric ? 'Charge' : 'Propellant t', 'Height m', 'What happens'].map((t) => h('th', { text: t })))),
      h('tbody', {}, r.legs.map((l) => h('tr', {}, [l.name, km(l.dist), clock(l.time), r.electric ? f0(l.ec) : f3(l.burn), f0(l.alt0) + (Math.round(l.alt0) === Math.round(l.alt1) ? '' : ' → ' + f0(l.alt1)), l.note].map((t) => h('td', { text: t })))))));
  }

  function resultView(r, ctx, sites) {
    const items = [];
    if (!r.ok) {
      items.push(h('p', { class: 'status bad', text: r.reason }));
      if (r.shortfall) items.push(h('p', { class: 'hint', text: 'Needs ' + f3(r.shortfall.needed) + ' ' + (r.electric ? 'charge' : 't') + ' of the ' + f3(r.shortfall.have) + ' available at the best altitude (' + f0(r.shortfall.bestAlt) + ' m, ' + f0(r.shortfall.bestV) + ' m/s)' + (r.shortfall.maxRange ? '; the longest hop on that is about ' + km(r.shortfall.maxRange) + (r.stops ? ', so at least ' + r.stops + ' stop(s) to refuel' : '') : '') + '.' }));
      return items;
    }
    const tot = r.totals, a = r.fields, b = r.fieldsEnd, need = r.runway;
    items.push(h('p', { class: 'status ok', text: km(tot.distance) + ' in ' + clock(tot.time) + ', ' + (r.electric ? f0(tot.ec) + ' charge' : f3(tot.burn) + ' t of propellant') + ' (' + Math.round(tot.leftShare * 100) + '% of the load left). Cruise at ' + f0(r.cruise.alt) + ' m, ' + f0(r.cruise.V) + ' m/s (Mach ' + f1(r.cruise.mach) + '), heading ' + f0(r.gc.bearing0) + '° to ' + f0(r.gc.bearing1) + '°.' }));
    (r.warnings || []).forEach((w) => items.push(h('p', { class: 'status bad', text: w })));
    items.push(legTable(r));
    const sFrom = ctx.from.length, sTo = ctx.to.length;
    const verdict = (need_, have) => (have > 0 ? (need_ <= have ? ' (fits the ' + f0(have) + ' m strip)' : ' (the ' + f0(have) + ' m strip is too short)') : '');
    items.push(h('h4', {}, 'Runway the craft needs'));
    items.push(rows([
      ['Take-off, ground roll / to clear ' + (ctx.obstacle || 15) + ' m', f0(need.takeoffRoll) + ' m / ' + (need.takeoffField ? f0(need.takeoffField) : '–') + ' m; with a 30% margin ' + f0(need.takeoffRecommended) + ' m' + verdict(need.takeoffRecommended, sFrom)],
      ['Landing, ground roll with brakes / from clearing ' + (ctx.obstacle || 15) + ' m', f0(need.landingRoll) + ' m / ' + f0(need.landingField) + ' m; with a 50% margin ' + f0(need.landingRecommended) + ' m' + verdict(need.landingRecommended, sTo)],
      ['Speeds', 'lift-off ' + f0(r.speeds.vRotate) + ' m/s, climb-out ' + f0(r.speeds.v2) + ', best climb ' + f0(r.speeds.climbLow) + ' near the ground to ' + f0(r.speeds.climbTop) + ' at the top, cruise ' + f0(r.speeds.cruise) + ', approach ' + f0(r.speeds.approach) + ', touchdown ' + f0(r.speeds.touchdown) + ' (stall with the gear down ' + f0(r.speeds.stallLanding) + ')'],
      ['Landing weight', f1(r.mass0 - tot.burn) + ' t (' + f1(r.mass0) + ' t at take-off)'],
    ]));
    if (r.uturn) items.push(rows([['Turning round at the cruise speed', 'a ' + f1(r.uturn.rate) + '°/s turn at ' + f0(r.uturn.bank) + '° of bank (' + f1(r.uturn.n) + ' g) has a radius of ' + km(r.uturn.radius) + ' and takes ' + clock(r.uturn.time) + ' for 180°; at the tightest the radius is ' + km(r.uturn.instantRadius)]]));
    items.push(h('h4', {}, 'Waypoints along the great circle'));
    items.push(h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Point', 'Latitude', 'Longitude', 'Height m', 'Time', 'Course'].map((t) => h('th', { text: t })))),
      h('tbody', {}, r.waypoints.map((w) => h('tr', {}, [w.name, f1(w.lat) + '°', f1(w.lon) + '°', f0(w.alt), clock(w.t), f0(w.bearing) + '°'].map((t) => h('td', { text: t }))))))));
    void a; void b; void sites;
    const feas = (r.options || []).filter((o) => o.ok).sort((x, y) => x.time - y.time).slice(0, 8);
    if (feas.length) {
      items.push(h('h4', {}, 'Other altitudes and speeds that were tried'));
      items.push(h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Cruise height m', 'Speed m/s', 'Mach', 'Time', r.electric ? 'Charge' : 'Propellant t', 'Lift to drag', 'Out of trim'].map((t) => h('th', { text: t })))),
        h('tbody', {}, feas.map((o) => h('tr', { class: o.alt === r.chosen.alt && o.V === r.chosen.V ? 'sel' : '' }, [f0(o.alt), f0(o.V), f1(o.mach), clock(o.time), r.electric ? f0(o.ec) : f3(o.burn), f1(o.ld), o.loose > 0 ? Math.round(o.loose * 100) + '%' : 'no'].map((t) => h('td', { text: t }))))))));
    }
    return items;
  }

  /**
   * ctx: { craft (parsed), body (world record), state (flight state), build (Aero.build options), changed(), sel (craft id), model }.
   * Returns the card element.
   */
  function card(ctx) {
    const S = ctx.state;
    if (!S.route) S.route = JSON.parse(JSON.stringify(DEFAULTS));
    const R = S.route;
    for (const k of Object.keys(DEFAULTS)) if (R[k] === undefined) R[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
    const body = ctx.body, res = h('div', {}), st = h('div', { class: 'status' });
    const sites = AR.SITES.filter((x) => x.body === body.id);
    const siteOpts = [['custom', 'Type the coordinates']].concat(sites.map((x) => [x.id, x.name]));
    const setSite = (end, id) => {
      const x = sites.find((q) => q.id === id);
      if (!x) return;
      R[end] = { lat: x.lat, lon: x.lon, alt: x.alt, length: x.length };
      ctx.changed();
    };
    const siteOf = (end) => { const x = sites.find((q) => sameSite(R[end], q)); return x ? x.id : 'custom'; };
    const place = (end, label) => h('div', { class: 'row' },
      field(label, select(siteOpts, siteOf(end), (v) => setSite(end, v), label + ' runway')),
      field('Latitude °', num(R[end].lat, (v) => { R[end].lat = v === null ? 0 : Math.max(-90, Math.min(90, v)); ctx.changed(); }, { size: 8, label: label + ' latitude' })),
      field('Longitude °', num(R[end].lon, (v) => { R[end].lon = v === null ? 0 : v; ctx.changed(); }, { size: 8, label: label + ' longitude' })),
      field('Runway height m', num(R[end].alt, (v) => { R[end].alt = v === null ? 0 : v; ctx.changed(); }, { size: 6, label: label + ' runway height' })),
      field('Strip length m', num(R[end].length, (v) => { R[end].length = v === null ? 0 : Math.max(0, v); ctx.changed(); }, { size: 6, label: label + ' strip length' })));

    const opts = () => Object.assign({}, { objective: R.objective, reserve: R.reserve / 100, fuel: ctx.state.fuel, approachHeight: R.approach, pitch: ctx.state.takeoffPitch, mu: ctx.state.mu, brake: ctx.state.landing && ctx.state.landing.brake, obstacle: ctx.state.landing && ctx.state.landing.obstacle, build: ctx.build, groundMin: R.groundMin, refuel: R.refuel });
    const run = () => {
      st.className = 'status'; st.textContent = 'Planning…'; res.replaceChildren();
      setTimeout(() => {
        try {
          const o = opts(), a = { lat: R.from.lat, lon: R.from.lon, alt: R.from.alt }, b = { lat: R.to.lat, lon: R.to.lon, alt: R.to.alt };
          const c = { from: R.from, to: R.to, obstacle: o.obstacle };
          const t0 = Date.now();
          if (R.round) {
            const rt = AR.roundTrip(ctx.craft, body, a, b, o);
            st.className = rt.ok ? 'status ok' : 'status bad'; st.textContent = rt.ok ? 'Out and back: ' + km(rt.totals.distance) + ' flown in ' + clock(rt.totals.time) + ' including ' + clock(rt.groundS) + ' on the ground' + (rt.refuel ? ' (refuelled)' : ' (no refuelling: the way back flies on what is left)') + ', ' + f3(rt.totals.burn) + ' t of propellant in all. (' + (Date.now() - t0) + ' ms)' : rt.reason;
            if (rt.ok) res.replaceChildren(h('h4', {}, 'Outward flight'), ...resultView(rt.out, c, sites), h('h4', {}, 'Return flight'), ...resultView(rt.back, { from: R.to, to: R.from, obstacle: o.obstacle }, sites));
            else if (rt.out && rt.out.ok === false) res.replaceChildren(...resultView(rt.out, c, sites));
          } else {
            const r = AR.plan(ctx.craft, body, a, b, o);
            st.className = r.ok ? 'status ok' : 'status bad'; st.textContent = r.ok ? 'Planned in ' + (Date.now() - t0) + ' ms.' : 'No plan.';
            res.replaceChildren(...resultView(r, c, sites));
          }
        } catch (e) { st.className = 'status bad'; st.textContent = 'The planner failed: ' + e.message; }
      }, 30);
    };

    // ---- strip finder ----------------------------------------------------------------------------------------------------------------
    const TR = window.KSPTerrain, Pqs = window.KSPPqs;
    const sBox = h('div', {}), sSt = h('div', { class: 'status' });
    const finder = (end) => {
      const fn = TR && TR.body ? TR.body(body.id) : null;
      if (!fn || !Pqs) { sSt.className = 'status bad'; sSt.textContent = 'Load the terrain pack (Rover routes or Landing tab) to search the exact ground.'; return; }
      const Z = R.strip, c = R[end];
      sSt.className = 'status'; sSt.textContent = 'Searching…'; sBox.replaceChildren();
      const g = AR.findStripsGen(fn, body.radius, Pqs, c.lat, c.lon, Z.km, Z.length, { maxSlope: Z.slope, maxRelief: Z.relief, maxGrade: Z.grade, count: 10 });
      const step = () => {
        const t0 = Date.now();
        let n = g.next();
        while (!n.done && Date.now() - t0 < 30) n = g.next();
        if (!n.done) { sSt.textContent = 'Searching… ' + Math.round((100 * n.value.done) / n.value.total) + '%'; setTimeout(step, 0); return; }
        const rowsF = n.value.rows;
        sSt.className = rowsF.length ? 'status ok' : 'status bad';
        sSt.textContent = rowsF.length ? rowsF.length + ' strip(s) of ' + f0(Z.length) + ' m found within ' + Z.km + ' km (' + n.value.tried + ' tried).' : 'No strip of ' + f0(Z.length) + ' m within ' + Z.km + ' km meets the limits; relax the slope or relief, or search wider.';
        const use = (q) => h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { R[end] = { lat: q.lat, lon: q.lon, alt: q.alt, length: Z.length }; ctx.changed(); } }, 'Use as ' + (end === 'to' ? 'destination' : 'start')));
        const rowOf = (q) => h('tr', {}, [f1(q.lat) + '°', f1(q.lon) + '°', f0(q.heading) + '°', f0(q.alt), f1(q.relief), f1(q.slope.max), f1(q.grade), f1(q.distKm)].map((t) => h('td', { text: t })).concat([use(q)]));
        if (!rowsF.length) { sBox.replaceChildren(h('span')); return; }
        sBox.replaceChildren(h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Latitude', 'Longitude', 'Heading', 'Height m', 'Relief m', 'Steepest °', 'Grade °', 'km away', ''].map((t) => h('th', { text: t })))), h('tbody', {}, rowsF.map(rowOf)))));
      };
      setTimeout(step, 0);
    };

    const needLen = ' The strip length defaults to what the craft needs: run the plan first to see it.';
    return h('div', { class: 'card' }, h('h3', {}, 'Route planner: take-off, flight and landing on ' + body.name),
      h('p', { class: 'hint' }, 'Plans a flight from one strip to another along the great circle: the ground roll, the climb at the best rate, the cruise with the trim solved again as the propellant burns, a power-off descent, the approach and the landing roll, with the runway length needed at both ends and the speeds to fly. It tries 12 cruise heights and 8 speeds and keeps the quickest, the thriftiest or a balance, leaving out settings the craft cannot trim at.'),
      place('from', 'Start'), place('to', 'Destination'),
      h('div', { class: 'row' },
        field('Aim for', select([['fastest', 'Shortest time'], ['efficient', 'Least propellant'], ['balanced', 'Quick within 25% of the least propellant']], R.objective, (v) => { R.objective = v; ctx.changed(); }, 'Objective')),
        field('Reserve %', num(R.reserve, (v) => { R.reserve = v === null ? 10 : Math.max(0, Math.min(90, v)); ctx.changed(); }, { size: 4, label: 'reserve' })),
        field('Final approach starts m', num(R.approach, (v) => { R.approach = v === null ? 300 : Math.max(50, v); ctx.changed(); }, { size: 5, label: 'approach height' })),
        field('Out and back', select([['0', 'One way'], ['1', 'There and back']], R.round ? '1' : '0', (v) => { R.round = v === '1'; ctx.changed(); }, 'Round trip')),
        R.round ? field('On the ground min', num(R.groundMin, (v) => { R.groundMin = v === null ? 30 : Math.max(0, v); ctx.changed(); }, { size: 4, label: 'ground time' })) : null,
        R.round ? field('Refuel there', select([['1', 'Yes, tanks full again'], ['0', 'No']], R.refuel ? '1' : '0', (v) => { R.refuel = v === '1'; ctx.changed(); }, 'Refuel')) : null,
        h('button', { class: 'btn', type: 'button', onclick: run }, 'Plan the flight')),
      st, res,
      h('h4', {}, 'Find a flat strip to land on'),
      h('div', { class: 'row' },
        field('Search radius km', num(R.strip.km, (v) => { R.strip.km = v === null ? 40 : Math.max(1, v); ctx.changed(); }, { size: 5, label: 'search radius' })),
        field('Strip length m', num(R.strip.length, (v) => { R.strip.length = v === null ? 1200 : Math.max(50, v); ctx.changed(); }, { size: 6, label: 'needed length' })),
        field('Steepest step °', num(R.strip.slope, (v) => { R.strip.slope = v === null ? 4 : v; ctx.changed(); }, { size: 4, label: 'steepest step' })),
        field('Relief m', num(R.strip.relief, (v) => { R.strip.relief = v === null ? 8 : v; ctx.changed(); }, { size: 4, label: 'relief' })),
        field('End to end grade °', num(R.strip.grade, (v) => { R.strip.grade = v === null ? 1.5 : v; ctx.changed(); }, { size: 4, label: 'grade' })),
        h('button', { class: 'btn', type: 'button', onclick: () => finder('to') }, 'Search round the destination'),
        h('button', { class: 'btn', type: 'button', onclick: () => finder('from') }, 'Search round the start')),
      sSt, sBox,
      h('p', { class: 'hint' }, 'The search measures the exact ground (terrain pack) along strips in four directions through a grid of points and keeps the flattest that meet the limits, dry land only.' + needLen + ' The plan is a point-mass estimate: the climb is flown at the best rate and the cruise in steady trim, with no wind, no weather, no turns on the way (the route is the great circle) and a pilot who flies it exactly. The game\'s own flight depends on how the craft is flown; use the figures as a plan to fly against and a check of what runway and fuel are needed. Not compared with flights in the game.'));
  }

  window.KSPAirRouteUI = { card: card, DEFAULTS: DEFAULTS };
})();
