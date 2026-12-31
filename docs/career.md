# Career: money, research and facilities

The **Career** tab is where you plan how a career save grows: what you have, what you will spend and earn, which research to
aim for, and which buildings to upgrade. The **[Missions](missions.md)** tab feeds it with the cost and reward of each flight.

![The Career tab](img/career.png)

## Where you stand

Press **Load career from persistent.sfs…** (KSP/saves/&lt;save&gt;/persistent.sfs) to read your funds, science and reputation, the
difficulty multipliers, the researched tech nodes and parts you bought, the level of every facility, and the contracts you
hold or are offered. The file never leaves your browser. Or press **Start a new career** and pick a difficulty preset, then
type the numbers in by hand: you can also edit anything after loading a save.

| Preset | Starting funds | Funds, science, reputation gain | Funds and reputation loss |
|---|---|---|---|
| Easy | 250,000 | ×2 | ×0.5 |
| Normal | 25,000 | ×1 | ×1 |
| Moderate | 15,000 | ×0.9 | ×1.5 |
| Hard | 10,000 | ×0.6 | ×2 |

A sandbox save has every building at level 3 and every part unlocked, so the planner treats it as having nothing to plan
besides the missions themselves.

## Money, science and reputation over time

The core of the tab is a list of things that will happen on given days: launches (negative), recoveries and contract
rewards (positive), facility upgrades, research (it costs science and the funds for the new parts). The app orders them by day
and works out the balance after each one, the lowest point, and the first day you could not afford a step (a red row, and a
warning). A small chart shows the funds balance as steps.

Items arrive from the other cards: **Plan** next to a facility upgrade, **Add the plan to the money list** under the tech
plan, **Plan reward** next to a contract, and **Add to the money list** on a mission. Or type your own.

## Facility upgrades

Every facility with its level, what that level allows, what the next level allows, and the price of the next step. All of it
comes from the game itself (see [RESEARCH.md](RESEARCH.md), section 8):

| Facility | Level 1 → 2 | Level 2 → 3 | What the levels change |
|---|---|---|---|
| Launch Pad, Runway, Mission Control, Astronaut Complex | 75,000 | 282,000 | Pad: launch mass 18 t, 140 t, unlimited. Mission Control: 2, 7 or unlimited active contracts, flight planning from level 2. Astronaut Complex: 5, 12 or unlimited active kerbals |
| Tracking Station, Administration | 150,000 | 563,000 | Tracking: tracked objects none/8/unlimited, conic patches shown none/2/all, the maneuver tool at level 3. Administration: 1, 3 or 5 strategies and a commitment of up to 25%, 60% or 100% |
| Vehicle Assembly Building, Spaceplane Hangar | 225,000 | 845,000 | parts per vessel 30, 255, unlimited |
| Research & Development | 451,000 | 1,690,000 | nodes up to 100, 500, unlimited science; data-to-science ratio 40%, 80%, 100% |

The first launch pad price in the game files differs between two copies of its data (75,000 in the space-centre scene, 50,000 in
a shared prefab); the app uses the scene value, which also fits the pattern of the other buildings.

## Tech tree plan

Pick the nodes you are working towards. The plan lists every missing prerequisite in a research order (a node that needs only
one of several parents takes the cheaper route), the science each costs, a running total, the number of new parts and what
buying them costs. A node that costs more science than your Research & Development level allows is marked. Below it, the nodes you
could research right now.

Parts are priced two ways in the game: the node costs **science**, and each new part then costs its **entry cost** in
funds. The plan shows both.

## Science worth at a body

