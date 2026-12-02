# Mission files (Making History)

The **Mission files** tab reads a Making History mission and puts it in a form you can plan from. The file is `persistent.mission` in the mission's folder
(`KSP/saves/<save>/Missions/<name>/`, or `GameData/SquadExpansion/MakingHistory/Missions/<name>/` for the stock ones). Load it with "Load mission files…". Nothing is uploaded and nothing is stored: the files are large, so they are read again on your next visit.

## What it shows

* **The mission:** title, author, difficulty, briefing, number of steps and objectives, the kerbals in the roster, and the score on offer.
* **Each vessel the mission spawns:** its build rules (part count, mass, cost, stages, crew, resources), the parts it is limited to and the parts it requires. Pick one of the rockets you imported on the **Missions** tab and every rule is checked with your rocket's number beside it.
* **The steps in order**, following the connectors from the start node: what each test asks for in words (altitude above a height, an orbit's apoapsis and periapsis range, landed or splashed on a body, a resource amount, crew count, a science experiment, docking, reaching or leaving a sphere of influence, a distance, a speed, a fly-through) and what each action does (spawn a vessel, add score, explode a part...).

## Limits

* It is a reader and a checker. The game's mission logic is not run: logic blocks (and / or / then), restarts, events, time since another step, and score modifiers are shown but not evaluated.
* A mission with branches lists every branch, so the score on offer is the sum over all of them, not what one run earns.
* "Stages" for your rocket counts the stage rows the delta-v calculation finds, which may differ from the game's staging count.
* Mission rewards are score only in these files; there is no funds or science reward to add to the Career ledger.
* The stock ESA missions in `GameData/Squad/Missions` read too. The test files for this reader are the game's own, used on your machine; only a tiny made-up mission ships with the repository.

The code is `js/missionfile.js`; the format notes are in [RESEARCH](RESEARCH.md) section 12.
