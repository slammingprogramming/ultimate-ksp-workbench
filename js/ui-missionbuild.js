// SPDX-License-Identifier: AGPL-3.0-or-later
/* Mission builder card for the Mission files tab: write a Making History persistent.mission from a list of steps (dialogs, orbits, altitudes, landings, flags, waits, score), check it
 * the way the reader walks it, and download it. Uses js/missionbuild.js; loaded before js/ui-missionfile.js, which calls KSPMissionBuildUI.card(). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Mb = window.KSPMissionBuild;
  const h = App.h;

  const field = (label, el) => h('div', { class: 'field' }, h('label', { text: label }), el);
  const text = (value, onChange, label, size) => { const i = h('input', { type: 'text', value: value || '', size: size || 20, 'aria-label': label }); i.addEventListener('change', () => onChange(i.value)); return i; };
  const num = (value, onChange, label) => { const i = h('input', { type: 'number', value: value === null || value === undefined ? '' : String(value), step: 'any', size: 8, 'aria-label': label }); i.addEventListener('change', () => { const v = parseFloat(i.value); onChange(isFinite(v) ? v : null); }); return i; };
  const select = (options, value, onChange, label) => { const s = h('select', { 'aria-label': label }, options.map((o) => h('option', { value: o[0], text: o[1] }))); s.value = value; s.addEventListener('change', () => onChange(s.value)); return s; };
  const BODIES = Object.keys(Mb.BODY_INDEX).filter((b) => b !== 'Kerbol');

  const DEFAULT = { name: 'My mission', title: 'My mission', briefing: 'Build a rocket and complete the steps.', author: '', difficulty: 'Beginner', startType: 'VAB', crewName: 'Jebediah Kerman', crewTrait: 'Pilot',
    steps: [{ kind: 'dialog', heading: 'Welcome', message: 'Your goal is to reach orbit.' }, { kind: 'orbit', body: 'Kerbin', altitude: 100000, accuracy: 90, points: 1000, title: 'Reach orbit' }] };

  function card(ctx) {
    const S = ctx.state;
    if (!S.build) S.build = JSON.parse(JSON.stringify(DEFAULT));
    const B = S.build, res = h('div', {});
    const stepRow = (s, i) => {
      const kind = Mb.KINDS[s.kind];
      const inputs = kind.params.map((p) => {
        if (p.type === 'bool') { const c = h('input', { type: 'checkbox', 'aria-label': p.label + ' ' + (i + 1) }); c.checked = s[p.key] === undefined ? p.def : !!s[p.key]; c.addEventListener('change', () => { s[p.key] = c.checked; ctx.changed(); }); return field(p.label, c); }
        if (p.type === 'body') return field(p.label, select(BODIES.map((b) => [b, b]), s[p.key] || p.def, (v) => { s[p.key] = v; ctx.changed(); }, p.label + ' ' + (i + 1)));
        if (p.type === 'op') return field(p.label, select([['GreaterThan', 'more than'], ['LessThan', 'fewer than'], ['Equal', 'exactly']], s[p.key] || p.def, (v) => { s[p.key] = v; ctx.changed(); }, p.label + ' ' + (i + 1)));
        if (p.type === 'number') return field(p.label, num(s[p.key] === undefined ? p.def : s[p.key], (v) => { s[p.key] = v === null ? p.def : v; ctx.changed(); }, p.label + ' ' + (i + 1)));
        return field(p.label, text(s[p.key] === undefined ? p.def : s[p.key], (v) => { s[p.key] = v; ctx.changed(); }, p.label + ' ' + (i + 1), p.key === 'message' ? 40 : 20));
      });
      return h('div', { class: 'row card-inner' },
        h('strong', { text: String(i + 1) + '.' }),
        field('Step', select(Object.keys(Mb.KINDS).map((k) => [k, Mb.KINDS[k].label]), s.kind, (v) => { const keep = { title: s.title, points: s.points }; B.steps[i] = Object.assign({ kind: v }, keep); ctx.changed(); }, 'Step kind ' + (i + 1))),
        s.kind === 'dialog' || s.kind === 'score' ? null : field('Name', text(s.title || '', (v) => { s.title = v; ctx.changed(); }, 'Step name ' + (i + 1))),
        ...inputs,
        s.kind === 'dialog' || s.kind === 'score' ? null : field('Score on pass', num(s.points || 0, (v) => { s.points = v || 0; ctx.changed(); }, 'Score ' + (i + 1))),
        h('button', { class: 'btn small ghost', type: 'button', 'aria-label': 'Move step ' + (i + 1) + ' up', disabled: i === 0, onclick: () => { B.steps.splice(i - 1, 0, B.steps.splice(i, 1)[0]); ctx.changed(); } }, '↑'),
        h('button', { class: 'btn small ghost', type: 'button', 'aria-label': 'Move step ' + (i + 1) + ' down', disabled: i === B.steps.length - 1, onclick: () => { B.steps.splice(i + 1, 0, B.steps.splice(i, 1)[0]); ctx.changed(); } }, '↓'),
        h('button', { class: 'btn small ghost danger', type: 'button', 'aria-label': 'Remove step ' + (i + 1), onclick: () => { B.steps.splice(i, 1); ctx.changed(); } }, '×'));
    };
    const make = () => {
      res.replaceChildren(h('span'));
      try {
        const spec = { name: B.name, title: B.title, briefing: B.briefing, author: B.author, difficulty: B.difficulty, startType: B.startType, crew: [{ name: B.crewName || 'Jebediah Kerman', trait: B.crewTrait || 'Pilot' }], steps: B.steps };
        const b = Mb.build(spec), c = Mb.check(b.text);
        const url = URL.createObjectURL(new Blob([b.text], { type: 'text/plain' }));
        const a = h('a', { href: url, download: 'persistent.mission', class: 'btn' }, 'Download persistent.mission');
        res.replaceChildren(
          h('p', { class: c.ok ? 'status ok' : 'status bad', text: c.ok ? 'Built ' + c.nodes + ' nodes; walking through it with every test met takes ' + c.walked.length + ' steps to a success end and awards ' + c.score + ' points.' : c.problems.join(' ') }),
          a,
          h('p', { class: 'hint', text: 'Put the file in KSP/saves/<save>/Missions/' + (B.name || 'My mission') + '/persistent.mission (make the folder), or open the Mission Builder in the game and import it. Not tested in the game: the format was copied from the stock missions, so check it in the Mission Builder before sharing.' }));
      } catch (e) { res.replaceChildren(h('p', { class: 'status bad', text: 'Could not build: ' + e.message })); }
    };
    return h('div', { class: 'card' }, h('h3', {}, 'Build a mission'),
      h('p', { class: 'hint', text: 'A straight chain of steps from Start to a success end: messages, reaching an altitude or an orbit, entering a sphere of influence, landing, splashing down, planting a flag, waiting, awarding score. The player builds the rocket in the VAB. For branches, spawned vessels and part limits use the game\'s Mission Builder.' }),
      h('div', { class: 'row' },
        field('File and folder name', text(B.name, (v) => { B.name = v; ctx.changed(); }, 'Mission name')),
        field('Title', text(B.title, (v) => { B.title = v; ctx.changed(); }, 'Mission title')),
        field('Author', text(B.author, (v) => { B.author = v; ctx.changed(); }, 'Mission author')),
        field('Difficulty', select([['Beginner', 'Beginner'], ['Intermediate', 'Intermediate'], ['Advanced', 'Advanced']], B.difficulty, (v) => { B.difficulty = v; ctx.changed(); }, 'Mission difficulty')),
        field('Starts in', select([['VAB', 'The VAB'], ['SPH', 'The SPH']], B.startType, (v) => { B.startType = v; ctx.changed(); }, 'Start type')),
        field('Crew member', text(B.crewName, (v) => { B.crewName = v; ctx.changed(); }, 'Crew name')),
        field('Role', select([['Pilot', 'Pilot'], ['Engineer', 'Engineer'], ['Scientist', 'Scientist']], B.crewTrait, (v) => { B.crewTrait = v; ctx.changed(); }, 'Crew role'))),
      field('Briefing', text(B.briefing, (v) => { B.briefing = v; ctx.changed(); }, 'Mission briefing', 80)),
      ...B.steps.map(stepRow),
      h('div', { class: 'row' },
        select([['', 'Add a step…']].concat(Object.keys(Mb.KINDS).map((k) => [k, Mb.KINDS[k].label])), '', (v) => { if (!v) return; const s = { kind: v }; for (const p of Mb.KINDS[v].params) s[p.key] = p.def; B.steps.push(s); ctx.changed(); }, 'Add a step'),
        h('button', { class: 'btn', type: 'button', onclick: make }, 'Build the file')),
      res);
  }

  window.KSPMissionBuildUI = { card: card };
})();
