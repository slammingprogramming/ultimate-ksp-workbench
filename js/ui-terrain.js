// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPTerrain: the optional "exact terrain" pack, shared by the Rover routes and Landing tabs. The pack (made on your computer from your copy of the game with
 * scripts/build-terrain-pack.js) holds the game's terrain-generator numbers and height maps; js/pqs.js turns it into the height of the ground at any point.
 * It is read in the browser and kept in this browser's IndexedDB so it does not have to be loaded again; it is never uploaded (the page makes no network requests). */
(function () {
  'use strict';

  const App = window.KSPApp;
  const Pqs = window.KSPPqs;
  const h = App.h;
  const DB = 'kspcomm-terrain', STORE = 'pack', KEY = 'terrain-pack';
  const listeners = [];
  const T = { pack: null, label: '', error: '', busy: false };

  function idb(fn) {
    return new Promise((resolve) => {
      try {
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
        rq.onerror = () => resolve(null);
        rq.onsuccess = () => { try { fn(rq.result.transaction(STORE, 'readwrite').objectStore(STORE), resolve); } catch (e) { resolve(null); } };
      } catch (e) { resolve(null); }
    });
  }
  const save = (bytes, label) => idb((st, done) => { const r = st.put({ bytes: bytes, label: label }, KEY); r.onsuccess = () => done(true); r.onerror = () => done(false); });
  const restore = () => idb((st, done) => { const r = st.get(KEY); r.onsuccess = () => done(r.result || null); r.onerror = () => done(null); });
  const forget = () => idb((st, done) => { const r = st.delete(KEY); r.onsuccess = () => done(true); r.onerror = () => done(false); });

  async function gunzip(buf) {
    if (typeof DecompressionStream === 'undefined') throw new Error('this browser cannot unzip files (no DecompressionStream)');
    const stream = new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')));
    return stream.arrayBuffer();
  }
  function notify() { listeners.forEach((f) => { try { f(); } catch (e) { /* a tab that was torn down */ } }); }

  async function use(bytes, label, store) {
    const raw = await gunzip(bytes);
    const pack = Pqs.loadPack(raw);
    if (!pack.header || !pack.header.bodies) throw new Error('not a terrain pack');
    T.pack = pack; T.label = label; T.error = '';
    if (store) await save(bytes, label);
  }
  T.onChange = (f) => { listeners.push(f); };
  /** The height function of a body from the pack, or null. */
  T.body = (name) => (T.pack && T.pack.has(name) ? T.pack.body(name) : null);
  T.load = async function (file) {
    T.busy = true; T.error = ''; notify();
    try { await use(await file.arrayBuffer(), file.name, true); } catch (e) { T.error = 'Could not read that file: ' + e.message; }
    T.busy = false; notify();
  };
  T.forget = async function () { T.pack = null; T.label = ''; await forget(); notify(); };
  restore().then(async (r) => { if (r && r.bytes) { try { await use(r.bytes, r.label, false); } catch (e) { /* a stale pack: ignore */ } notify(); } });

  /** The card to load or forget the pack. */
  T.card = function () {
    const file = h('input', { type: 'file', accept: '.pack,.gz', 'aria-label': 'terrain pack file' });
    file.addEventListener('change', () => { if (file.files && file.files[0]) T.load(file.files[0]); });
    return h('div', { class: 'card' }, h('h3', {}, 'Exact terrain (optional)'),
      h('p', { class: 'hint' }, 'The game builds its ground from height maps plus noise whose random tables are seeded from fixed numbers, so the ground is the same in every save and can be computed exactly. ' +
        'The program for that is in this app; the game\'s height maps are not (they are the game\'s data), so you make a pack from your own copy of the game once: ' +
        'python tools/unityscan/unityscan.py "<KSP folder>" facts.json --terrain=terrain, then node scripts/build-terrain-pack.js terrain. Load the file it makes here. It stays in this browser and is never uploaded.'),
      h('div', { class: 'row' }, file, T.pack ? h('button', { class: 'btn ghost', type: 'button', onclick: () => T.forget() }, 'Forget the pack') : null),
      T.busy ? h('p', { class: 'status', role: 'status', text: 'Reading the pack…' }) : null,
      T.error ? h('p', { class: 'status bad', role: 'status', text: T.error }) : null,
      T.pack ? h('p', { class: 'status ok', role: 'status', text: 'Loaded ' + T.label + ': ' + T.pack.names().join(', ') + '. Heights agree with objects lying on the ground in the game to a metre or two; the flat areas of the space centre and the other launch sites, and the polar caps of Kerbin, are not in the generator yet.' }) : null);
  };
  window.KSPTerrain = T;
})();
