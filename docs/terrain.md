# Exact terrain

The game builds the ground of every world from a height map plus layers of noise. The numbers that drive the noise are fixed in the game files, so the ground is the same in
every save of the same game version. This page explains how the workbench computes it, how to load it, and how far it can be trusted.

## Why the terrain is the same every time

The noise layers are seeded from fixed numbers (Kerbin's simplex layer uses `453453435`, and so on). A seeded layer fills its table by asking Unity's random generator for numbers
right after `Random.InitState(seed)`. The same seed always gives the same numbers, so the table, and the ground, are the same on every run and in every save. Nothing about the
ground is stored in a save. (What *is* stored per save is the resource seed and the rock seed, see [resources](resources.md).)

## What is computed

`js/pqs.js` is a port of the game's terrain generator:

* the modules that add to the height in order (the height map, simplex noise, ridged noise, the altitude-banded noise layers, the Voronoi craters);
* Unity's random generator, the game's simplex noise class and the libnoise functions it uses;
* the way the game samples its height maps.

The result is the height of the ground above the body's sea-level radius at any latitude and longitude, to the metre.

How it was checked: the game's saves hold objects lying on the ground (flags, a Kerbal on EVA, landed craft and debris). Their altitude is the ground height plus a small offset.
Eight places on Kerbin and the Mun agree with the generator to between 0.5 and 2.4 metres (a landed craft sits a little above the ground, and the game's mesh is a little coarser
than the function). The checks cover the random generator, the simplex noise, the ridged noise and the Voronoi craters. `test/pqs.test.js` repeats them when you give it your pack
(`KSP_TERRAIN_PACK=<file> npm test`).

What is **not** in the port, and where it shows:

* the flat areas and decals of the space centre and the other launch sites and anomaly sites (a place 5 km from the space centre was 50 to 60 m off);
* the "land classes" of Kerbin (`PQSLandControl`), which shape the polar ice and the sea floor. Two flags planted at the poles stand at 30.4 m in the game, and the generator gives
  about -1,100 m there. Away from the poles and the space centre the land agrees;
* the worlds other than Kerbin and the Mun are **not checked** against any height from the game (none of the saves has an object on them). The modules they add (`FlattenOcean`,
  `VertexHeightOffset`, `VertexHeightNoise`) are applied as read from the game's code, but treat those heights as unverified until the game's Data Export mod gives a reference;
* Minmus (its modules are of a kind not read yet), and the game's mesh resolution.

## Loading it

The generator is in the app, but the height maps are the game's data (2 to 8 MB per world), so they are not in the repository. You make a pack from your own copy of the game once:

```powershell
python tools/unityscan/unityscan.py "C:\Program Files (x86)\Steam\steamapps\common\Kerbal Space Program" facts.json --terrain=terrain
node scripts/build-terrain-pack.js terrain
```

Load `terrain/terrain.pack` (about 13 MB) in the **Exact terrain** card of the Rover routes or Resources tab. It stays in your browser (IndexedDB) and is never sent anywhere.

## What it adds

* **Rover routes:** "Ground at a point (exact)" gives the height and the slope over 10 m and 100 m at any latitude and longitude. "The route on the exact ground" walks the planned
  route in steps (every 10 m, or coarser on a very long route), counts the steps steeper than your limit, gives the climb and descent over the real hills and craters, and lists the
  steepest spots so the waypoints can be nudged. The route itself is still planned over the 128 x 64 cell grid.
* **Landing:** the details of a picked region gain "Exact ground in this region": a 14 x 14 sample of the region, the slope over 10 m (half and 90 % of the ground) and the share within your landing and staying tilts. The pack card is on the Landing tab too.
* **Resources:** the exact biome map, which the ore seed needs (see [resources](resources.md)).

Moving the whole route planner onto the exact ground (a path search at metre scale) is the next step. It needs a coarse-to-fine search, because a whole world is far too large to
search at 10 m.
