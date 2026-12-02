# Resources: the ore map of a save

In stock Kerbal Space Program 1.12 the only resource that is spread over the ground is **Ore**. The game does not store where it is. It works it out, every time it is asked, from the
save's **resource seed**, so every save has its own ore map and the same save always has the same one. The **Resources** tab computes that map.

## Loading a save

Load the save's `persistent.sfs` (or type the seed). The tab reads `GameSeed` from the `ResourceScenario` (`RESOURCE_SETTINGS`) and the *Resource Abundance* setting of the
difficulty options. Other seeds in a save are shown too: `Seed`, and `ROCSeed` / `ROCMissionSeed` for the Breaking Ground rocks (rock placement is not computed yet).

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
