# Ultimate KSP Workbench documentation

A web app for Kerbal Space Program that covers the whole game: CommNet signal and relay planning, orbit tracking, missions and
careers, landing sites, aircraft and rocket flight simulation, rover routes, energy, heat and resources, docking and rendezvous,
and a VAB/SPH builder that exports `.craft` files.
**Use it online:** <https://slammingprogramming.github.io/ultimate-ksp-workbench/>

## Using the app

| Guide | Read it to |
|---|---|
| [Getting started](getting-started.md) | go from opening the app to a relay plan, with one worked example |
| [Calculators](calculators.md) | use the Link & relay chain, Antenna finder and Reach map |
| [Scenarios](scenario.md) | put vessels, bases and relays on a timeline; import a save; patched conics; export and share links |
| [Tracker](tracker.md) | watch orbits and links move and list every future blackout with its cause |
| [Relay planner](planner.md) | have the fixes designed, checked and stress-tested for you, within a budget if you like |
| [Network planner](network.md) | see who can reach whom over time, find single points of failure, compare ground-station sets (Making History included) |
| [Network plan](netplan.md) | list your stations, labs, bases, mines, rovers and aircraft; get a staged relay network that fits what your career has unlocked, with placement advice and what it costs |
| [Energy planning](energy.md) | find the sunlight a vessel or base gets over the year (distance, eclipses, night) and the solar panels, RTGs, fuel cells and batteries that carry its loads |
| [Aircraft](flight.md) | work out how a plane, spaceplane or helicopter flies from its `.craft` file: trim, speeds, ceiling, take-off, range, hover, on any world with air |
| [Best settings](optimization.md) | have the wheel sliders, take-off rotation, servo speeds, docking magnets and the staging split worked out for you |
| [Rover routes](rover.md) | plan travel over land on a body: where a rover can go for a slope limit, the fastest, safest and shortest routes, time and climb |
| [Reentry and plasma blackout](reentry.md) | find when and where a landing loses signal, and how fast you can come in without losing it |
| [Launch windows and manoeuvres](launch-windows.md) | find when to leave for another planet or moon and put the burn on a vessel |
| [Builder](builder.md) | build a rocket or plane from the stock parts, see its mass, delta-v, stability and drag problems live, fix them, export a `.craft` |
| [Maneuvers](maneuvers.md) | gravity assists, aerobraking and orbit lifetime, when to start a burn, the delta-v table of the system |
| [Career](career.md) | plan money, science and reputation over time, facility upgrades and the tech tree from your save |
| [Missions](missions.md) | import rockets, build a route, and check delta-v, facilities, research and cost |
| [Landing](landing.md) | find landing sites by tilt, latitude, height and biome; science and Breaking Ground planning for a site |
| [Game settings and mods](settings-and-mods.md) | set difficulty and the Tracking Station, enable antenna packs, import mod antennas and planet packs |
| [Translations](translations.md) | use the interface in Spanish, German, French, Portuguese or Japanese; what is translated; how to correct or add a language |
| [Mission files](mission-files.md) | read a Making History mission: objectives, vessel build rules, score; check your rockets against the rules |
| [Rendezvous and docking](rendezvous.md) | phase angle, plane change, phasing orbit, cheapest intercept, final approach |
| [Heat and radiators](heat.md) | core temperature of drills, converters and RTGs; how many radiators hold the goal |
| [Exact terrain](terrain.md) | compute the game's ground exactly (height and slope at any point, a route on the real hills), and how to load it |
| [Resources](resources.md) | the ore map of a save, computed from its resource seed |
| [Coverage](coverage.md) | see which parts of the game the workbench models and what is next |
| [Calibration](calibration.md) | what the flight model has been checked against, and what outside data exists |
| [FAQ and troubleshooting](faq.md) | fix "the calculator says it works but the game disagrees" and similar |

## How it works

| Document | Contents |
|---|---|
| [How the model works](model.md) | the formulas, the game rules the model follows, what is and is not modelled |
| [RESEARCH.md](RESEARCH.md) | where every rule and number came from: sources, verification, the verified antenna table |

## Developing

| Document | Contents |
|---|---|
| [Development](development.md) | commands, layout, conventions, data checks, regenerating the screenshots, releasing |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | before you open a pull request |
| [CHANGELOG.md](../CHANGELOG.md) | what changed in each version |
| [SECURITY.md](../SECURITY.md) | how to report a vulnerability |
