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

How it was checked: the saves hold objects lying on the ground (flags, Kerbals on EVA, landed craft, rovers, debris) with their latitude, longitude, altitude, `hgt` (their height above the game's collision mesh) and `nrm` (the ground's normal). Three things come out of them:

* **The surface itself is exact.** Vessels that were never loaded since they landed, and fresh debris, are placed by the game at the surface height. Ten of those (seven on Duna, three on Kerbin near the space centre) match the generator to 0.003 m or better: 815.620 against 815.623, 5117.651 against 5117.649, 123.597 against 123.598.
* **The collision mesh is a lattice about half a metre off the surface.** For 24 flags, Kerbals, rovers and landers on Kerbin, the Mun, Duna, Eve, Dres and Gilly, altitude minus `hgt` (the height of the mesh under the object) agrees with the generator to between 0.02 and 0.9 m, most within 0.45 m. Five heavy craft on Duna (a base of 118 parts, two rovers, a probe) are 1 to 2 m off: they rest on rocks or on their landing gear in ways the saved numbers do not tell. The mesh is a triangle lattice that follows the true ground; its resolution depends on the game's graphics settings and on how close the camera is, so it is not modelled. The generator is the truth the mesh approximates.
* **Slopes.** The ground normal the game saves for 28 landed objects points within 1 degree of the generator's slope over 10 m for 18 of them and within 2.6 degrees for all but two cases (Gilly, where the mesh is coarse against the small world, and a Mun ship).

`test/pqs.test.js` repeats the first two checks when you give it your pack (`KSP_TERRAIN_PACK=<file> npm test`), plus the Kerbin poles (30.4 m), Minmus' flats at sea level and its 5.7 km peak.

Everything the game builds the height from is ported: the height maps, simplex, Perlin, ridged and billow noise, the altitude-banded noise layers, the Voronoi craters, Kerbin's land classes (the polar caps, the sea floor), the flat areas and decals of the space centre and the launch sites, the offset, ocean and noise modules of the small worlds, Minmus' planet module and Laythe's map noise. What is not: the collision mesh, and rocks and boulders (Breaking Ground rocks are separate objects).

## Loading it

The generator is in the app, but the height maps are the game's data (2 to 8 MB per world), so they are not in the repository. You make a pack from your own copy of the game once:

```powershell
python tools/unityscan/unityscan.py "C:\Program Files (x86)\Steam\steamapps\common\Kerbal Space Program" facts.json --terrain=terrain
node scripts/build-terrain-pack.js terrain
```

Load `terrain/terrain.pack` (about 14 MB) in the **Exact terrain** card of the Rover routes, Landing or Resources tab. It stays in your browser (IndexedDB) and is never sent anywhere.

## What it adds

* **Rover routes:** "Ground at a point (exact)" gives the height, the slope over 10 m and 100 m, and what a vessel of a given radius sees under it (see below). "The route on the exact ground" walks the planned route and counts the steps steeper than your limit; "Plan the route on the exact ground" searches again where the cells cannot see (see [rover routes](rover.md)).
* **Landing:** "Find on the exact ground" runs the search on the exact ground (some seconds): every region of the body is sampled, first on 3 x 3 points and the promising ones on 8 x 8, and the shares within your landing and staying tilts are counted there, for the slope over the width of your vessel. It needs no height map, so it also works on Minmus, Ike, Gilly, Bop and Pol. The details of a region gain "Exact ground in this region" and the footprint below.
* **Resources:** the exact biome map, which the ore seed needs (see [resources](resources.md)).

### A vessel has a size

The slope over 10 m is not what a lander feels: its legs reach a few metres from the middle and its tilt is that of the plane through them, and an uneven spot costs leg length. `Pqs.footprint(fn, R, lat, lon, { radius, heading })` samples a ring of points at the vessel's radius, fits a plane through them and returns the tilt of the plane, the compass bearing the ground falls towards, the highest-to-lowest difference, how much of it is not a plane (the length a leg or wheel has to make up), and with a heading the pitch and roll. The Landing and Rover tabs show it for the radius you give.

### Without the pack

`js/rough-data.js` ships the slope of the exact ground over 10 m for every cell of the 128 x 64 grid of every world (three percentiles per cell, made from the pack with `scripts/build-slope-data.js`). Landing's plain search and the Rover tab's cell routes use it, so they see craters, ridges and the flat areas (Minmus' Great Flats, Kerbin's polar caps) without any pack, and Minmus, Ike, Gilly, Bop and Pol have slopes at all.
