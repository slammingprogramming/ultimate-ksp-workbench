#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
/* Builds a terrain pack: the terrain-generator modules and the height maps of every body, for js/pqs.js (exact heights at any latitude and longitude).
 *
 *   python tools/unityscan/unityscan.py "<KSP folder>" facts.json --terrain=<folder>
 *   node scripts/build-terrain-pack.js <folder> [out.pack]
 *
 * The pack is made on your own computer from your own copy of the game and loaded in the app (Landing and Rover routes tabs, "Exact terrain"). It is NOT part of
 * the repository: the height maps are the game's data (up to 8 MB per body), so only the small program that reads them is shared.
 * Format (then gzip-compressed): uint32 header length (little endian), the header as UTF-8 JSON { version, game, bodies: { Name: { mods, w, h, off, len, bw, bh, boff, blen, biomes } } }, the map bytes
 * (height maps, one byte a pixel; biome maps, the index into the body's list of biome names). */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-terrain-pack.js <terrain folder from unityscan> [out.pack]'); process.exit(2); }
const out = process.argv[3] || path.join(dir, 'terrain.pack');
const noise = JSON.parse(fs.readFileSync(path.join(dir, 'noise.json'), 'utf8'));
const info = JSON.parse(fs.readFileSync(path.join(dir, 'terrain.json'), 'utf8'));
const maps = info.bodies || info;
const bodies = {}, chunks = [];
let off = 0;
const STOCK = ['Moho', 'Eve', 'Gilly', 'Kerbin', 'Mun', 'Minmus', 'Duna', 'Ike', 'Dres', 'Jool', 'Laythe', 'Vall', 'Tylo', 'Bop', 'Pol', 'Eeloo'];
for (const name of Array.from(new Set(Object.keys(noise).concat(Object.keys(maps)))).filter((n) => STOCK.includes(n)).sort()) {
  const entry = { mods: noise[name] || [] };
  const f = path.join(dir, name + '.height');
  if (maps[name] && fs.existsSync(f)) {
    const bytes = fs.readFileSync(f);
    Object.assign(entry, { w: maps[name].w, h: maps[name].h, off: off, len: bytes.length });
    if (bytes.length !== maps[name].w * maps[name].h) throw new Error(name + ': the map has ' + bytes.length + ' bytes, expected ' + maps[name].w * maps[name].h);
    chunks.push(bytes); off += bytes.length;
  }
  const bf = path.join(dir, name + '.biome');
  if (maps[name] && maps[name].bw && fs.existsSync(bf)) {
    const bytes = fs.readFileSync(bf);
    if (bytes.length !== maps[name].bw * maps[name].bh) throw new Error(name + ': the biome map has ' + bytes.length + ' bytes, expected ' + maps[name].bw * maps[name].bh);
    Object.assign(entry, { bw: maps[name].bw, bh: maps[name].bh, boff: off, blen: bytes.length, biomes: (maps[name].biomes || []).map((b) => b.name) });
    chunks.push(bytes); off += bytes.length;
  }
  bodies[name] = entry;
}
const header = Buffer.from(JSON.stringify({ version: 1, game: '1.12.5', bodies: bodies }), 'utf8');
const len = Buffer.alloc(4); len.writeUInt32LE(header.length);
const packed = zlib.gzipSync(Buffer.concat([len, header].concat(chunks)), { level: 9 });
fs.writeFileSync(out, packed);
console.log('%d bodies, %d maps, %d MB raw -> %s (%d MB)', Object.keys(bodies).length, chunks.length, Math.round(off / 1048576), out, Math.round(packed.length / 1048576 * 10) / 10);
