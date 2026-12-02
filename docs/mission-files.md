# Mission files (Making History)

The **Mission files** tab reads a Making History mission and puts it in a form you can plan from. The file is `persistent.mission` in the mission's folder
(`KSP/saves/<save>/Missions/<name>/`, or `GameData/SquadExpansion/MakingHistory/Missions/<name>/` for the stock ones). Load it with "Load mission files…". Nothing is uploaded and nothing is stored: the files are large, so they are read again on your next visit.

## What it shows

* **The mission:** title, author, difficulty, briefing, number of steps and objectives, the kerbals in the roster, and the score on offer.
* **Each vessel the mission spawns:** its build rules (part count, mass, cost, stages, crew, resources), the parts it is limited to and the parts it requires. Pick one of the rockets you imported on the **Missions** tab and every rule is checked with your rocket's number beside it.
* **The steps in order**, following the connectors from the start node: what each test asks for in words (altitude above a height, an orbit's apoapsis and periapsis range, landed or splashed on a body, a resource amount, crew count, a science experiment, docking, reaching or leaving a sphere of influence, a distance, a speed, a fly-through) and what each action does (spawn a vessel, add score, explode a part...).

## Limits

* **Walk through** (a card under the steps): the game's own rule for moving through a mission is run, with you ticking the tests you have met (the tests themselves need a flight). One node is active; the nodes connected to it are tried in order; a node passes when any of its test groups passes and a group when all its tests pass; an empty group passes at once, a node with no group at all never passes; the first node that passes becomes active (its score and messages are logged); nodes docked on the active node without tests are activated with it and those with tests take over when they pass; an end node ends the mission, as a success when its end option is Success. Not run: the tests, events, timers (Time Since Node counts as a test you tick) and what the actions do in the world (a spawned vessel is only listed). The walk-through is my reading of the game's `UpdateMission` code; it has not been compared with a play-through.
* **Building a mission** (card "Build a mission" at the bottom of the tab): a straight chain of steps from Start to a success end (dialog messages, reach an altitude or an orbit about a body, enter a sphere of influence, land, splash down, plant a flag, wait, award score), written as a `persistent.mission`. The file has no checksum (the stock ones contain none): the ids are GUIDs and the `FLOW` table of paths is computed from the links, in the shape the stock missions use, which was read off all 16 of them. The builder walks its own output with the reader above (every test ticked) and says whether it reaches a success end. **It has not been loaded in the game** (I could not run it): open the result in the Mission Builder before you share it. Not written: branching graphs, vessels that spawn with the mission, part restrictions, science and docking tests; use the game's Mission Builder for those and load the result here. `vesselID = 0` means any vessel (the builder's default).
* Logic blocks (and / or / then), restarts and score modifiers are shown but not evaluated.
* A mission with branches lists every branch, so the score on offer is the sum over all of them, not what one run earns.
* "Stages" for your rocket counts the stage rows the delta-v calculation finds, which may differ from the game's staging count.
* Mission rewards are score only in these files; there is no funds or science reward to add to the Career ledger.
* The stock ESA missions in `GameData/Squad/Missions` read too. The test files for this reader are the game's own, used on your machine; only a tiny made-up mission ships with the repository.

The code is `js/missionfile.js`; the format notes are in [RESEARCH](RESEARCH.md) section 12.
