// SPDX-License-Identifier: AGPL-3.0-or-later
/* KSPLab: what the Mobile Processing Lab turns stored experiment data into (ModuleScienceConverter, read with tools/ildump; numbers in js/flight-data.js, part `lab`).
 * Each second the converter processes dt x dataProcessingMultiplier x scientists x dataStored / 10^researchTime of the data in the lab and pays scienceMultiplier per unit of it,
 * where scientists = the sum over the crew with the science skill of (1 + scientistBonus x experience level). The stored data therefore decays exponentially. The converter
 * stops (and the lab shows "Science storage full") when the science it holds would pass scienceCap: transmit or collect it. Needs electric charge (powerRequirement/s). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./flight-data.js'));
  else root.KSPLab = factory(root.KSPFlightData);
})(typeof self !== 'undefined' ? self : this, function (FD) {
  'use strict';

  const DAY = 21600;
  /** The lab part's numbers (or null when the data has none). */
  function part() { const p = FD.parts.Large_Crewed_Lab; return p && p.lab ? p.lab : null; }

  /** The crew factor: levels = experience levels (0-5) of the scientists on board. */
  function scientists(levels, lab) {
    lab = lab || part();
    return (levels || []).reduce((s, l) => s + 1 + lab.scientist * Math.max(0, Math.min(5, l)), 0);
  }

  /** rate constant per second: the share of the stored data processed each second. */
  function decay(levels, lab) { lab = lab || part(); return lab.rate * scientists(levels, lab) / Math.pow(10, lab.time); }

  /** Run the lab for `days` (6-hour days) from `data` Mits stored. Returns the science made, the data left, the rate at the start (science per day) and the days to reach each share. */
  function run(opts) {
    const lab = opts.lab || part();
    if (!lab) return null;
    const data = Math.max(0, Math.min(lab.storage, opts.data === undefined ? lab.storage : opts.data));
    const S = scientists(opts.levels || [], lab), k = lab.rate * S / Math.pow(10, lab.time);
    const days = opts.days === undefined ? 30 : opts.days, held = opts.held || 0;
    const room = Math.max(0, lab.cap - held);                              // science the lab can still hold before it must be sent
    if (S === 0) return { ok: false, scientists: 0, reason: 'The lab needs at least one scientist on board to run.', k: 0 };
    const sci = (t) => lab.mult * data * (1 - Math.exp(-k * t));            // science made after t seconds, before the cap
    const total = lab.mult * data;                                          // every unit of data processed
    const t = days * DAY, made = Math.min(sci(t), room);
    const timeFor = (x) => (x >= total ? Infinity : -Math.log(1 - x / total) / k);
    return {
      ok: true, scientists: S, k: k, startPerDay: lab.mult * k * data * DAY,
      science: made, dataLeft: data - made / lab.mult, capped: sci(t) > room, daysToCap: room < total ? timeFor(room) / DAY : Infinity,
      halfLifeDays: Math.log(2) / k / DAY, total: total, room: room, ecPerDay: (lab.power || 0) * DAY,
      daysTo: { half: timeFor(total * 0.5) / DAY, ninety: timeFor(total * 0.9) / DAY },
    };
  }

  return { part: part, scientists: scientists, decay: decay, run: run, DAY: DAY };
});
