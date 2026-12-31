// SPDX-License-Identifier: AGPL-3.0-or-later
/* Career tab: where the save stands (funds, science, reputation, facilities, tech), the money ledger and forecast, facility upgrade
 * planning, the tech tree plan and the science tables. Uses js/career.js; the Missions tab (ui-missions.js) feeds the ledger. */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Data = window.KSPData;
  const Orb = window.KSPOrbits;
  const Parsers = window.KSPParsers;
  const CD = window.KSPCareerData;
  const Career = window.KSPCareer;
  const Contracts = window.KSPContracts;
  const h = App.h;

  const money = (x) => (x < 0 ? '−' : '') + Math.round(Math.abs(x)).toLocaleString('en-US');
  const sgn = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + (Math.abs(x) >= 100 ? Math.round(Math.abs(x)).toLocaleString('en-US') : String(Math.round(Math.abs(x) * 10) / 10));
  const num = (value, onChange, o) => {
    const i = h('input', { type: 'number', value: String(value), step: (o && o.step) || 'any', size: (o && o.size) || 9, 'aria-label': (o && o.label) || 'number' });
    if (o && o.min !== undefined) i.min = o.min;
    i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : 0); });
    return i;
  };
  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const select = (options, value, onChange, label) => {
    const s = h('select', { 'aria-label': label || 'choice' }, options.map((o) => h('option', { value: o[0], text: o[1] })));
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const dayOf = (st) => Math.floor((st.ut || 0) / Data.DAY);

  /** The career object kept in the app state; created on first use. */
  function career() {
    const c = App.state.career;
    if (!c.state) c.state = Career.newState('normal');
    return c;
  }

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const status = h('div', { class: 'status' });

    function render() {
      const c = career(), s = c.state;
      out.replaceChildren(...[stateCard(c, s), financeCard(c, s), facilityCard(c, s), techCard(c, s), milestoneCard(c, s), strategyCard(c, s), hireCard(c, s), xpCard(c, s), objectsCard(c, s), doneCard(c, s), scienceCard(c, s), labCard(c), contractCard(c, s), mixCard(c)].filter(Boolean));
      keepOpen(out, c);
    }
    /** A card the user opened or closed stays that way when the tab redraws after an edit. */
    function keepOpen(box, c) {
      const open = c.open || (c.open = {});
      for (const d of box.querySelectorAll('details')) {
        const key = d.querySelector('summary').textContent.split(/[(:]/)[0].trim();
        if (open[key] !== undefined) d.open = open[key];
        d.addEventListener('toggle', () => { open[key] = d.open; });
      }
    }
    const changed = () => { App.saveState(); render(); };

    // ---- where the career stands ------------------------------------------------------------------------------
    function stateCard(c, s) {
      const file = h('input', { type: 'file', accept: '.sfs,.txt', hidden: true, 'aria-label': 'KSP career save file' });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        if (!f) return;
        f.text().then((text) => {
          const parsed = Parsers.parseCareer(text);
          if (!parsed) { status.className = 'status bad'; status.textContent = 'That does not look like a KSP persistent.sfs.'; return; }
          c.state = Career.fromSave(parsed);
          c.title = parsed.title;
          status.className = 'status ok';
          status.textContent = 'Loaded “' + parsed.title + '”: ' + c.state.tech.length + ' tech nodes, ' + c.state.contracts.length + ' open contracts.' + (c.state.mode !== 'career' ? ' This is a ' + c.state.mode + ' save, so funds and research are not limited in the game.' : '');
          changed();
        }, () => { status.className = 'status bad'; status.textContent = 'Could not read that file.'; });
        file.value = '';
      });
      const presets = Object.keys(CD.difficulty).map((k) => [k, k[0].toUpperCase() + k.slice(1) + ' (' + money(CD.difficulty[k].startFunds) + ' funds, ×' + CD.difficulty[k].gain[0] + ' gain)']);
      presets.push(['custom', 'Custom (from a save)']);
      const presetSel = select(presets, s.preset, (v) => {
        if (v === 'custom') return;
        const n = Career.newState(v);
        s.preset = v; s.diff = n.diff;
        changed();
      }, 'Difficulty');
      const gain = h('div', { class: 'row' },
        field('Funds gain ×', num(s.diff.gain[0], (v) => { s.diff.gain[0] = v; s.preset = 'custom'; changed(); }, { size: 5, step: 0.05, label: 'funds gain' })),
        field('Science gain ×', num(s.diff.gain[1], (v) => { s.diff.gain[1] = v; s.preset = 'custom'; changed(); }, { size: 5, step: 0.05, label: 'science gain' })),
        field('Reputation gain ×', num(s.diff.gain[2], (v) => { s.diff.gain[2] = v; s.preset = 'custom'; changed(); }, { size: 5, step: 0.05, label: 'reputation gain' })),
        field('Funds loss ×', num(s.diff.loss[0], (v) => { s.diff.loss[0] = v; s.preset = 'custom'; changed(); }, { size: 5, step: 0.05, label: 'funds loss' })));
      return h('div', { class: 'card' },
        h('h2', { text: 'Career' }),
        h('p', { class: 'hint', text: 'Start from a save to plan from your real position, or set the numbers by hand. Everything here stays in your browser. Funds, science and reputation are what you have now; the ledger below says what you will spend and earn.' }),
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => file.click() }, 'Load career from persistent.sfs…'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { c.state = Career.newState(s.preset === 'custom' ? 'normal' : s.preset); c.ledger = []; c.goals = []; changed(); } }, 'Start a new career'),
          file),
        status,
        h('div', { class: 'row', style: 'margin-top:10px' },
          field('Difficulty', presetSel),
          field('Funds', num(Math.round(s.funds), (v) => { s.funds = v; changed(); }, { label: 'funds' })),
          field('Science', num(Math.round(s.sci * 10) / 10, (v) => { s.sci = v; changed(); }, { size: 7, label: 'science' })),
          field('Reputation', num(Math.round(s.rep), (v) => { s.rep = v; changed(); }, { size: 7, label: 'reputation' })),
          field('Day now', num(dayOf(s), (v) => { s.ut = Math.max(0, v) * Data.DAY; changed(); }, { size: 7, label: 'current day' }))),
        gain,
        h('p', { class: 'hint', text: (c.title ? 'From “' + c.title + '”. ' : '') + 'Mode: ' + s.mode + '. Facility levels are in the table below. ' + s.tech.length + ' of ' + CD.tech.length + ' tech nodes researched.' }));
    }

    // ---- ledger and forecast ----------------------------------------------------------------------------------
    function financeCard(c, s) {
      const now = dayOf(s);
      const f = Career.forecast(s, c.ledger.map((x) => ({ day: x.day, label: x.label, funds: x.funds || 0, sci: x.sci || 0, rep: x.rep || 0, kind: x.kind, id: x.id })));
      const draft = c.draft || (c.draft = { label: '', kind: 'other', in: 0, funds: 0, sci: 0, rep: 0 });
      const rows = f.rows.map((r) => h('tr', { class: r.balance < 0 ? 'bad' : '' },
        h('td', { text: 'Day ' + Math.round(r.day) }), h('td', { text: r.label }), h('td', { text: r.kind || '' }),
        h('td', { class: 'num', text: r.funds ? sgn(r.funds) : '' }), h('td', { class: 'num', text: r.sci ? sgn(r.sci) : '' }), h('td', { class: 'num', text: r.rep ? sgn(r.rep) : '' }),
        h('td', { class: 'num', text: money(r.balance) }),
        h('td', {}, h('button', { class: 'btn small ghost danger', type: 'button', 'aria-label': 'Remove ' + r.label, onclick: () => { c.ledger = c.ledger.filter((x) => x.id !== r.id); changed(); } }, '×'))));
      const chart = h('canvas', { width: 640, height: 150, 'aria-label': 'Funds over time', style: 'width:100%;max-width:640px;height:150px' });
      setTimeout(() => drawChart(chart, s, f, now), 0);
      const add = () => {
        if (!draft.label.trim() && !draft.funds && !draft.sci && !draft.rep) return;
        c.ledger.push({ id: c.nextId++, day: now + draft.in, label: draft.label.trim() || 'Item', kind: draft.kind, funds: draft.funds, sci: draft.sci, rep: draft.rep });
        draft.label = ''; draft.funds = 0; draft.sci = 0; draft.rep = 0;
        changed();
      };
      const lbl = h('input', { type: 'text', value: draft.label, size: 22, placeholder: 'What it is', 'aria-label': 'Item label' });
      lbl.addEventListener('input', () => { draft.label = lbl.value; });
      lbl.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
      const summary = c.ledger.length
        ? 'After the last item: ' + money(f.end.funds) + ' funds, ' + (Math.round(f.end.sci * 10) / 10) + ' science, ' + Math.round(f.end.rep) + ' reputation. Lowest balance ' + money(f.low) + (f.low < s.funds ? ' on day ' + Math.round(f.lowDay) : '') + '.'
        : 'Nothing planned yet. Add launches, contract rewards, upgrades and research below, or add a mission from the Missions tab.';
      return h('div', { class: 'card' + (f.firstShort !== null ? ' warn' : '') },
        h('h2', { text: 'Money, science and reputation over time' }),
        h('p', { class: 'hint', text: 'A list of things that will happen on given days: costs are negative, rewards positive. The balance after each one is worked out from what you have now. A red row means you could not afford that step on that day (with “allow negative funds” off, the game would not let you).' }),
        f.firstShort !== null ? h('p', { class: 'bad', text: 'Short of funds from day ' + Math.round(f.firstShort) + ': reorder, add income before it, or cut the cost.' }) : null,
        c.ledger.length ? h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Day', 'Item', 'Kind', 'Funds', 'Science', 'Rep', 'Balance', ''].map((t, i) => h('th', { class: i >= 3 && i < 7 ? 'num' : '', text: t })))),
          h('tbody', {}, rows))) : null,
        c.ledger.length ? chart : null,
        h('p', { class: 'hint', text: summary }),
        h('div', { class: 'row' },
          field('Add item', lbl),
          field('Kind', select([['launch', 'Launch'], ['recovery', 'Recovery'], ['contract', 'Contract'], ['facility', 'Facility'], ['tech', 'Research'], ['other', 'Other']], draft.kind, (v) => { draft.kind = v; }, 'Kind')),
          field('In days', num(draft.in, (v) => { draft.in = v; }, { size: 5, label: 'days from now' })),
          field('Funds ±', num(draft.funds, (v) => { draft.funds = v; }, { label: 'funds change' })),
          field('Science ±', num(draft.sci, (v) => { draft.sci = v; }, { size: 6, label: 'science change' })),
          field('Rep ±', num(draft.rep, (v) => { draft.rep = v; }, { size: 6, label: 'reputation change' })),
          h('button', { class: 'btn primary', type: 'button', onclick: add }, 'Add'),
          c.ledger.length ? h('button', { class: 'btn ghost danger', type: 'button', onclick: () => { c.ledger = []; changed(); } }, 'Clear list') : null));
    }
    function drawChart(cv, s, f, now) {
      if (!cv.getContext) return;
      const g = cv.getContext('2d');
      if (!g) return;
      const cs = getComputedStyle(document.documentElement);
      const ink = cs.getPropertyValue('--muted').trim() || '#888', acc = cs.getPropertyValue('--accent').trim() || '#06c', bad = cs.getPropertyValue('--bad').trim() || '#c33';
      const pts = [[now, s.funds]].concat(f.rows.map((r) => [r.day, r.balance]));
      const x0 = pts[0][0], x1 = Math.max(x0 + 1, pts[pts.length - 1][0]);
      let lo = Math.min(0, ...pts.map((p) => p[1])), hi = Math.max(1, ...pts.map((p) => p[1]));
      if (hi === lo) hi = lo + 1;
      const W = cv.width, H = cv.height, L = 52, R = 10, T = 10, B = 20;
      const X = (d) => L + ((d - x0) / (x1 - x0)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
      g.clearRect(0, 0, W, H);
      g.font = '11px sans-serif'; g.fillStyle = ink; g.strokeStyle = ink; g.lineWidth = 1;
      g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(W - R, Y(0)); g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1;
      g.fillText(money(hi), 2, T + 8); g.fillText(money(lo), 2, H - B);
      g.fillText('day ' + Math.round(x0), L, H - 4); g.textAlign = 'right'; g.fillText('day ' + Math.round(x1), W - R, H - 4); g.textAlign = 'left';
      g.lineWidth = 2; g.strokeStyle = acc; g.beginPath();
      pts.forEach((p, i) => {
        if (i === 0) { g.moveTo(X(p[0]), Y(p[1])); return; }
        g.lineTo(X(p[0]), Y(pts[i - 1][1])); g.lineTo(X(p[0]), Y(p[1]));          // balances are steps
      });
      g.stroke();
      g.fillStyle = bad;
      for (const p of pts) if (p[1] < 0) { g.beginPath(); g.arc(X(p[0]), Y(p[1]), 3.5, 0, 6.3); g.fill(); }
    }

    // ---- facilities -------------------------------------------------------------------------------------------
    function facilityCard(c, s) {
      const table = Career.facilityTable(s);
      const total = table.reduce((a, f) => a + f.toMax, 0);
      return h('details', { class: 'card', open: true },
        h('summary', { text: 'Facility upgrades' }),
        h('p', { class: 'hint', text: 'Upgrade prices and what each level allows, read from the game. “Plan” puts the upgrade on the money list on the day you choose. All nine to level 3 costs ' + money(total) + ' funds from where you are.' }),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Facility', 'Level', 'Allows now', 'Next level', 'Price', ''].map((t, i) => h('th', { class: i === 4 ? 'num' : '', text: t })))),
          h('tbody', {}, table.map((f) => h('tr', {},
            h('td', { text: f.name }),
            h('td', {}, select([['1', '1'], ['2', '2'], ['3', '3']], String(f.level), (v) => { s.facilities[f.id] = +v; changed(); }, f.name + ' level')),
            h('td', { text: f.now.length ? f.now.map((e) => e[0] + ': ' + e[1]).join(' · ') : '—' }),
            h('td', { text: f.after ? (f.after.length ? f.after.map((e) => e[0] + ': ' + e[1]).join(' · ') : '—') : 'maximum' }),
            h('td', { class: 'num', text: f.nextCost ? money(f.nextCost) : '' }),
            h('td', {}, f.nextCost ? h('button', { class: 'btn small', type: 'button', onclick: () => {
              c.ledger.push({ id: c.nextId++, day: dayOf(s) + 7, label: 'Upgrade ' + f.name + ' to level ' + (f.level + 1), kind: 'facility', funds: -f.nextCost });
              changed();
            } }, 'Plan') : null)))))),
        h('p', { class: 'hint', text: 'The Administration Building decides how many strategies and contracts you may hold; Mission Control level 2 unlocks manoeuvre planning in flight; the Tracking Station shows more of a trajectory as it levels up. Upgrades apply to the buildings in the game at once; the app does not know which a mission needs until you add a rocket on the Missions tab.' }));
    }

    // ---- tech tree --------------------------------------------------------------------------------------------
    function techCard(c, s) {
      const goals = c.goals.filter((g) => Career.nodes[g] && !s.tech.includes(g));
      const plan = Career.techPlan(s, goals, { rdLevel: s.facilities.ResearchAndDevelopment || 1 });
      const now = Career.researchable(s);
      const all = CD.tech.filter((t) => !s.tech.includes(t.id)).sort((a, b) => a.tier - b.tier || a.cost - b.cost);
      const sel = select([['', 'Pick a tech node to aim for…']].concat(all.map((t) => [t.id, t.title + ' (' + t.cost + ')'])), '', (v) => { if (v && !c.goals.includes(v)) { c.goals.push(v); changed(); } }, 'Goal node');
      const partList = (id) => (Career.partsByTech[id] || []).map((p) => p.title).join(', ');
      return h('details', { class: 'card', open: true },
        h('summary', { text: 'Tech tree plan' }),
        h('p', { class: 'hint', text: 'Choose the nodes you are working towards. The plan lists everything missing in the order to research it, the science it takes, and what the new parts cost to buy. Nodes that need more science than your Research & Development level allows are marked.' }),
        h('div', { class: 'row' }, field('Goal', sel),
          goals.length ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { c.goals = []; changed(); } }, 'Clear goals') : null),
        goals.length ? h('div', { class: 'row', style: 'margin:6px 0' }, goals.map((g) => h('button', { class: 'btn small on', type: 'button', title: 'Remove goal', onclick: () => { c.goals = c.goals.filter((x) => x !== g); changed(); } }, Career.nodes[g].title + ' ×'))) : null,
        goals.length ? h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['#', 'Research', 'Science', 'Running total', 'New parts', 'Parts to buy', ''].map((t, i) => h('th', { class: i >= 2 && i <= 3 || i === 5 ? 'num' : '', text: t })))),
          h('tbody', {}, plan.rows.map((r, i) => h('tr', { class: r.blocked ? 'bad' : '' },
            h('td', { text: String(i + 1) }), h('td', { text: r.title + (s.facilities.ResearchAndDevelopment < 2 && r.blocked ? ' (needs a better R&D)' : r.blocked ? ' (needs R&D level 3)' : ''), title: partList(r.id) }),
            h('td', { class: 'num', text: String(r.cost) }), h('td', { class: 'num', text: String(r.cum) }),
            h('td', { text: String(r.parts) }), h('td', { class: 'num', text: r.partFunds ? money(r.partFunds) : '' }), h('td', {}))),
            h('tr', {}, h('td', {}), h('td', { text: 'Total' }), h('td', { class: 'num', text: String(plan.total) }), h('td', {}), h('td', {}), h('td', { class: 'num', text: money(plan.funds) }), h('td', {}))))) : null,
        goals.length ? h('p', { class: s.sci >= plan.total ? 'good' : 'hint', text: 'You have ' + (Math.round(s.sci * 10) / 10) + ' science; the plan needs ' + plan.total + (s.sci >= plan.total ? ': enough already.' : ', so ' + Math.round((plan.total - s.sci) * 10) / 10 + ' more.') + ' Part prices total ' + money(plan.funds) + ' funds.' }) : null,
        goals.length ? h('button', { class: 'btn small', type: 'button', onclick: () => {
          const day = dayOf(s) + 7;
          for (const r of plan.rows) c.ledger.push({ id: c.nextId++, day: day, label: 'Research ' + r.title, kind: 'tech', funds: -r.partFunds, sci: -r.cost });
          changed();
        } }, 'Add the plan to the money list') : null,
        h('details', {}, h('summary', { text: 'Researchable right now (' + now.length + ')' }),
          h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Node', 'Science', 'Parts', ''].map((t, i) => h('th', { class: i === 1 ? 'num' : '', text: t })))),
            h('tbody', {}, now.sort((a, b) => a.cost - b.cost).map((n) => h('tr', {}, h('td', { text: n.title, title: partList(n.id) }), h('td', { class: 'num', text: String(n.cost) }), h('td', { text: String(n.parts) }),
              h('td', {}, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { if (!c.goals.includes(n.id)) c.goals.push(n.id); changed(); } }, 'Aim for')))))))));
    }

    // ---- science ----------------------------------------------------------------------------------------------
    // ---- hiring --------------------------------------------------------------------------------------------
    /** Kerbal experience: from a kerbal's career log (imported from a save) or by hand, what planned flights add, the Astronaut Complex's limits and training. */
    function xpCard(c, s) {
      const X = c.xp || (c.xp = {});
      if (!Array.isArray(X.done)) X.done = [];            // 'Body:Type' pairs flown by hand
      if (!Array.isArray(X.picked)) X.picked = X.picked && X.picked.length ? X.picked : [];
      if (!X.home) X.home = 'Kerbin';
      const roster = (s.kerbals || []).filter((k) => k.type === 'Crew' || !k.type);
      const kerb = roster.find((k) => k.name === X.kerbal);
      const bodies = Object.keys(CD.bodyScience), types = Object.keys(Career.XP_TYPES).filter((t) => !/^Training/.test(t));
      const toEvents = (list) => list.map((k) => ({ body: k.split(':')[0], type: k.split(':')[1] }));
      const done = kerb ? kerb.career : [toEvents(X.done)];
      const planned = toEvents(X.picked);
      const g = Career.xpGain(done, [planned], X.home), log = Career.xpOfLog(done, X.home);
      const lvlNow = Career.xpLevel(g.before), lvlAfter = Career.xpLevel(g.after);
      const ac = (s.facilities && s.facilities.AstronautComplex) || 1;
      const picked = new Set(X.picked);
      const cell = (b, t) => {
        const v = Career.xpValue(t, b, X.home), k = b + ':' + t;
        if (!(v > 0)) return h('td', { class: 'num', text: '–' });
        const i = h('input', { type: 'checkbox', checked: picked.has(k), 'aria-label': 'Plan ' + t + ' at ' + b });
        i.addEventListener('change', () => { if (i.checked) X.picked.push(k); else X.picked = X.picked.filter((q) => q !== k); changed(); });
        return h('td', { class: 'num' }, h('label', { class: 'chk' }, i, ' ' + (Math.round(v * 100) / 100)));
      };
      const sel = h('select', { 'aria-label': 'Kerbal' }, [h('option', { value: '', text: 'By hand (no kerbal)' })].concat(roster.map((k) => h('option', { value: k.name, text: k.name + ' (' + k.trait + ')' }))));
      sel.value = kerb ? kerb.name : '';
      sel.addEventListener('change', () => { X.kerbal = sel.value; changed(); });
      const trips = Career.xpTrips(done, X.home).slice(0, 5);
      return h('details', { class: 'card' },
        h('summary', { text: 'Kerbal experience and training' }),
        h('p', { class: 'hint', text: 'The game adds up, over every flight a kerbal has ever flown, the single best entry at each body (the points of the event type times the body\u2019s recovery value, the "home" figure on the home world and the "away" figure elsewhere). A second orbit of the same body adds nothing. Levels come at ' + Career.XP_LEVELS.join(', ') + ' points. Training is an entry too: level n is "Training n" at home, worth the level\u2019s threshold, so it replaces a smaller Kerbin entry rather than adding to it. ' + (roster.length ? 'Pick a kerbal from the save to start from their real log.' : 'Import a save on this tab to pick a kerbal and start from their real log.') }),
        h('div', { class: 'row' }, field('Kerbal', sel), field('Home world', select(bodies.map((b) => [b, b]), X.home, (v) => { X.home = v; changed(); }))),
        h('p', { text: 'Now ' + (Math.round(g.before * 100) / 100) + ' points, level ' + lvlNow + '. With the ticked flights ' + (Math.round(g.after * 100) / 100) + ' (+' + (Math.round(g.gain * 100) / 100) + '), level ' + lvlAfter + (lvlAfter < Career.XP_LEVELS.length ? '; the next level needs ' + Career.XP_LEVELS[lvlAfter] + '.' : ', the highest level.') }),
        log.rows.length ? h('p', { class: 'hint', text: 'Counted so far: ' + log.rows.map((r) => r.body + ' ' + r.type + ' ' + (Math.round(r.xp * 100) / 100)).join(', ') + '.' }) : null,
        h('p', { text: 'Astronaut Complex level ' + ac + ': ' + (Career.crewLimit(ac) === Infinity ? 'unlimited' : Career.crewLimit(ac)) + ' active kerbals' + (s.kerbals && s.kerbals.length ? ' (' + Career.activeCrew(s.kerbals) + ' now; the limit stops you hiring and auto-filling crew past it)' : '') + ', "Max Level" ' + Career.crewMaxLevel(ac) + (Career.crewMaxLevel(ac) < 5 ? ' (shown on the facility; no code in the game that enforces it was found).' : '.') + ' Training to level ' + Math.max(lvlNow + 1, 1) + ' would put ' + (Career.XP_LEVELS[Math.min(4, lvlNow)]) + ' points at ' + X.home + '.' }),
        trips.length ? h('p', { class: 'hint', text: 'Biggest gains from one more trip: ' + trips.map((t) => t.name + ' +' + (Math.round(t.gain * 100) / 100)).join(', ') + '.' }) : null,
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, [h('th', { text: 'Body' })].concat(types.map((t) => h('th', { class: 'num', text: t }))))),
          h('tbody', {}, bodies.map((b) => h('tr', {}, [h('td', { text: b })].concat(types.map((t) => cell(b, t)))))))));
    }

    /** What the save has already collected, per world, and which subjects are still partly open. */
    function doneCard(c, s) {
      const rows = Career.scienceDone(s.science);
      if (!rows.length) return null;
      const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString();
      return h('details', { class: 'card' }, h('summary', { text: 'Science collected so far (' + rows.reduce((a, r) => a + r.subjects, 0) + ' subjects)' }),
        h('p', { class: 'hint', text: 'Read from the subjects in the save: the points each has given and the most it can give. "Still open" is what is left in the subjects you have already met, not counting experiments and places you have not tried.' }),
        h('div', { class: 'scroll' }, table(['World', 'Subjects', 'Earned', 'Cap of those', 'Still open', 'Biggest open ones'], rows.map((r) => ({ cells: [r.body, String(r.subjects), f1(r.earned), f1(r.cap), f1(r.cap - r.earned), r.open.slice(0, 3).map((o) => o.title + ' (' + f1(o.left) + ')').join('; ') || '–'] })))));
    }

    /** Asteroids and comets of the save: the saved mass is the real one once the object was loaded in the game. */
    function objectsCard(c, s) {
      const list = s.objects || [];
      if (!list.length) return null;
      const f1 = (v) => (v === undefined || v === null ? '–' : (Math.round(v * 100) / 100).toLocaleString());
      return h('details', { class: 'card' }, h('summary', { text: 'Asteroids and comets in the save (' + list.length + ')' }),
        h('p', { class: 'hint', text: 'The game makes an asteroid\u2019s shape and mass when you first load it (come within physics range); the mass is then saved with it. Before that the file holds a 150 t placeholder, shown here as unknown. The class letter is the size class.' }),
        h('div', { class: 'scroll' }, table(['Name', 'Kind', 'Class', 'Mass (t)', 'Orbit', 'Time left'], list.map((o) => ({ cells: [o.name, o.kind, o.cls || '–', o.massKnown ? f1(o.mass) : 'not loaded yet', o.orbit ? 'a ' + (o.orbit.sma / 1e9).toFixed(2) + ' Gm, e ' + o.orbit.ecc.toFixed(3) + ', i ' + o.orbit.inc.toFixed(1) + '\u00b0' : '–', o.lifetime ? (o.lifetime / 21600 > 1 ? Math.round(o.lifetime / 21600) + ' days' : Math.round(o.lifetime / 3600) + ' h') : '–'] })))));
    }

    function hireCard(c, s) {
      const crew = s.crew === undefined ? 4 : s.crew;
      const rows = [0, 1, 2, 3, 4, 5].map((k) => [crew + k, Career.hireCost(crew + k, s.diff.loss[0])]);
      return h('details', { class: 'card' },
        h('summary', { text: 'Hiring Kerbals' }),
        h('p', { class: 'hint', text: 'The Astronaut Complex charges more for each Kerbal on the roster: 2000 + 80000 × ln(0.25 × active Kerbals + 1.12), times the funds loss multiplier of the difficulty (read from the game’s code; it gives the 62,113, 71,031 and 79,054 that players report for the first three hires with the original four). A loaded save fills in the active Kerbals.' }),
        h('div', { class: 'row' }, field('Active Kerbals', num(crew, (v) => { s.crew = v === null ? 4 : Math.max(0, Math.round(v)); changed(); }, { size: 4, label: 'active kerbals' }))),
        h('table', {}, h('thead', {}, h('tr', {}, ['Hire number', 'With this many on the roster', 'Price'].map((t, i) => h('th', { class: i ? 'num' : '', text: t })))),
          h('tbody', {}, rows.map((r, i) => h('tr', {}, h('td', { text: '#' + (i + 1) }), h('td', { class: 'num', text: String(r[0]) }), h('td', { class: 'num', text: money(r[1]) }))))));
    }

    function scienceCard(c, s) {
      const body = c.body && CD.bodyScience[c.body] ? c.body : 'Mun';
      const rows = Career.scienceTable(body).slice(0, 40);
      const bodySel = select(Object.keys(CD.bodyScience).map((b) => [b, b]), body, (v) => { c.body = v; changed(); }, 'Body');
      const b = CD.bodyScience[body];
      return h('details', { class: 'card' },
        h('summary', { text: 'Science worth at a body' }),
        h('p', { class: 'hint', text: 'What an experiment is worth in each situation: the first time you bring or send it back, and the most that subject can ever give. Every biome is its own subject, so the same experiment in a new biome pays again (the Landing tab shows the biomes of each body). Sending data home instead of recovering it gives only a fraction of the first return (the part’s transmit efficiency). Recovering a vessel from this body is worth ×' + b.recovery + '.' }),
        h('div', { class: 'row' }, field('Body', bodySel), field('Signal strength when sending (%)', num(c.signal === undefined ? 100 : c.signal, (v) => { c.signal = v === null ? 100 : Math.max(0, Math.min(100, v)); changed(); }, { size: 4, label: 'signal strength when sending' }), 'a strong CommNet link adds up to +40% to what a transmission pays (never above the full value)')),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Experiment', 'Situation', 'Multiplier', 'First return', 'Subject cap', 'If transmitted'].map((t, i) => h('th', { class: i >= 2 ? 'num' : '', text: t })))),
          h('tbody', {}, rows.map((r) => h('tr', {}, h('td', { text: r.title }), h('td', { text: r.situation }), h('td', { class: 'num', text: '×' + r.multiplier }),
            h('td', { class: 'num', text: (Math.round(r.first * 10) / 10) + '' }), h('td', { class: 'num', text: (Math.round(r.cap * 10) / 10) + '' }),
            (() => { const v = Career.transmitValue(r.first, CD.experiments[r.id].xmit || 0.5, (c.signal === undefined ? 100 : c.signal) / 100), e = Career.strategyEffect(s.strategies, 'ScienceTransmission', { sci: v }); const note = e.delta.funds || e.delta.rep ? ' (strategies: ' + (e.delta.funds ? Math.round(e.delta.funds) + ' funds' : '') + (e.delta.funds && e.delta.rep ? ', ' : '') + (e.delta.rep ? Math.round(e.delta.rep * 10) / 10 + ' reputation' : '') + ')' : ''; return h('td', { class: 'num', title: note.trim(), text: (Math.round(e.total.sci * 10) / 10) + (note ? ' *' : '') }); })()))))),
        h('p', { class: 'hint', text: 'Gain multiplier ×' + s.diff.gain[1] + ' on this career is not applied to the table (it applies when the science is credited). The science report in the game can show a smaller number once you have already returned that subject.' }));
    }

    // ---- milestones ("World First") ---------------------------------------------------------------------------
    function milestoneCard(c, s) {
      const ui = c.ms || (c.ms = { body: 'all', onlyNew: true, sort: 'funds' });
      const all = Career.milestoneList(s);
      const rows = all.filter((r) => (ui.body === 'all' || r.body === ui.body || (ui.body === 'single' && !r.body)) && (!ui.onlyNew || !r.done));
      rows.sort((a, b) => (ui.sort === 'funds' ? b.reward.funds - a.reward.funds : ui.sort === 'rep' ? b.reward.rep - a.reward.rep : b.reward.sci - a.reward.sci));
      const left = all.filter((r) => !r.done);
      const sum = (k) => left.reduce((a, r) => a + r.reward[k], 0);
      const bodySel = select([['all', 'All bodies'], ['single', 'One-off milestones']].concat(Object.keys(CD.bodyScience).map((b) => [b, b])), ui.body, (v) => { ui.body = v; changed(); }, 'Milestone body');
      const sortSel = select([['funds', 'Funds'], ['rep', 'Reputation'], ['sci', 'Science']], ui.sort, (v) => { ui.sort = v; changed(); }, 'Milestone sort');
      const only = h('input', { type: 'checkbox', 'aria-label': 'Only milestones not yet reached' });
      only.checked = !!ui.onlyNew;
      only.addEventListener('change', () => { ui.onlyNew = only.checked; changed(); });
      return h('details', { class: 'card' },
        h('summary', { text: 'Milestones ("World First"): what each first is worth' }),
        h('p', { class: 'hint', text: 'The game pays a reward the first time you reach each milestone (first orbit, first landing, first flag and so on), per body. The figures follow the game’s own formula (see the Research notes), include your difficulty gain (×' + s.diff.gain.join(', ×') + ') and your active strategies. ' + left.length + ' milestones in this list are still open: together ' + money(sum('funds')) + ' funds, ' + money(sum('sci')) + ' science and ' + money(sum('rep')) + ' reputation. Records (altitude, speed, distance, depth) pay by interval and are not listed. A save loaded from persistent.sfs marks the ones already reached.' }),
        h('div', { class: 'row' }, field('Body', bodySel), field('Best first by', sortSel), h('label', { class: 'inline' }, only, ' Only the ones not reached yet')),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Milestone', 'Body', 'Tier', 'Funds', 'Science', 'Reputation', ''].map((t, i) => h('th', { class: i >= 3 && i < 6 ? 'num' : '', text: t })))),
          h('tbody', {}, rows.slice(0, 80).map((r) => h('tr', { class: r.done ? 'dim' : '' },
            h('td', { text: r.label + (r.done ? ' (reached)' : '') }), h('td', { text: r.body || '—' }), h('td', { text: r.prestige + (r.outlier ? ', bonus ×1.5' : '') }),
            h('td', { class: 'num', text: money(r.reward.funds) }), h('td', { class: 'num', text: String(r.reward.sci) }), h('td', { class: 'num', text: String(r.reward.rep) }),
            h('td', {}, r.done ? null : h('button', { class: 'btn small', type: 'button', onclick: () => {
              c.ledger.push({ id: c.nextId++, day: dayOf(s) + 30, label: 'Milestone: ' + r.label + (r.body ? ' (' + r.body + ')' : ''), kind: 'milestone', funds: r.reward.funds, sci: r.reward.sci, rep: r.reward.rep });
              changed();
            } }, 'Plan reward'))))))),
        rows.length > 80 ? h('p', { class: 'hint', text: 'Showing the first 80 of ' + rows.length + '. Pick a body to narrow the list.' }) : null,
        h('h4', { text: 'Records: five steps each' }),
        h('p', { class: 'hint', text: 'Altitude, speed, distance and depth records pay in five steps as your best passes each mark (the game’s own thresholds, and the milestone reward of a record split five ways). Speed and distance count on any body, altitude only about the home world, depth only in the ocean. A loaded save marks the steps its best record has passed.' }),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Record', 'Step', 'At least', 'Funds', 'Science', 'Reputation'].map((t, i) => h('th', { class: i >= 2 ? 'num' : '', text: t })))),
          h('tbody', {}, Career.recordTable(s).flatMap((rec) => rec.steps.map((st) => h('tr', { class: st.reached ? 'dim' : '' },
            h('td', { text: st.step === 1 ? rec.label + (rec.best !== null ? ' (your best ' + Math.round(rec.best) + ' ' + rec.unit + ')' : '') : '' }), h('td', { text: String(st.step) + (st.reached ? ' (reached)' : '') }),
            h('td', { class: 'num', text: st.threshold.toLocaleString('en-US') + ' ' + rec.unit }), h('td', { class: 'num', text: money(st.funds) }), h('td', { class: 'num', text: String(Math.round(st.sci * 10) / 10) }), h('td', { class: 'num', text: String(Math.round(st.rep * 10) / 10) }))))))));
    }

    // ---- strategies -------------------------------------------------------------------------------------------
    function strategyCard(c, s) {
      const t = Career.strategyTable(s);
      const act = (id) => (s.strategies || []).find((x) => x.id === id);
      const sample = { funds: 100000, sci: 10, rep: 10 };
      const examples = [['a 100,000 contract reward', 'ContractReward'], ['a milestone of the same size', 'Progression'], ['10 science transmitted', 'ScienceTransmission']];
      const effect = (reason) => Career.strategyEffect(s.strategies || [], reason, sample).delta;
      const say = (d) => ['funds', 'sci', 'rep'].map((k) => (Math.abs(d[k]) > 1e-9 ? sgn(d[k]) + ' ' + (k === 'sci' ? 'science' : k === 'rep' ? 'reputation' : 'funds') : '')).filter(Boolean).join(', ') || 'nothing';
      return h('details', { class: 'card' },
        h('summary', { text: 'Strategies (' + t.used + ' of ' + t.slots + ' slots in use)' }),
        h('p', { class: 'hint', text: 'Strategies trade one kind of income for another while they last. Your Administration level allows ' + t.slots + ' at a time and a commitment of up to ' + Math.round(t.maxCommit * 100) + '%. Turn one on to see what it does to the income in the milestone list and below. The size of the effect follows the commitment slider; the starting price (funds, reputation or science) scales with it too. Conversion rates and prices are the game’s; how each effect combines with the others was read from the code but not compared with a played save.' }),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Strategy', 'Department', 'What it does', 'On', 'Commitment', 'Starting price'].map((x) => h('th', { text: x })))),
          h('tbody', {}, t.rows.map((r) => {
            const a = act(r.id);
            const on = h('input', { type: 'checkbox', 'aria-label': r.title + ' active' });
            on.checked = !!a;
            on.addEventListener('change', () => {
              s.strategies = (s.strategies || []).filter((x) => x.id !== r.id);
              if (on.checked) s.strategies.push({ id: r.id, factor: Math.min(0.05, t.maxCommit) });
              changed();
            });
            const f = a ? num(Math.round(a.factor * 100), (v) => { a.factor = Math.max(0, Math.min(t.maxCommit, v / 100)); changed(); }, { min: 0, step: 5, size: 4, label: r.title + ' commitment percent' }) : null;
            const cost = Career.strategyCost(r.id, a ? a.factor : 0);
            const priceText = [cost.funds ? money(cost.funds) + ' funds' : '', cost.rep ? cost.rep + ' reputation' : '', cost.sci ? cost.sci + ' science' : ''].filter(Boolean).join(', ') || 'free';
            return h('tr', {},
              h('td', { text: r.title + (r.allowed ? '' : ' (not offered at your reputation)') }), h('td', { text: r.dept }),
              h('td', { text: r.effects.map((e) => e.note).filter(Boolean).join('; ') }), h('td', {}, on), h('td', {}, f, f ? ' %' : null), h('td', { text: priceText }));
          })))),
        h('p', { class: 'hint', text: (s.strategies || []).length ? 'With your active strategies: ' + examples.map((e) => e[0] + ' changes by ' + say(effect(e[1]))).join('; ') + '.' : 'No strategy is active.' }));
    }

    // ---- contracts from the save ------------------------------------------------------------------------------
    // ---- the Mobile Processing Lab ------------------------------------------------------------------------------
    function labCard(c) {
      const Lab = window.KSPLab, lab = Lab && Lab.part();
      if (!lab) return null;
      const L = c.lab || (c.lab = { data: 750, levels: '3', days: 30, held: 0 });
      const V = L.value || (L.value = { ref: 10, where: 'orbit', sameBody: true, atHome: false });
      const levels = String(L.levels).split(/[ ,;]+/).filter((x) => x !== '').map((x) => parseInt(x, 10)).filter((x) => isFinite(x));
      const r = Lab.run({ data: L.data, levels: levels, days: L.days, held: L.held });
      const txt = (v) => (!isFinite(v) ? 'never' : v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US'));
      const levelsIn = h('input', { type: 'text', value: String(L.levels), size: 8, 'aria-label': 'Scientist levels in the lab', spellcheck: 'false' });
      levelsIn.addEventListener('change', () => { L.levels = levelsIn.value; changed(); });
      return h('details', { class: 'card' },
        h('summary', { text: 'Research lab: science from stored data' }),
        h('p', { class: 'hint', text: 'The Mobile Processing Lab holds up to ' + lab.storage + ' Mits of experiment data and turns it into science (×' + lab.mult + ' per unit of data), a fixed share each second: the more scientists, and the higher their level, the faster. It needs ' + lab.power + ' charge per second while it runs (' + lab.ec + ' for the lab\'s own systems), stops when it holds ' + lab.cap + ' science (transmit or bring it home), and does nothing without a scientist. Read from the game\'s converter code (Rate = multiplier × scientists × data ÷ 10^' + lab.time + '; each scientist counts 1 + ' + lab.scientist + ' × level). The lab\'s bonus on transmitted science is not included.' }),
        h('div', { class: 'row' }, field('Data in the lab (Mits)', num(L.data, (v) => { L.data = v === null ? 750 : Math.max(0, Math.min(lab.storage, v)); changed(); })),
          field('Scientist levels (e.g. 3 or 5 5)', levelsIn), field('Days to run (6 h)', num(L.days, (v) => { L.days = v === null ? 30 : Math.max(0, v); changed(); })), field('Science already held', num(L.held, (v) => { L.held = v === null ? 0 : Math.max(0, v); changed(); }))),
        h('h4', { text: 'What one result is worth to the lab' }),
        h('p', { class: 'hint', text: 'The lab stores the result\u2019s recovery value (the "Recovery" science in the result dialog) with bonuses, rounded: ×' + (1 + lab.surface) + ' if the lab is landed, ×' + (1 + lab.context) + ' if the result was made at the body the lab is at, and ×' + lab.home + ' if it is landed or splashed at the home world. Transmitting a result does not get these: its bonus comes from signal strength (Network tab, science).' }),
        h('div', { class: 'row' }, field('Recovery value (science)', num(V.ref, (v) => { V.ref = v === null ? 0 : Math.max(0, v); changed(); })),
          field('The lab is', select([['orbit', 'in space'], ['landed', 'landed'], ['splashed', 'splashed']], V.where, (x) => { V.where = x; changed(); })),
          h('label', { class: 'chk' }, (() => { const i = h('input', { type: 'checkbox', checked: !!V.sameBody }); i.addEventListener('change', () => { V.sameBody = i.checked; changed(); }); return i; })(), ' result made at this body'),
          h('label', { class: 'chk' }, (() => { const i = h('input', { type: 'checkbox', checked: !!V.atHome }); i.addEventListener('change', () => { V.atHome = i.checked; changed(); }); return i; })(), ' the body is the home world')),
        (() => { const w = Lab.labValue(V.ref, { landed: V.where === 'landed', splashed: V.where === 'splashed', sameBody: V.sameBody, atHome: V.atHome }, lab);
          return h('p', { text: 'The lab stores ' + w.data + ' Mits for this result' + (w.factors.length ? ' (' + w.factors.join(', ') + ')' : ' (no bonus)') + ': ' + (isFinite(w.fits) ? 'about ' + w.fits + ' like it fit in ' + lab.storage + ' Mits, ' : '') + 'and it pays ' + w.science + ' science once processed.' }); })(),
        r.ok ? h('div', {},
          h('p', { text: 'Science made in ' + L.days + ' days: ' + txt(r.science) + (r.capped ? ' (the lab fills up at ' + lab.cap + ': it stops there until you send it)' : '') + '. Data left: ' + txt(r.dataLeft) + ' Mits. At the start it makes ' + txt(r.startPerDay) + ' science per day.' }),
          h('p', { class: 'hint', text: 'The data halves every ' + txt(r.halfLifeDays) + ' days; the lab holds ' + lab.cap + ' science after ' + txt(r.daysToCap) + ' days. Charge for ' + L.days + ' days: ' + txt(r.ecPerDay * L.days) + ' units, so about ' + txt(r.ecPerDay / Lab.DAY) + ' per second to keep it running.' })) :
          h('div', { class: 'status bad', text: r.reason }));
    }

    // the hover text of a contract row: what it asks for (its own fields) and how far each parameter is
    function contractTitle(x) {
      const bits = Object.keys(x.info || {}).slice(0, 8).map((k) => k + ': ' + x.info[k]);
      const ps = (x.params || []).map((p) => '\u00a0'.repeat(p.depth * 2) + (p.state === 'Complete' ? '\u2713 ' : p.state === 'Failed' ? '\u2717 ' : '\u25cb ') + p.name.replace(/([a-z])([A-Z])/g, '$1 $2') + (Object.keys(p.info).length ? ' (' + Object.keys(p.info).slice(0, 4).map((k) => k + ' ' + p.info[k]).join(', ') + ')' : ''));
      return bits.concat(ps).join('\n');
    }
    function contractCard(c, s) {
      if (!s.contracts.length) return null;
      const adv = s.contracts.reduce((a, x) => a + x.advance, 0), rew = s.contracts.reduce((a, x) => a + x.reward, 0);
      const act = s.contracts.filter((x) => x.state === 'Active');
      return h('details', { class: 'card', open: true },
        h('summary', { text: 'Contracts in the save (' + s.contracts.length + ')' }),
        h('p', { class: 'hint', text: act.length + ' active, ' + (s.contracts.length - act.length) + ' offered. Rewards of the active ones add up to ' + money(act.reduce((a, x) => a + x.reward, 0)) + ' funds. Mission Control level ' + (s.facilities.MissionControl || 1) + ' allows ' + (Career.effects('MissionControl', s.facilities.MissionControl || 1)[0][1]) + ' at a time.' }),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['State', 'Contract', 'Body', 'Advance', 'Reward', 'Penalty', 'Science', 'Rep', ''].map((t, i) => h('th', { class: i >= 3 && i < 8 ? 'num' : '', text: t })))),
          h('tbody', {}, s.contracts.map((x) => h('tr', {},
            h('td', { text: x.state }), h('td', { text: x.type.replace(/([a-z])([A-Z])/g, '$1 $2'), title: contractTitle(x) }), h('td', { text: x.body }),
            h('td', { class: 'num', text: money(x.advance) }), h('td', { class: 'num', text: money(x.reward) }), h('td', { class: 'num', text: money(x.failure) }),
            h('td', { class: 'num', text: String(Math.round(x.sci * 10) / 10) }), h('td', { class: 'num', text: String(Math.round(x.rep * 10) / 10) }),
            h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => {
              const d = dayOf(s);
              c.ledger.push({ id: c.nextId++, day: d + 20, label: x.type + (x.body ? ' ' + x.body : '') + ' contract reward', kind: 'contract', funds: x.reward, sci: x.sci, rep: x.rep });
              changed();
            } }, 'Plan reward'))))))),
        h('p', { class: 'hint', text: 'Hover a contract name to see what it asks for and how far each of its parameters has got. ' + (act.length ? act.map((x) => x.type.replace(/([a-z])([A-Z])/g, '$1 $2') + ': ' + (x.params || []).filter((p) => p.state === 'Complete').length + ' of ' + (x.params || []).length + ' parameters done').join('; ') + '. ' : '') + 'Advances (' + money(adv) + ' in total) were already paid when you accepted the active ones.' }));
    }

    // ---- which contracts the game will offer: the weights --------------------------------------------------------
    function mixCard(c) {
      if (!Contracts) return null;
      const m = c.mix || (c.mix = { weights: {}, types: null, contracts: [], loaded: '' });
      const file = h('input', { type: 'file', accept: '.sfs,.txt', 'aria-label': 'KSP save for the contract weights' });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        if (!f) return;
        f.text().then((text) => {
          const r = Contracts.fromSave(text);
          if (!r) { status.className = 'status bad'; status.textContent = 'That save has no contract system (it needs a career or science save).'; return; }
          m.weights = r.weights; m.types = r.types; m.contracts = r.contracts.map((x) => ({ type: x.type, seed: x.seed, state: x.state, finished: x.finished })); m.loaded = f.name;
          changed();
        });
      });
      const types = m.types && m.types.length ? m.types : Contracts.TYPES;
      const rows = Contracts.mix(m.weights, types);
      const replay = m.contracts.length ? Contracts.replay({ weights: m.weights, types: types, contracts: m.contracts }) : [];
      const same = replay.filter((x) => x.same).length;
      const W = Contracts.W;
      const batches = m.contracts.length ? Contracts.batches({ weights: m.weights, types: types, contracts: m.contracts }).filter((b) => b.contracts.length > 1 || !b.same) : [];
      return h('details', { class: 'card' },
        h('summary', { text: 'Which contracts to expect (weights)' }),
        h('p', { class: 'hint', text: 'Each time the game makes a contract it first picks the type by weight: every type starts at ' + W.def + ', accepting one adds ' + W.accept + ', declining or letting one lapse takes ' + (-W.decline) + ', and the weight stays between ' + W.min + ' and ' + W.max + '. So taking the kind you want makes more of them appear, and declining the rest thins them out. Which exact contract is offered next cannot be predicted from a save: the game seeds each refresh from the clock of your computer (the seed is saved only with a contract that exists), and the details of the contract (body, parameters) then depend on your whole game. Load a save to see its own weights.' }),
        h('div', { class: 'row' }, field('persistent.sfs (the weights live in it)', file)),
        m.loaded ? h('p', { class: 'status ok', role: 'status', text: 'Weights from ' + m.loaded + '. ' + (replay.length ? 'The first pick for the seed of each of its ' + replay.length + ' contracts gives the saved type for ' + same + ' of them (it is exact while the weights have not moved since the contract was made, so a lower figure only shows how far they have drifted).' : '') }) : null,
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Contract type', 'Weight', 'Chance on one pick', 'Accepts to reach the cap'].map((t, i) => h('th', { class: i > 0 ? 'num' : '', text: t })))),
          h('tbody', {}, rows.map((r) => h('tr', {}, h('td', { text: r.type.replace(/Contract$/, '').replace(/([a-z])([A-Z])/g, '$1 $2') }), h('td', { class: 'num', text: String(r.weight) }),
            h('td', { class: 'num', text: (r.chance * 100).toFixed(1) + ' %' }), h('td', { class: 'num', text: r.weight >= W.max ? 'at the cap' : String(Contracts.stepsTo(r.weight, 'accept').steps) })))))),
        batches.length ? h('div', { class: 'scroll' }, h('p', { class: 'hint', text: 'Contracts made in one refresh share their weights. A batch the weights of the save explain exactly is marked yes; for the others the weights were different when it was made (you accepted or declined since). A batch also pins down the total of all the weights at that moment: these totals would have given the saved types (the total now is ' + batches[0].currentTotal + ').' }),
          h('table', {}, h('thead', {}, h('tr', {}, ['Batch', 'Types', 'Fits the weights now', 'Totals that fit then'].map((t) => h('th', { text: t })))),
            h('tbody', {}, batches.map((b) => h('tr', {}, h('td', { text: b.contracts.length + ' contract' + (b.contracts.length > 1 ? 's' : '') + ', seeds ' + b.seeds[0] + (b.seeds[1] !== b.seeds[0] ? ' to ' + b.seeds[1] : '') }),
              h('td', { text: Array.from(new Set(b.contracts.map((x) => x.type.replace(/Contract$/, '')))).join(', ') }), h('td', { text: b.same ? 'yes' : 'no' }),
              h('td', { text: b.totals.length ? (b.totals.length >= 12 ? 'many (any from ' + b.totals[0] + ')' : b.totals.join(', ')) : 'none: not made by this rule (another list of types?)' })))))) : null,
        h('p', { class: 'hint', text: 'A chance is for the first pick only: a type that cannot be made at the moment (no suitable vessel, body not reached, tech missing) is refused and the game tries again with the next seed, up to ' + W.attempts + ' times, so the types you can actually be given are more likely than the table says.' }));
    }

    render();
    return { update: render };
  }

  App.registerTab('career', 'Career', build, 'antennas');
})();