For any body, every experiment in every situation (landed, splashed, flying low or high, in space low or high): the body
multiplier, the science for the first return and the cap of that subject, and what it gives if transmitted instead of
recovered (the experiment's transmit efficiency). Each **biome** is its own subject, so repeating an experiment in a new biome pays again; the Landing tab shows the biomes of each body and which experiments are per biome ([Landing](landing.md)).

## Contracts

The contracts in the save, with advance, reward, penalty, science and reputation. Rewards can be planned onto the money
list. The Mission Control level sets how many you can hold at once.

**Which contracts to expect** (card at the bottom, load a persistent.sfs): the game picks the type of each new contract by weight. Every type starts at 30; accepting a contract adds 12 to its type, declining or letting one lapse takes 8, a contract withdrawn after you read it takes 2 and after you only saw it 1; the weight stays between 10 and 90. The card shows the weights of the save, the chance of each type on one pick and how many accepts it takes to reach the cap, so you can see how your habits steer the offers. The pick itself is replayed exactly (Unity's Random seeded with the contract's seed, then a walk over the weights; for the 11 offers of a save whose weights were all default it gives the saved type 11 times in 11). **Which contract comes next cannot be predicted from a save**: the game seeds every refresh from the clock of your computer, and a type's own draws of body, parameters and reward depend on your whole game. A type that cannot be made right now is refused and the next seed tried (up to 50 times), so the types you can actually be given are more likely than the table says.

**Weights that have drifted.** The weights in a save are the ones after every accept, decline and expiry, and the game keeps no log of them, so a contract made earlier cannot be replayed exactly with today's weights (it can when nothing moved since: 11 of 11 in a save with the default weights). What a save does allow: contracts made in one refresh share their weights and have seeds a few apart, and the draw is `value mod total weight`, so a batch pins down the *total* of the weights at that moment (a short list of totals, shown in the card) and tells whether today's weights still explain it. In the author's other saves the batches were not explained by today's weights, and one batch needed a total of 390 or 454 where today's is 665, so the weights then were lower than now and cannot be recovered from the file.

**Why the details are not ported.** After the type is picked, the contract class draws its body, parameters and rewards from a generator seeded with the contract's seed folded with the contract's GUID, and the GUID is made by `Guid.NewGuid()` when the contract is generated. A future contract therefore cannot be reproduced even in principle, and an existing one already has everything in the save, so porting the dozens of per-class generators would add nothing.

## Milestones ("World First")

The first time you reach a milestone the game pays a reward: reaching orbit, flying by, landing, escaping, planting a flag, walking
on the surface, a spacewalk, returning from orbit or from the surface, rendezvous, docking, transferring crew, building a base or a
station, and the one-offs (first launch, reaching space, recovering a crew, tower buzz). Each is paid once per body.

The list gives the funds, science and reputation of each, with your difficulty gain and your active strategies in it, and marks the
ones your save already has (when you load `persistent.sfs`). **Plan reward** puts one on the money list. The formula is the
game's (see [RESEARCH.md](RESEARCH.md), section 8):

reward = base × 0.2 × score of the milestone (at the home planet or elsewhere) × 1.5 for the outliers × the tier factor (1, 1.25 or 1.5) × your gain,
and for funds on a body also × (1 + (the body's recovery value − 1) × 0.3), rounded.

The base is 80,000 funds, 8 science and 16 reputation. A landing is worth 0.1 at Kerbin and 1.5 anywhere else, which is why the far
worlds pay much more. The altitude, speed, distance and depth **records** pay by interval and are not in the list.

## Strategies

The Administration Building lets you run strategies that convert one kind of income into another. The card lists all eleven with the
department, what each does, the commitment you can set (up to 25%, 60% or 100% by the building's level), the starting price at that
commitment, and whether your reputation allows it. Turn one on and set the commitment: the milestone list and the sentence under the
table show what your strategies do to income (for example Leadership Initiative at full commitment multiplies milestone funds and
reputation by 2.5 and cuts contract income to a quarter; Fundraising turns a share of reputation gains into funds).

The conversion rates, prices and limits are the game's. The way several effects stack, and the effect on contract rewards in play,
were read from the game's code and not compared with a played save. Strategies are applied to milestone rewards and to the examples
under the table; they are not yet applied to the contract rewards or the recoveries on the money list.

## What it does not do
* Contract rewards you estimate on the Missions tab are base values times the difficulty gain: the real offers vary with
  the body and your progress, so type in the figure from the contract card when you have it.
* **Hiring Kerbals** shows the price of the next hires from the number on the roster (the game's formula, read from its code); salaries, funds from selling science, and part failures are not modelled.
* **Records** (altitude, speed, distance, depth) pay in five steps; the milestone card lists the thresholds and rewards and marks the steps your loaded save has passed. Active strategies apply to launches, recoveries and contract money as the game applies them.

## Research lab

The Career tab's **Research lab** card runs the Mobile Processing Lab: data stored in the lab (up to 750 Mits) is processed at `dataProcessingMultiplier (0.5) × scientists × data ÷ 10^7` per second and paid at ×5, where each scientist counts `1 + 0.25 × level`, so the data decays exponentially (a level 3 scientist: about 7 science per day from a full lab, the data's half-life about a year). The lab stops at 500 science held until you transmit or recover it, needs a scientist on board and 5 charge per second. Read from the game's `ModuleScienceConverter` code. The lab's extra bonus on transmitted science (`SurfaceBonus`, `ContextBonus`, `homeworldMultiplier`) is not modelled.

### What a result is worth to the research lab

The lab does not store a result's transmission value. The game works out the lab's own number for each result (`ExperimentResultDialogPage.UpdatePageLabValue`): the result's recovery value in science points, times `1 + SurfaceBonus` (0.1) if the vessel with the lab is landed, times `1 + ContextBonus` (0.25) if the result was made at the body the lab is at, times `homeworldMultiplier` (0.1) if the lab is landed or splashed at the home world (a lab on the ground at Kerbin gets a tenth), then rounded. That number is the data the lab stores against its 750 limit and, times the converter's multiplier (5), the science it pays out. The Research lab card on the Career tab computes it. **Transmitting gets no lab bonus.** The bonus a transmission shows in the result dialog comes from signal strength (the Network tab's science card), capped so it never pays more than the result's value.

## Kerbal experience and training

The card *Kerbal experience and training* applies the game's rules (read from `KerbalRoster`). Over every flight a kerbal has ever flown, for each body **only the single best entry counts** (the event's points times the body's recovery value; home figures: orbit 2, flyby 1.5, flight 1, suborbit 1; away figures: flag 2.5, landing 2.3, orbit 1.5, flyby 1, escape 1), and the bodies add up. A second orbit of a body already counted adds nothing. A flight that ends in death wipes what was collected. Levels come at 2, 8, 16, 32 and 64 points.

*Training* in the stock game is an entry in the same log: level n is "Training n" at the home world, worth that level's threshold (2, 8, 16, 32, 64), so it replaces a smaller home entry rather than adding to it. The Astronaut Complex limits the active crew (5, 12, unlimited at levels 1, 2, 3) and lists a "Max Level" (1, 3, 5). I could not find where the game enforces that level limit, so the card shows it but does not cap results by it.

Import a save on this tab and the card can start from any kerbal's real log, show what is counted, what a planned flight adds, and which single trips add the most.

## Asteroids, comets and the science already collected

An imported save lists its asteroids and comets. The game builds an asteroid's mesh, and so its mass, the first time you load it near them; the mass is then saved with the part. Before that the file holds the prefab's 150 t placeholder, which the app shows as "not loaded yet". The size class letter comes from the object's discovery record or the saved prefab. Science subjects in the save are summed per world: earned, cap, and what is still open in the subjects you have met.

## What a saved contract asks for

The *Contracts in the save* table shows type, body and rewards; hover a contract name to see the rest of what it asks for (subject, rock type, orbit numbers and the like, as the save writes them) and each parameter with its state, nested ones indented. New offers cannot be predicted (the game seeds each refresh from the clock), but anything already in the save is shown in full.

### Astronaut Complex limits, as far as the game code shows

The crew limit (5 / 12 / unlimited by level) is checked when you hire and when the game auto-fills a vessel's crew (`KerbalRoster.DefaultCrewForVessel`); the count is crew members who are available, assigned or missing (not the dead, not applicants). The "Max Level" figure appears in the facility info, but searching 17 game classes found no code that enforces it (the highest level is fixed by the five experience thresholds), so the app shows it and says so.
