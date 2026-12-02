// SPDX-License-Identifier: AGPL-3.0-or-later
/* Mission files tab: read a Making History mission (persistent.mission) and see its objectives in order, what each test asks for, the vessels it spawns with their
 * build rules, and the score on offer; check the rockets imported on the Missions tab against those rules. Uses js/missionfile.js. Files are read in the browser only. */
(function () {
  'use strict';

  const App = window.KSPApp;
  const MF = window.KSPMissionFile;
  const h = App.h;
  let loaded = [];                                                      // parsed missions of this visit (not stored: the files are large)

  function build(root) {
    const out = h('div', {});
    root.append(out);
    const S = () => App.state.missionfile;
    const changed = () => { App.saveState(); render(); };
    const status = h('p', { class: 'status', role: 'status' });

    function addFiles(files) {
      const list = Array.from(files);
      if (!list.length) return;
      Promise.all(list.map((f) => f.text().then((t) => ({ name: f.name, m: MF.parse(t) })))).then((rs) => {
        const bad = rs.filter((r) => !r.m).map((r) => r.name);
        rs.filter((r) => r.m).forEach((r) => { loaded = loaded.filter((x) => x.id !== r.m.id).concat([r.m]); });
        if (loaded.length) S().sel = loaded[loaded.length - 1].id;
        status.className = bad.length ? 'status bad' : 'status ok';
        status.textContent = bad.length ? 'Not a mission file: ' + bad.join(', ') : 'Read ' + rs.length + ' mission file(s).';
        render();
      });
    }

    function render() {
      const s = S();
      const file = h('input', { type: 'file', accept: '.mission,.txt,.cfg', multiple: true, hidden: true, 'aria-label': 'Mission files' });
      file.addEventListener('change', () => addFiles(file.files || []));
      const parts = [h('div', { class: 'card' }, h('h2', { text: 'Mission files (Making History)' }),
        h('p', { class: 'hint', text: 'Load a mission you made or downloaded: the file is persistent.mission inside its folder (KSP/saves/<save>/Missions/<name>/, or GameData/SquadExpansion/MakingHistory/Missions/<name>/ for the stock ones). The app lists the objectives in order, what each test asks for, the vessels the mission spawns with their build rules, and the score on offer, and checks your rockets (imported on the Missions tab) against the rules. It reads the file; it does not run the mission. Nothing is uploaded.' }),
        h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => file.click() }, 'Load mission files…'), file), status)];
      if (!loaded.length) { out.replaceChildren(...parts); return; }
      if (!loaded.some((m) => m.id === s.sel)) s.sel = loaded[0].id;
      const m = loaded.find((x) => x.id === s.sel);
      const pick = h('select', { 'aria-label': 'Mission' }, loaded.map((x) => h('option', { value: x.id, text: x.title + (x.difficulty ? ' (' + x.difficulty + ')' : '') })));
      pick.value = s.sel; pick.addEventListener('change', () => { s.sel = pick.value; changed(); });
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'Mission'), h('div', { class: 'row' }, pick),
        h('p', { text: (m.author ? 'By ' + m.author + '. ' : '') + m.nodes.length + ' steps, ' + m.objectives.length + ' of them objectives; ' + m.vessels.length + ' vessel(s); ' + (m.roster.length ? m.roster.length + ' kerbals in the roster; ' : '') + (m.score ? m.score.toLocaleString('en-US') + ' points on offer across all branches' : 'no score') + '.' }),
        m.briefing ? h('p', { class: 'hint', text: m.briefing.replace(/<br\s*\/?>/gi, ' ') }) : null));

      // vessels and the check against the imported rockets
      const crafts = (App.state.missions && App.state.missions.crafts) || [];
      m.vessels.forEach((v, vi) => {
        const key = m.id + ':' + vi;
        const cs = h('select', { 'aria-label': 'Rocket to check against ' + v.name }, [h('option', { value: '', text: '(pick a rocket from the Missions tab)' })].concat(crafts.map((c) => h('option', { value: String(c.id), text: c.name }))));
        cs.value = (s.check && s.check[key]) || ''; cs.addEventListener('change', () => { s.check = s.check || {}; s.check[key] = cs.value; changed(); });
        const c = crafts.find((x) => String(x.id) === ((s.check && s.check[key]) || ''));
        const res = c ? MF.checkCraft(v, { parts: c.parts, mass: c.mass, cost: c.cost, stages: (c.stages || []).length, crew: c.crew, partNames: Object.keys(c.names || {}) }) : null;
        parts.push(h('div', { class: 'card' }, h('h3', {}, 'Vessel: ' + (v.name || 'unnamed')),
          v.description ? h('p', { class: 'hint', text: v.description }) : null,
          h('p', { text: v.rules.length ? 'Build rules: ' + v.rules.map((r) => r.text).join('; ') + '.' : 'No build rules.' }),
          v.availableParts.length ? h('p', { class: 'hint', text: 'Allowed parts (' + v.availableParts.length + '): ' + v.availableParts.join(', ') + (v.requiredParts.length ? '. Required: ' + v.requiredParts.join(', ') + '.' : '.') }) : null,
          h('div', { class: 'row' }, cs),
          res ? (res.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Rule', 'Your rocket', ''].map((t) => h('th', { text: t })))),
            h('tbody', {}, res.map((r) => h('tr', {}, h('td', { text: r.rule }), h('td', { text: r.have }), h('td', { class: r.ok ? 'good' : 'bad', text: r.ok ? 'OK' : 'Breaks the rule' })))))) : h('p', { class: 'hint', text: 'This vessel has no rules to check.' })) : null));
      });

      // objectives in order
      const rows = m.nodes.filter((n) => n.objective || n.tests.some((t) => t.module !== 'TestTimeSinceNode' && t.module !== 'TestEmptyTrue') || n.score || n.vessel).slice(0, 400);
      parts.push(h('div', { class: 'card' }, h('h3', {}, 'Steps in order'),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Step', 'Kind', 'What it asks or does', 'Score'].map((t, i) => h('th', { class: i === 3 ? 'num' : '', text: t })))),
          h('tbody', {}, rows.map((n) => h('tr', {}, h('td', { text: n.title || '(untitled)' }), h('td', { text: n.category || '' }),
            h('td', { text: n.tests.map((t) => t.text).concat(n.actions.filter((a) => a.module !== 'ActionMissionScore' && a.module !== 'ActionDialogMessage').map((a) => a.text)).join('; ') || (n.description || '') }),
            h('td', { class: 'num', text: n.score ? String(n.score) : '' })))))),
        h('p', { class: 'hint', text: 'Steps follow the connectors from the start node; a mission with branches lists every branch, so the score on offer is the sum over all of them, not what one run earns. Logic blocks (and, or, then) and restarts are not evaluated.' })));
      out.replaceChildren(...parts);
    }
    render();
    return { update: render };
  }

  App.registerTab('missionfile', 'Mission files', build, 'antennas');
})();
