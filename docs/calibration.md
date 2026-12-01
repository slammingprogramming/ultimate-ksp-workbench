# Calibration: what the flight model has been checked against

The flight, ascent, rotor and rover models reproduce the game's own formulas (read from its code and its part files), but the game has been run
against them **never**: there are no flight logs in the game files. This page lists every outside number that was found, how far it can be trusted,
and what the model gives for the same case. It is a record for the next person who has real flight logs, not a claim of accuracy.

## What was searched

The KSP wiki and the forum blocked automated reading (access denied / HTTP 403), so most wiki and forum figures below come from search excerpts, not
whole pages. Steam discussion pages, GitHub and a few guides could be read. No public dataset of measured stock flights exists that could be found.
Reliability: **M** measured by a player in flight, **W** wiki or documentation, **S** forum claim or estimate, **C** worked out from a sourced number.

## Checks that agree

| Case | Outside figure | Model | Reliability of the outside figure |
|---|---|---|---|
| Mk1 pod with one Mk16 parachute, touchdown speed | about 6 to 6.7 m/s (forum posts) | 6.2 m/s at sea level, 6.6 m/s at 1 km (pod 0.8 t, one chute) | S |
| Kerbin circular speed at 80 km | 2,279 m/s (wiki table excerpt) | the same from gravity and radius | W, C |
| Kerbin air pressure at height | 84.0 kPa at 1.24 km, 39.7 kPa at 5.79 km, 2.05 kPa at 21.1 km | the model reads the same table from the game files | M (the game's own table) |
| A well-flown stock ascent to 80 km | about 3,400 m/s (a common figure), to build for 3,800 to 4,000 | the Slim Shuttle reaches orbit in the model with 4,174 m/s on its delta-v sheet, so about 1.9 km/s are lost to gravity, drag and steering on top of the 2,279 m/s of the orbit (it was lost at 1.5 km/s less when it was flown badly) | S |
| Pitch over | about 45 degrees by 10 km, near horizontal by 30 to 40 km | the altitude schedule: 45 degrees at about 10 km, flat by about 40 km | S |
| Juno plane, ceiling | about 12 to 13 km (2015 estimate) | Aeris 3A (one Juno, 5.5 t): ceiling 12.0 km, 340 m/s at sea level | S |

## Checks that do not contradict, but do not settle anything

| Case | Outside figure | Model |
|---|---|---|
| Aeris 4A (two Panthers and an aerospike) | rotate about 70 m/s (wiki talk excerpt); rocket on above 18 km at about 1,380 m/s | lift-off at 55 m/s; the model's air-breathing top speed is 1,325 m/s at 11 km, where the Panther claims run 590 to 800 m/s on other craft (estimates, not this craft) |
| Whiplash planes | a single engine steady at 21 to 22 km, 1,200 to 1,300 m/s cruise at 24 km | not run on a matching craft |
| RAPIER | switch to closed cycle at about 20 to 30 km, 1,350 to 1,520 m/s; some players report it does not switch by itself | the simulated switch happens when the craft stops gaining energy for 20 s (or by a Mach number you set) |
| Propeller plane records | none above 230 to 235 m/s on the forum record thread; a stock-craft page claims 295 m/s | not compared |
| Single-rotor helicopter | 44.9 m/s (self-reported) | not compared |

## Where the model is probably off

* The Panther and the Whiplash: the model's top speeds for fast jets look high next to player reports; the engines' speed curves come straight from the part files,
  so the suspect is the drag of the whole craft at Mach 2 to 4 (the game multiplies each part's drag by two curves in `Physics.cfg`, and the model follows them, but the
  form of the interpolation between their keys is unchecked).
* Propeller thrust at speed, and rotor torque against the motor's limit, have never been compared with the game.
* Rover wheel limits: a wheel's top speed is in the part files (the Rovemax S2 is quoted at 12 m/s on the level); the slope a rover can climb has no measured value to compare with.

## What would settle it

A few logged flights from your own game, with the game version, the craft file, the altitude and the speed at each point. Useful, in this order: the top speed of one jet
plane at two altitudes, the lift-off speed and run of one plane, the hover pitch and rotor rpm of one helicopter, a rocket's altitude and speed every ten seconds
during an ascent, and a rover's speed on a measured slope. The mods `KSP Data Export` (CSV, KSP 1.12.x) and an ascent-logging gist were found for that; the
workbench can read a craft file and print the same quantities for comparison.

## Sources

Steam community discussions on Panther, Whiplash, RAPIER, propeller and landing speeds (2015 to 2021); KerbalX craft pages (KT-11A Finch, KT-14A Starling, Sternscreech);
the Fly Away Simulation and Physics Forums ascent answers; the MechJeb and kOS ascent pages on GitHub; the BodyDragFix and Ferram Aerospace Research readme files for how stock
drag cubes work; the game's own configuration files in the installation. Wiki pages (Slim Shuttle, Mk16 Parachute, Drag, Aeris 4A talk) were read through search excerpts only.
