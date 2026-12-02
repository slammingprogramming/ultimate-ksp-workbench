# Heat and radiators

Drills, converters (the Convert-O-Trons) and RTGs make heat in their core while they run. When the core is hotter than its goal temperature, the vessel's active radiators carry heat away.
A core that runs hot works badly, and above a limit the converter shuts itself off. The **Heat** tab uses the game's own numbers and rules (read from its code, see
[RESEARCH](RESEARCH.md) section 11) to answer: where does the core settle, how well does the part work there, and how many radiators hold it at the goal.

## Using it

Pick the part (Convert-O-Tron 250, the small ISRU, the two drills, the RTG), what it is running as, whether an engineer is on board and at what level, and the radiator type and number.
The page shows the core's temperature, the output as a share of the rated output, whether the radiators hold the goal, their charge draw and mass, a table over 0 to 8 radiators, the
fewest radiators of each type that hold the goal, and the warm-up time from cold.

Examples from the stock parts: a Convert-O-Tron 250 makes 10 MW of heat at its goal of 1000 K, so one large radiator panel (10 MW) is just enough. The small ISRU cooks itself without
radiators. A Mini drill needs one small panel.

## What it does not do

* **The radiator part radiates the heat into space from its own skin.** Its radiating surface is the six faces of its drag cube; the skin loses `sigma * emissive * 0.001 * area * (T^4 - 4^4)` kW and the core passes heat to the skin by conduction (the game's rules in `FlightIntegrator`). A radiator therefore carries the smaller of the game's transfer limit and what it can radiate before it reaches its temperature limit (a small Thermal Control System radiates about 1,350 kW against a 2,500 kW transfer limit). Sunlight and a hot neighbouring part are not included, so a radiator in sun or touching a hot part carries less.
* The part's own temperature (it warms from the core and cools to space) is not followed; the shut-off check uses the core temperature.
* This tab does not follow engine, aerodynamic or sunlight heating; the Aircraft tab has those (engine heat in a long burn, entry heating, sunlight) with the three-temperature part model of docs/RESEARCH.md section 13, and a radiator here does not yet take them from the sun.
* With no engineer the stock converters and drills run at 5 % of their rated output (the crew bonus base). The game applies the same rule.
* Not compared with a run in the game yet.
