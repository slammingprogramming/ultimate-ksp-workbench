# Resources: the ore map of a save

In stock Kerbal Space Program 1.12 the only resource that is spread over the ground is **Ore**. The game does not store where it is. It works it out, every time it is asked, from the
save's **resource seed**, so every save has its own ore map and the same save always has the same one. The **Resources** tab computes that map.

## Loading a save

Load the save's `persistent.sfs` (or type the seed). The tab reads `GameSeed` from the `ResourceScenario` (`RESOURCE_SETTINGS`) and the *Resource Abundance* setting of the
difficulty options. Other seeds in a save are shown too: `Seed`, and `ROCSeed` / `ROCMissionSeed` for the Breaking Ground rocks (how many rocks to expect is computed, see below; their exact spots are not).

## What the game does (read from its code)

For a place on a body, with the resource's config (stock: `Squad/Resources/Ore.cfg`, every body 1 to 15 %, variance 50, dispersal 3; none on the Sun and Jool):

1. One integer seed is made from the game seed, the body's index, the resource name, the body's name and the **name of the biome** at the place (their lengths and second letters
   enter the sum). So the biome matters a great deal: every biome of a body gets its own base value.
2. A random generator (the game's `KSPRandom`, the subtractive generator of `System.Random` with the start index of the Mono version) seeded with it gives the chance the resource is
   present, the base abundance (a whole number of thousandths between the config's minimum and maximum, times the abundance setting), and the seeds and offset for the noise.
3. A simplex noise over the latitude and longitude (in radians, times the config's dispersal) is added, scaled by the variance. The game's noise is small (its constant is 8 where a
   unit-range noise uses 32, so it stays within about plus or minus 0.3), so inside one biome the value changes by a fraction of a percent, and the big differences are between biomes.

The result is a fraction; a drill's output scales with it.

## What the tab shows

A heat map of the body, the ore at any point, and the ten richest places at least 15 degrees apart. The biome of each point comes from the exact biome map if you loaded the terrain
pack ([terrain](terrain.md)), else from the coarse cell grid of the Landing tab, which can name the neighbouring biome near a border (and a different biome name gives a different value).

## How far to trust it

The port follows the game's code line by line, and the random generator's core is checked against the values of the .NET generator it is built on (they agree exactly when its start
index is the .NET one). But nothing stored in a save holds an ore value to compare with, so the whole map has **not** been checked against a scan in the game. Scan one or two places
in the game and compare. Biome locks (the part of the game that hides what you have not scanned) are ignored: everything is shown as scanned.

Other resources and mods: `KSPResources.parseConfig` reads the `GLOBAL_RESOURCE`, `PLANETARY_RESOURCE` and `BIOME_RESOURCE` nodes of any config file with the same rules. The tab
uses the stock ore config.

## Surface rocks (Breaking Ground): how many to expect

A second card on the tab lists, for a body (and optionally a biome), the rock types of Breaking Ground with their frequency per square kilometre, whether they grow in that biome, and how many to expect in an area you give. This is the game's rule (`LandClassROC.AddScatterMeshController`, read from the code): the ground is built in square quads, and each quad of a biome gets frequency x area rocks of each type that lists the biome (a whole number of them when that is 1 or more). A quad with less than one rock's worth rolls for a single one, with chance 1 / (round(1 / n) - 1) (certain when round(1 / n) is 1 or 2), so rare rocks are rarer than their frequency alone says.

### Which ground quads hold rocks

With a save's rock seed (loaded with the save, or typed) the same card runs the game's own rule over every ground quad around a point. The game builds the ground of a body as a cube sphere: six faces that split into four, over and over; rocks live only on the quads of the deepest level (about a kilometre across on Kerbin, 1.2 km on the Mun). For each such quad it takes the biome at its centre, every rock type that lists that biome, and the **area the game measures for the quad** (the x extent times the z extent of the quad's mesh box, in km, along the planet's own axes), then gives it `frequency x area` rocks, rolling for one when that is below 1, with Unity's random generator seeded by the rock seed plus the string hashes of the quad's name and of the rock type (all read from the game's code). The table lists the quads that hold rocks, nearest first, with the biome, the area, the rock type and the count.

Things to know:

* The area is measured along the planet's axes, not along the ground, so quads on the faces that look along the equator are thin in that box and get fewer rocks than quads near the poles; the terrain relief inside the quad adds to it. This follows the game's code as read; load the terrain pack (see [terrain](terrain.md)) so the heights are the game's, otherwise the sphere is bare and the counts are low.
* **The spot of each rock inside its quad is not computed.** The game picks a random vertex of the quad's 15 x 15 lattice, but only after `Random.rotation`, whose number of draws lives in Unity's native code and cannot be read here. The quad is the answer: look inside it.
* Nothing was compared with a rock in the game (the saves hold no rock positions). The quad names use the terrain object's name, and the game's scene files show those objects are named after the bodies (Kerbin, Mun, Duna ...; the oceans are separate objects that carry no rocks), so that assumption is checked.
* The graphics setting for terrain detail does not change which quads hold rocks (the deepest level always exists near you), but a TERRAIN preset file that changes the lattice would.
