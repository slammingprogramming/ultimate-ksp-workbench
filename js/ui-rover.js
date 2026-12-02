// SPDX-License-Identifier: AGPL-3.0-or-later
/* Rover routes tab: pick a body, a start and a goal (type the coordinates or click the map), set the steepest slope the rover can take and its speed, and see the
 * fastest, safest, shortest and balanced route over the terrain grid, with the time, the climb, the worst slope and whether any route exists at all.
 * A rover can also come from a .craft (shared with the Aircraft tab's list): its wheels then set the steepest slope, the speed and the charge a second.
 * Uses js/rover.js (see its header for what the grid can and cannot tell you). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Land = window.KSPLanding;
  const Craft = window.KSPCraft;
  const Rover = window.KSPRover;
  const Ch = window.KSPChassis;
  const h = App.h;

  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const select = (options, value, onChange, label) => {
    const s = h('select', { 'aria-label': label || 'choice' }, options.map((o) => h('option', { value: o[0], text: o[1] })));
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const num = (value, onChange, o) => {
    const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: 'any', size: (o && o.size) || 6, 'aria-label': (o && o.label) || 'number' });
    i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); });
    return i;
  };
  const f1 = (x) => (isFinite(x) ? x.toFixed(1) : '–');
  const f0 = (x) => (isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');
  const hours = (s) => (s < 5400 ? f0(s / 60) + ' min' : s < 172800 ? f1(s / 3600) + ' h' : f1(s / 86400) + ' days');
  const COLORS = { fast: '#d02a8c', safe: '#1f9d55', short: '#e07b20', balanced: '#1155cc' };

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.rover;
    const changed = () => { App.saveState(); render(); };

    function render() {
      const s = S();
      const names = Rover.bodies();
      if (names.indexOf(s.body) < 0) s.body = names[0];
      const body = Land.body(s.body);
      // a rover from a craft file: the wheels decide the speed on each slope, the climbing limit and the charge a second
      const crafts = App.state.flight.crafts;
      const entry = s.vehicle === null || s.vehicle === undefined ? null : crafts.find((c) => c.id === s.vehicle) || null;
      let veh = null;
      if (entry) { try { veh = Rover.vehicle(Craft.parseCraft(entry.text), App.world.index.get(s.body) || { gm: 6.5138398e10, radius: 200000 }); } catch (e) { veh = { ok: false, reason: 'Could not read that craft: ' + e.message }; } }
      const slopeLimit = veh && veh.ok ? Math.max(1, Math.min(60, Math.floor((veh.maxSlope * s.share) / 100))) : s.maxSlope;
      const opts = { maxSlope: slopeLimit, speed: s.speed, ecPerSecond: s.ec || undefined, water: s.water, rough: s.rough !== false, vehicle: veh && veh.ok ? veh : undefined };
      const plans = {};
      for (const m of Object.keys(Rover.MODES)) plans[m] = Rover.plan(s.body, s.from, s.to, Object.assign({ mode: m }, opts));
      const main = plans[s.mode];
      const reach = Rover.reachable(s.body, s.from, { maxSlope: slopeLimit, water: s.water, rough: s.rough !== false });

      // ---- the map -------------------------------------------------------------------------------------------
      const cv = h('canvas', { width: 720, height: 360, class: 'map-canvas', role: 'img', 'aria-label': 'Map of the body with the rover routes' });
      const draw = () => {
        const W = cv.width, H = cv.height, ctx = cv.getContext('2d');
        const img = ctx.createImageData(W, H);
        const f = Rover.field(s.body, slopeLimit, { water: s.water, rough: s.rough !== false });
        for (let y = 0; y < H; y++) {
          const lat = 90 - (y + 0.5) / H * 180;
          for (let x = 0; x < W; x++) {
            const lon = -180 + (x + 0.5) / W * 360;
            const c = Land.cellAt(lat, lon), i = c.cy * Land.GW + c.cx;
            const rgb = body.colors[body.bio[i]];
            const blocked = f.water[i] || f.risk[i] > 0.5;
            const lit = blocked ? 0.3 : 1;
            const o = (y * W + x) * 4;
            img.data[o] = rgb[0] * lit; img.data[o + 1] = rgb[1] * lit; img.data[o + 2] = rgb[2] * lit; img.data[o + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        const px = (p) => [((p.lon + 180) / 360) * W, ((90 - p.lat) / 180) * H];
        ctx.lineWidth = 2;
        for (const m of Object.keys(Rover.MODES)) {
          const r = plans[m];
          if (!r.ok) continue;
          ctx.strokeStyle = COLORS[m]; ctx.lineWidth = m === s.mode ? 3.5 : 1.5; ctx.beginPath();
          let prevX = null;
          r.path.forEach((p, k) => { const [x, y] = px(p); if (k === 0 || (prevX !== null && Math.abs(x - prevX) > W / 2)) ctx.moveTo(x, y); else ctx.lineTo(x, y); prevX = x; });
          ctx.stroke();
        }
        const mark = (p, label, col) => { const [x, y] = px(p); ctx.fillStyle = col; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.font = 'bold 11px sans-serif'; ctx.fillText(label, x - 3, y + 4); };
        mark(s.from, 'A', '#1155cc'); mark(s.to, 'B', '#c0392b');
      };
      cv.onclick = (e) => {
        const r = cv.getBoundingClientRect();
        const lon = -180 + ((e.clientX - r.left) / r.width) * 360, lat = 90 - ((e.clientY - r.top) / r.height) * 180;
        const p = { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
        if (s.pick === 'to') s.to = p; else s.from = p;
        changed();
      };

      const point = (label, p, key) => h('div', { class: 'row' },
        field(label + ' latitude °', num(p.lat, (v) => { p.lat = Math.max(-90, Math.min(90, v === null ? 0 : v)); changed(); }, { size: 8, label: label + ' latitude' })),
        field(label + ' longitude °', num(p.lon, (v) => { p.lon = Math.max(-180, Math.min(180, v === null ? 0 : v)); changed(); }, { size: 8, label: label + ' longitude' })),
        h('label', { class: 'check' }, h('input', { type: 'radio', name: 'rover-pick', checked: s.pick === key, onchange: () => { s.pick = key; App.saveState(); } }), ' click the map to set ' + label));

      const file = h('input', { type: 'file', multiple: true, accept: '.craft', 'aria-label': 'KSP craft file for the rover', class: 'visually-hidden' });
      file.addEventListener('change', () => {
        const jobs = Array.from(file.files).filter((f) => /\.craft$/i.test(f.name)).map((f) => f.text().then((t) => ({ name: f.name.replace(/\.craft$/i, ''), text: t })));
        Promise.all(jobs).then((list) => {
          for (const j of list) {
            const c = Craft.parseCraft(j.text);
            if (!c.parts.length) continue;
            const F = App.state.flight;
            F.crafts.push({ id: F.nextId++, name: c.name && !/^#autoLOC/.test(c.name) ? c.name : j.name, text: j.text, flipUp: false });
            if (F.crafts.length > 8) F.crafts = F.crafts.slice(-8);
            s.vehicle = F.crafts[F.crafts.length - 1].id;
          }
          changed();
        });
        file.value = '';
      });
      const vehBox = [
        h('div', { class: 'row' },
          field('Rover', select([['', 'Set the slope and speed by hand']].concat(crafts.map((c) => [String(c.id), c.name])), entry ? String(entry.id) : '', (v) => { s.vehicle = v === '' ? null : +v; changed(); }, 'Rover craft')),
          h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Import .craft…'), file,
          veh && veh.ok ? field('Use this share of its climbing limit %', num(s.share, (v) => { s.share = Math.max(10, Math.min(100, v === null ? 70 : v)); changed(); }, { size: 4, label: 'climb share' })) : null),
        veh && !veh.ok ? h('div', { class: 'status bad', text: veh.reason }) : null,
        veh && veh.ok ? h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
          ['Craft', f1(veh.mass) + ' t, ' + veh.wheels + ' wheels (' + veh.driven + ' with a motor), gravity ' + f1(veh.g) + ' m/s² on ' + s.body],
          ['Top speed on the flat', f1(veh.top) + ' m/s (the motors\' torque falls to nothing near it)'],
          ['Weight on the driven wheels', Math.round(veh.driveShare * 100) + '% (' + (veh.loadsStatic ? 'from the wheel positions and the centre of mass' : 'shared evenly: too few wheels to work it out') + ')'],
          ['Steepest climb at a crawl', f0(veh.maxSlope) + '°' + (veh.maxSlope >= 60 ? ' or more: friction and the cliffs decide, not the motors' : '') + ', so the route plans for ' + slopeLimit + '°'],
          ['Speed on 10° / 20° / 30° ground', f1(veh.speed(10)) + ' / ' + f1(veh.speed(20)) + ' / ' + f1(veh.speed(30)) + ' m/s'],
          ['Charge while driving flat out', f1(veh.ec(0)) + ' per second; on 20°: ' + f1(veh.ec(20)) + ' per second'],
          veh.tip && veh.tip.ok ? ['Tips over at (standing still)', 'about ' + f0(veh.tip.climb) + '° nose up, ' + f0(veh.tip.descend) + '° nose down, ' + f0(veh.tip.side) + '° across a slope (centre of mass ' + f1(veh.tip.height) + ' m above the wheels, wheels ' + f1(veh.tip.wheelbase) + ' m apart lengthwise and ' + f1(veh.tip.track) + ' m across)'] : null,
          veh.warnings.length ? ['Warnings', veh.warnings.join(' ')] : null,
        ].filter(Boolean).map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))) : null,
      ].filter(Boolean);

      const rows = Object.keys(Rover.MODES).map((m) => {
        const r = plans[m];
        return h('tr', { class: m === s.mode ? 'sel' : '' },
          h('td', {}, h('input', { type: 'radio', name: 'rover-mode', checked: m === s.mode, 'aria-label': 'Show ' + Rover.MODES[m], onchange: () => { s.mode = m; changed(); } })),
          h('td', {}, h('span', { style: 'color:' + COLORS[m] + ';font-weight:bold', text: '■ ' }), Rover.MODES[m]),
          r.ok ? [f0(r.distanceKm) + ' km', hours(r.timeS), f0(r.climbM) + ' m', f0(r.maxQ90) + '°', Math.round(r.maxRisk * 100) + '%'].map((t) => h('td', { text: t })) : [h('td', { colspan: 5, text: 'no route' })]);
      });

      const parts = [
        h('div', { class: 'card' }, h('h3', {}, 'Rover routes'),
          h('p', { class: 'hint' }, 'Plans a corridor cell by cell (a cell is about ' + f0(body.cellKm[0]) + ' km across at the equator on ' + s.body + ')' + (body.exactSlope ? ', from the share of each cell that is steeper than your limit on the game’s exact ground (slopes over ' + body.noiseBaseline + ' m). ' : ' over the game’s own height map. ') + 'It cannot follow single craters, boulders or gullies: use the route to choose where to go' + (window.KSPTerrain && window.KSPTerrain.body(s.body) ? ', then plan it again on the exact ground below' : ' (load the terrain pack to plan it on the exact ground)') + ', and your eyes for the last stretch.'),
          h('div', { class: 'row' },
            field('Body', select(names.map((n) => [n, n]), s.body, (v) => { s.body = v; changed(); }, 'Body')),
            veh && veh.ok ? null : field('Steepest slope the rover can take °', num(s.maxSlope, (v) => { s.maxSlope = Math.max(1, Math.min(60, v === null ? 20 : v)); changed(); }, { size: 4, label: 'max slope' })),
            veh && veh.ok ? null : field('Top speed m/s', num(s.speed, (v) => { s.speed = Math.max(0.5, v === null ? 8 : v); changed(); }, { size: 4, label: 'speed' })),
            veh && veh.ok ? null : field('Charge a second while driving', num(s.ec, (v) => { s.ec = Math.max(0, v || 0); changed(); }, { size: 4, label: 'charge per second' })),
            body.n50 && !body.exactSlope ? h('label', { class: 'check', title: 'The game adds hills, ridges and craters on top of its height map. Their slope over ' + body.noiseBaseline + ' m is computed from the game\'s noise settings for every cell and added to the regional slope.' },
              h('input', { type: 'checkbox', checked: s.rough !== false, onchange: (e) => { s.rough = e.target.checked; changed(); } }), ' add the terrain noise inside each cell (slopes over ' + body.noiseBaseline + ' m)') : null,
            Land.OCEAN.indexOf(s.body) >= 0 ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.water, onchange: (e) => { s.water = e.target.checked; changed(); } }), ' the rover can cross water') : null),
          vehBox,
          point('Start (A)', s.from, 'from'), point('Goal (B)', s.to, 'to'),
          cv,
          h('p', { class: 'hint' }, 'Darkened cells: more than half of the ground is steeper than ' + slopeLimit + '° (or open water). Bold line: the route chosen below.')),
        h('div', { class: 'card' }, h('h3', {}, 'Routes from A to B'),
          h('p', {}, 'Straight line ' + f0(Land.distanceKm(s.body, s.from, s.to)) + ' km. ' + (reach.error ? reach.error : 'From A a rover with this slope limit can reach ' + Math.round(reach.share * 100) + '% of the surface.')),
          h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['', 'Route', 'Distance', 'Time', 'Climb', 'Worst 90th-percentile slope', 'Most ground over the limit in a cell'].map((t) => h('th', { text: t })))), h('tbody', {}, rows))),
          h('p', { class: 'hint' }, 'Fastest: least driving time (slower on steep ground). Safest: keeps away from cells with steep ground even if it is longer. Shortest: fewest kilometres. Balanced: time with a penalty for risky cells. With a rover from a craft, the time and the charge come from its wheels (torque curve, radius, friction, weight) and a 2% rolling resistance that is this tool\'s assumption; with the numbers set by hand the slowing on slopes is this tool\'s own rule, not the game\'s.')),
      ];
      if (main && main.ok) {
        const wp = main.path.map((p, k) => h('tr', {}, h('td', { text: String(k + 1) }), h('td', { text: f1(p.lat) + ', ' + f1(p.lon) }), h('td', { text: f0(p.alt) + ' m' }), h('td', { text: p.biome }), h('td', { text: f0(p.q50) + '° / ' + f0(p.q90) + '°' }), h('td', { text: Math.round(p.risk * 100) + '%' })));
        const text = Rover.MODES[main.mode] + ' route on ' + s.body + ', slope limit ' + slopeLimit + ' deg, ' + f0(main.distanceKm) + ' km, ' + hours(main.timeS) + '\n' + main.path.map((p, k) => (k + 1) + '. lat ' + p.lat.toFixed(2) + ' lon ' + p.lon.toFixed(2) + ' alt ' + Math.round(p.alt) + ' m ' + p.biome).join('\n');
        parts.push(h('div', { class: 'card' }, h('h3', {}, Rover.MODES[main.mode] + ' route'),
          h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
            ['Distance', f0(main.distanceKm) + ' km along ' + main.path.length + ' cells (' + f1(main.distanceKm / Math.max(1, main.straightKm)) + '× the straight line)'],
            ['Driving time', hours(main.timeS) + (veh && veh.ok ? ' with the wheels of ' + entry.name + ' (' + f1(veh.top) + ' m/s on the flat, slower on slopes)' : ' at ' + s.speed + ' m/s on the flat')],
            ['Climb / descent', f0(main.climbM) + ' m up, ' + f0(main.descentM) + ' m down (between cell averages)'],
            ['Slope', 'worst cell: 90th percentile ' + f0(main.maxQ90) + '°; ' + Math.round(main.share * 100) + '% of the cells have at most a tenth of their ground over the limit'],
            ['Biomes crossed', main.biomes.join(', ')],
            main.ecTotal !== null && main.ecTotal !== undefined ? ['Charge for the drive', f0(main.ecTotal) + (veh && veh.ok ? ' (from the motors\' rates and the load on each slope)' : ' (at ' + s.ec + '/s)')] : null,
            main.notes.length ? ['Notes', main.notes.join(' ')] : null,
          ].filter(Boolean).map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] })))))),
          h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['#', 'Latitude, longitude', 'Height', 'Biome', 'Slope median / 90th', 'Over the limit'].map((t) => h('th', { text: t })))), h('tbody', {}, wp))),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (navigator.clipboard) navigator.clipboard.writeText(text); } }, 'Copy the waypoints')));
      } else if (main) {
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'No route'),
          h('p', { class: 'status bad', text: main.error || main.reason }),
          main.minSlope ? h('p', { text: 'A rover that can take about ' + main.minSlope + '° would get across (a safe route needs more). Raise the limit above, or move the goal.' }) : (main.error ? null : h('p', { text: 'Even a 70° limit does not join them: open water in between. Try a rover that can cross water, or choose a point on the same landmass.' }))));
      }
      if (main && main.ok && window.KSPNetPlan && window.KSPScenario) {
        const Net = window.KSPNetPlan;
        const box = h('div', {}), prog = h('span', { class: 'hint', role: 'status' });
        const go = h('button', { class: 'btn', type: 'button' }, 'Check the relays along the route');
        go.addEventListener('click', () => {
          go.disabled = true; prog.textContent = 'Scanning…';
          const relays = window.KSPScenario.simNodes();
          const gen = Net.routeLink({ world: App.world, lookup: App.lookup, settings: App.simSettings(), relays: relays, t0: App.state.scenario.ut, minSignal: 0 }, s.body, main.path, { power: (s.link && s.link.power) || 5e5 });
          (function tick() {
            const stop = Date.now() + 30; let r;
            do { r = gen.next(); } while (!r.done && Date.now() < stop);
            if (!r.done) { setTimeout(tick, 0); return; }
            go.disabled = false; prog.textContent = '';
            const v = r.value;
            box.replaceChildren(...[
              h('p', { class: v.worst >= 0.9 ? 'status ok' : v.gaps.length ? 'status bad' : 'status', text: 'Average uptime along the route ' + Math.round(v.mean * 100) + '%, worst point ' + Math.round(v.worst * 100) + '%' + (v.gaps.length ? '; ' + v.gaps.length + ' of ' + v.rows.length + ' points are out of touch more than half the time.' : '.') }),
              h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['#', 'Latitude, longitude', 'In touch'].map((t) => h('th', { text: t })))),
                h('tbody', {}, v.rows.map((q) => h('tr', {}, [String(q.k + 1), f1(q.lat) + ', ' + f1(q.lon), Math.round(q.uptime * 100) + '%'].map((x) => h('td', { text: x }))))))),
            ]);
          })();
        });
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Staying in touch along the route'),
          h('div', { class: 'row' }, field('Rover antenna power (own, m)', num((s.link && s.link.power) || 5e5, (v) => { s.link = { power: Math.max(1e3, v || 5e5) }; App.saveState(); }, { size: 10, label: 'rover antenna power' })), go, prog),
          box,
          h('p', { class: 'hint' }, 'Twelve points along the route, each a landed rover with the antenna power above, against the relays and ground stations of the Scenario tab over about one rotation of the body. Stock CommNet has no terrain blocking, only the body itself, so a point in a deep crater is not shadowed here (a mod may do that).')));
      }
      // ---- wheels: suspension, steering and brakes (js/chassis.js) ----------------------------------------------------------------
      if (entry && Ch) {
        let an = null;
        try { an = Ch.analyse(Craft.parseCraft(entry.text), App.world.index.get(s.body) || { gm: 6.5138398e10, radius: 200000 }, { slope: s.ch.slope }); } catch (e) { an = { ok: false, reason: e.message }; }
        if (an && an.ok) {
          const C = s.ch, cc = () => { App.saveState(); render(); };
          const bump = an.bump(C.bump, C.speed), worst = bump.reduce((a, b) => (b.total / b.travel > a.total / a.travel ? b : a), bump[0] || { total: 0, travel: 1 });
          const br = an.braking(C.speed, C.descent, C.brake === null ? undefined : C.brake);
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Wheels: suspension, steering and brakes'),
            h('div', { class: 'row' }, field('Slope under the wheels °', num(C.slope, (v) => { C.slope = Math.max(0, Math.min(60, v || 0)); cc(); }, { size: 4, label: 'slope for the wheel loads' })),
              field('Speed m/s', num(C.speed, (v) => { C.speed = Math.max(0.5, v || 5); cc(); }, { size: 4, label: 'speed' })), field('Step in the ground m', num(C.bump, (v) => { C.bump = Math.max(0.02, v || 0.3); cc(); }, { size: 4, label: 'step height' })),
              field('Brake slider % (blank: as saved)', num(C.brake, (v) => { C.brake = v === null ? null : Math.max(0, Math.min(200, v)); cc(); }, { size: 4, label: 'brake slider' })), field('Downhill slope for braking °', num(C.descent, (v) => { C.descent = Math.max(-45, Math.min(45, v || 0)); cc(); }, { size: 4, label: 'downhill slope' }))),
            h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Wheel', 'Load kN', 'Spring kN/m', 'Damper kN s/m', 'Sag cm of travel', 'Rate Hz', 'Damping ratio', 'Step: compression cm', 'Steers', 'Brake kN m'].map((t) => h('th', { text: t })))),
              h('tbody', {}, an.wheels.map((w, k) => { const bp = bump[an.wheels.filter((q) => q.susp).indexOf(w)]; return h('tr', { class: bp && bp.bottoms ? 'bad' : '' }, [w.name, f1(w.load), w.susp ? f0(w.susp.k) : '–', w.susp ? f1(w.susp.c) : '–', w.susp ? f1(w.susp.sag * 100) + ' of ' + f0(w.susp.travel * 100) : '–', w.susp ? f1(w.susp.fn) : '–', w.susp ? f1(w.susp.zeta) : '–',
                bp ? f1(bp.total * 100) + (bp.bottoms ? ' (bottoms out)' : '') : '–', w.steer ? 'up to ' + f0(w.steer.range || 30) + '°' : w.steerOff ? 'switched off' : 'no', w.brake ? f1(w.brake.torque * (w.brake.slider / 100)) + ' (' + w.brake.slider + '%)' : '–'].map((x) => h('td', { text: x }))); })))),
            h('table', {}, h('tbody', {}, [
              an.minRadius !== undefined ? ['Turning circle (radius, at a crawl)', f1(an.minRadius) + ' m on the inside axle, ' + f1(an.minRadius + an.track / 2) + ' m for the outer wheel; wheelbase ' + f1(an.wheelbase) + ' m, track ' + f1(an.track) + ' m. ' + (an.steerNote || '')] : ['Steering', 'No steering wheels (or all switched off).'],
              an.turnTable ? ['Turn radius by speed', an.turnTable.map((t) => t.v + ' m/s: ' + f1(t.angle) + '° → ' + (isFinite(t.radius) ? f1(t.radius) + ' m' : 'straight')).join('; ') + '. The game cuts the steering angle with the speed (autoSteeringAdjust).'] : null,
              an.turnTable ? ['Fastest full-lock turn', f1(an.fullLockSpeed) + ' m/s before it slides or rolls (sideways grip ' + f1(an.turnLimit) + ' m/s², from the friction and the height of the centre of mass)'] : null,
              an.hasBrakes ? ['Braking from ' + f1(C.speed) + ' m/s', f1(br.decel) + ' m/s² (' + f1(br.force) + ' kN of ' + (br.gripLimited ? 'grip' : 'brake') + '), stops in ' + f0(br.distance) + ' m / ' + f1(br.time) + ' s' + (C.descent ? ' on ' + C.descent + '° downhill' : '')] : ['Brakes', 'No wheel has brakes.'],
              ['Step of ' + f1(C.bump * 100) + ' cm at ' + f1(C.speed) + ' m/s', worst && worst.total ? 'worst wheel compresses ' + f1(worst.total * 100) + ' cm of ' + f1(worst.travel * 100) + ' cm' + (worst.bottoms ? ': it bottoms out' : ' (does not bottom out)') + '; the chassis feels up to ' + f1(worst.accel) + ' g' : 'no suspension'],
            ].filter(Boolean).map((r) => h('tr', {}, h('th', { text: r[0] }), h('td', { text: r[1] }))))),
            h('p', { class: 'hint', text: 'Read from the code of the game: the spring rate is springRatio × the weight the wheel carries (× 3 above 1.5 g), the damper the square root of spring × damperRatio × a fudge that grows with vessel mass, the steering angle falls with speed along the curve the part file gives and the wheels turn about the line of the wheels that do not steer, brake torque is maxBrakeTorque × the slider. The loads come from the wheel positions and the centre of mass. Not modelled: how the wheel collider of Unity applies its target position (the sag is the static W/k), the wheel mass, tyre slip beyond the friction peak, and the automatic tweak of the spring and damper sliders (the saved values are used). Not compared with a drive in the game.' })));
        } else if (an && an.reason) parts.push(h('div', { class: 'status bad', text: an.reason }));
      }
      const TR = window.KSPTerrain, Pqs = window.KSPPqs;
      if (TR && Pqs) {
        parts.push(TR.card());
        const fn = TR.body(s.body);
        if (fn) {
          const R = body.radius, pbox = h('div', {});
          const lat = h('input', { type: 'number', step: 'any', size: 8, value: String(s.from.lat), 'aria-label': 'latitude to look up' }), lon = h('input', { type: 'number', step: 'any', size: 8, value: String(s.from.lon), 'aria-label': 'longitude to look up' });
          const rad = h('input', { type: 'number', step: 'any', size: 5, value: String(s.footprint || 3), 'aria-label': 'radius of the vessel in metres' });
          const look = () => {
            const la = parseFloat(lat.value), lo = parseFloat(lon.value), r = Math.max(0.5, parseFloat(rad.value) || 3);
            s.footprint = r;
            if (!isFinite(la) || !isFinite(lo)) { pbox.replaceChildren(h('p', { class: 'status bad', text: 'Type a latitude and a longitude.' })); return; }
            pbox.replaceChildren(h('p', { text: 'Height ' + f1(fn.height(la, lo)) + ' m above the sea-level radius; slope over 10 m ' + f1(Pqs.slopeAt(fn, R, la, lo, 10)) + '°, over 100 m ' + f1(Pqs.slopeAt(fn, R, la, lo, 100)) + '°.' }), (function () { const fp = Pqs.footprint(fn, R, la, lo, { radius: r }); return h('p', { text: 'A vessel with a footprint of ' + f1(2 * r) + ' m (wheels or legs ' + f1(r) + ' m from the middle) stands tilted ' + f1(fp.tilt) + '° towards ' + Math.round(fp.downhill) + '° (the direction the ground falls); the highest and lowest point under it differ by ' + f1(fp.relief) + ' m, of which ' + f1(fp.reach) + ' m is bumps a level vessel has to reach over.' }); })());
          };
          parts.push(h('div', { class: 'card' }, h('h3', {}, 'Ground at a point (exact)'),
            h('div', { class: 'row' }, field('Latitude °', lat), field('Longitude °', lon), field('Vessel radius m', rad), h('button', { class: 'btn', type: 'button', onclick: look }, 'Look up')), pbox));
          if (main && main.ok) {
            const rbox = h('div', {});
            const check = h('button', { class: 'btn', type: 'button' }, 'Check this route on the exact ground');
            check.addEventListener('click', () => {
              check.disabled = true; rbox.replaceChildren(h('p', { class: 'status', role: 'status', text: 'Walking the route…' }));
              setTimeout(() => {
                let len = 0; for (let k = 1; k < main.path.length; k++) len += Pqs.profile(fn, R, [main.path[k - 1].lat, main.path[k - 1].lon], [main.path[k].lat, main.path[k].lon], 1e9).length;
                const step = Math.max(10, Math.ceil(len / 40000)), all = [];
                let up = 0, down = 0, worst = null;
                for (let k = 1; k < main.path.length; k++) {
                  const pr = Pqs.profile(fn, R, [main.path[k - 1].lat, main.path[k - 1].lon], [main.path[k].lat, main.path[k].lon], step);
                  for (let i = 0; i < pr.slope.length; i++) {
                    const dh = pr.height[i + 1] - pr.height[i]; if (dh > 0) up += dh; else down -= dh;
                    all.push({ s: pr.slope[i], lat: pr.lat[i], lon: pr.lon[i], h: pr.height[i] });
                  }
                }
                const over = all.filter((x) => x.s > slopeLimit), top = all.slice().sort((a, b) => b.s - a.s).slice(0, 5);
                worst = top[0];
                rbox.replaceChildren(h('p', { class: over.length ? 'status bad' : 'status ok', text: f0(len / 1000) + ' km walked every ' + f0(step) + ' m on the exact ground: ' + (over.length ? Math.round(over.length / all.length * 1000) / 10 + '% of the steps are steeper than ' + slopeLimit + '°' : 'no step is steeper than ' + slopeLimit + '°') + '. Climb ' + f0(up) + ' m, descent ' + f0(down) + ' m (with the hills and craters, not between cell averages).' }),
                  h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Steepest steps', 'Latitude, longitude', 'Height'].map((t) => h('th', { text: t })))),
                    h('tbody', {}, top.map((x) => h('tr', {}, [f1(x.s) + '° over ' + f0(step) + ' m', x.lat.toFixed(3) + ', ' + x.lon.toFixed(3), f0(x.h) + ' m'].map((t) => h('td', { text: t }))))))),
                  h('p', { class: 'hint' }, 'The route itself still runs between the cell centres chosen above, in straight lines; walking it on the exact ground shows where those lines cross something steeper than the cells promised. Use it to nudge the waypoints.'));
                check.disabled = false;
              }, 20);
            });
            parts.push(h('div', { class: 'card' }, h('h3', {}, 'The route on the exact ground'), h('div', { class: 'row' }, check), rbox));
            // the search itself on the exact ground: a corridor around the coarse route, a grid of heights from the game's terrain, the cheapest chain of moves under the slope limit
            const pbox2 = h('div', {});
            const plan2 = h('button', { class: 'btn', type: 'button' }, 'Plan the route on the exact ground');
            plan2.addEventListener('click', () => {
              plan2.disabled = true; pbox2.replaceChildren(h('p', { class: 'status', role: 'status', text: 'Searching the corridor…' }));
              setTimeout(() => {
                try {
                  const r = Rover.refine(fn, R, main.path, { maxSlope: slopeLimit, mode: s.mode, speed: s.speed, vehicle: veh && veh.ok ? veh : undefined });
                  if (!r.ok) { pbox2.replaceChildren(h('p', { class: 'status bad', text: r.reason })); }
                  else {
                    let worst = 0, cnt = 0;
                    for (let k = 1; k < r.path.length; k++) {
                      const pr = Pqs.profile(fn, R, [r.path[k - 1].lat, r.path[k - 1].lon], [r.path[k].lat, r.path[k].lon], 10);
                      for (const x of pr.slope) { cnt++; if (x > slopeLimit) worst++; }
                    }
                    pbox2.replaceChildren(h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [
                      ['Distance', f1(r.distanceKm) + ' km (the cell route: ' + f1(main.distanceKm) + ' km)'],
                      ['Time', f0(r.timeS / 60) + ' min (the cell route: ' + f0(main.timeS / 60) + ' min)'],
                      ['Climb and descent', f0(r.climbM) + ' m up, ' + f0(r.descentM) + ' m down'],
                      ['Steepest move', f1(r.maxSlope) + '° over ' + f0(r.spacing) + ' m; walked every 10 m: ' + (cnt ? Math.round(worst / cnt * 1000) / 10 : 0) + '% of the steps are steeper than ' + slopeLimit + '°'],
                      ['Search', r.nodes + ' nodes in a corridor ' + f1(r.halfWidthKm * 2) + ' km wide'],
                    ].map((x) => h('tr', {}, h('th', { text: x[0] }), h('td', { text: x[1] })))))),
                      h('p', { class: 'hint', text: 'Waypoints (latitude, longitude): ' + r.path.filter((_, i) => i % Math.max(1, Math.ceil(r.path.length / 12)) === 0 || i === r.path.length - 1).map((p) => p.lat.toFixed(3) + ', ' + p.lon.toFixed(3)).join('; ') }));
                  }
                } catch (e) { pbox2.replaceChildren(h('p', { class: 'status bad', text: 'The search failed: ' + e.message })); }
                plan2.disabled = false;
              }, 20);
            });
            parts.push(h('div', { class: 'card' }, h('h3', {}, 'Plan the route on the exact ground'), h('div', { class: 'row' }, plan2), pbox2,
              h('p', { class: 'hint', text: 'Every node of a corridor around the route above gets its exact height from the game’s terrain generator, and the cheapest chain of moves (same mode and slope limit as above) is found where no move is steeper than the limit over the grid spacing. Bumps smaller than the spacing are not seen; the line above says how much of the result is steeper than the limit when walked every 10 m.' })));
          }
        }
      }
      out.replaceChildren(...parts);
      draw();
    }
    render();
    return { update: render };
  }

  App.registerTab('rover', 'Rover routes', build, 'antennas');
})();
