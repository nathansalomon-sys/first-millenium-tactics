# The AI opponent

Milestone M9 (GDD → Opponent). Issues #50 (scoring AI and AI-vs-AI runner) and #51 (single-player match).

## What it is

A **scoring AI**: each turn, each unit lists the orders it could give, rates each one, and keeps the best, under a simple army-level plan. It does not search ahead. Chess-style search doesn't carry over, because both sides move at once and every unit moves each turn (GDD → Opponent).

The AI plays by the same rules as a person:

- **It sees only what its side sees.** It plans from the player's fogged view (`viewFor`): hidden enemies are left out, and visible ones show only what the GDD lets a player know (type, size, facing, routing, an endurance band). It also gets its own side's last-known markers, never the other side's. A test checks that moving a hidden enemy doesn't change its orders.
- **Its orders are checked like anyone's.** Every order passes `validateOrders` against that view.
- **It is deterministic.** The same view always gives the same orders. It uses no randomness and no clock, and the engine's purity test covers `src/ai`.

Code: `src/ai/plan.ts` (`aiOrders(state, player)`), `src/ai/batch.ts` (AI-vs-AI). Weights: `src/data/ai.json`.

## The army plan

Made fresh every turn:

1. **Where the enemy is:** the centre of the steady enemies in sight; if none are in sight, of where they were last seen; if none were ever seen, of the enemy's deployment zone. Once the enemy has lost a unit and nothing is in sight or remembered, the army is **searching** (see below). The centre usually falls between hexes, so every hex about as near as the nearest one counts as the centre (rounding to one hex pulled the army to one side).
2. **Objectives:** infantry and archers head for that centre. Cavalry heads for the hexes beside and behind the enemies it can see (their flank and rear arcs), so it works around the wings. With no steady enemy in sight, cavalry sweeps instead: toward routers it can see and every last-known marker, else along the enemy's home edge, where routers flee and rally.
3. **Posture** (issue #53): the army compares its strength with the enemy's and picks one of four postures for every unit. Strength is each steady unit's points cost, scaled by the HP and endurance it has left. The enemy's is what the army knows: steady enemies in sight, as fog shows them, plus enemies last seen steady elsewhere, counted fresh.
   - **Attack:** the enemy is in sight and the army is at least as strong (`attackRatio`, 1.0). The whole army commits: it drops the line, every unit heads for the nearest enemy it sees, and it fears threats less (`postureThreat.attack`, 0.3).
   - **Fall back:** the army has half the enemy's strength or less (`fallBackRatio`, 0.5). Every unit heads for its own home edge, together, instead of fighting on one at a time.
   - **Hold:** the army is weaker (below `holdRatio`, 0.8) and no unit is in contact yet, and a time-out now would go its way (issue #66). It stands and lets the enemy come to it; high ground, support and the line still count, but walking toward the enemy does not. If it would lose when the match timer runs out, waiting only loses, so it attacks instead (advances, if no enemy is in sight). The time-out is judged as the game does (HP %, then endurance %), from what the army knows: its own units exactly; the enemy's in sight as fog shows them (at full HP, since HP is hidden), last seen elsewhere counted fresh, and known losses. `holdTimeMargin` (0) is how far behind on HP % it still holds.
   - **Advance:** anything else, for example before the enemy is first seen. The army moves up as a line.
   - **Searching:** once the enemy has lost a unit, with no enemy in sight or remembered, every unit heads for the nearest hex of the enemy's side (deployment zone and home edge) that it cannot see now, with no line. This finds the last units hiding near their own edge.
4. **The infantry line** (advance and hold only): how far the middle infantry unit can advance this turn. Infantry is penalised for ending ahead of that line, and archers for ending less than one hex behind it, so the army moves as a line rather than a stream. Cavalry is free of it.
5. **Order of planning:** engaged units first, then nearest the enemy first. Each planned unit reserves the hex it will end in, so two units don't aim for the same hex, and a unit that will stay put isn't walked through.

Distances are walking costs (terrain, woods, uphill, the river), not straight lines.

## The candidates

For each steady unit:

- **Hold**, with each facing it can afford.
- **Move** to every reachable hex, with each final facing it can still afford.
- **Volley** (archers with ammo): from where they stand or after one step, at each enemy in range and sight, if the shot is worth at least `volleyMinValue`.
- **Disengage** (engaged units) into each legal hex.
- **Pursue** each visible routing enemy it can reach.

Routing units take no orders, as in the rules.

## The score

Scores are in "points of endurance damage", so the terms add up. Each candidate is rated by where the unit ends the turn and which way it faces:

| Term             | What it counts                                                                                                                                                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fight            | When it ends next to steady enemies: the shock (if it charged) and melee it deals, using the engine's own damage formulas and the GDD's endurance/HP split, minus the melee it takes from each enemy that has it in front. Endurance damage counts more the closer the target is to breaking, plus a bonus if it would break. |
| Threat           | The two worst attacks enemies could make on it next turn, from the side they would come from (a flank or rear is worse). Enemies locked in melee can only step back, so they only threaten next door. Enemy archers in range count; through fog their ammo is unknown, so they are assumed to have some.                      |
| Opportunity      | When not in contact: the best attack it could make next turn from there (archers: the best volley).                                                                                                                                                                                                                           |
| Progress         | Walking cost closer to its objective, minus the line penalty above.                                                                                                                                                                                                                                                           |
| Support          | Friends next to it (up to two) cover its flanks; a unit with no friend within 2 hexes is penalised.                                                                                                                                                                                                                           |
| Terrain          | High ground is better; woods are good cover for foot and bad for cavalry.                                                                                                                                                                                                                                                     |
| Volley           | Damage the volley would do, HP counted above endurance (arrows thin the ranks), less a small cost when ammo runs low.                                                                                                                                                                                                         |
| Pursuit          | HP it would take off a router it can catch.                                                                                                                                                                                                                                                                                   |
| Disengage        | Costs the 10 endurance the rule takes, weighted by how worn the unit is.                                                                                                                                                                                                                                                      |
| Archers in melee | A flat 60-point penalty: archers are poor fighters and take extra melee damage.                                                                                                                                                                                                                                               |

**Ties.** On open ground many candidates score exactly the same. Taking the first one listed favoured some directions: an army moving north lists its moves in a different order from one moving south, so the side starting at the bottom won about 85% of mirror matches (designer review of PR 52). Ties now go to a hash of the match seed, the unit and the order: still deterministic, with no preferred direction.

Routing enemies flee before anyone moves, so the AI never counts a melee with a router it is standing next to; chasing one is the Pursue order's job.

How it plays, in short: it attacks when the trade is good, avoids showing a flank or rear to enemies that can reach it, sends cavalry around the wings to hit engaged enemies from the side, keeps archers behind the line shooting engaged enemies, backs a worn unit out of a losing fight, and runs down routers.

## AI-vs-AI runs

```bash
npm run ai:batch                               # 20 matches per map
AI_GAMES=100 AI_SEED=1 npm run ai:batch        # more matches, other seeds
AI_FOG=off AI_MAX_TURNS=60 AI_VERBOSE=1 npm run ai:batch
AI_FAIRNESS=1 npm run ai:batch                 # adds the fairness board
```

Each match uses the map's default armies, with each side's general drawn from the seed, and fog on. There are no clocks, so a match still going after 40 turns (`AI_MAX_TURNS`) is decided as if the 25:00 match timer had run out (HP%, then endurance %). The report gives wins by side and by general, how matches ended, turns to the end, the turn of the first rout and HP left. It is a balance tool: the numbers say as much about the AI as about the rules, so read them as a hint, not a verdict.

**Fairness board.** `AI_FAIRNESS=1` also plays an open board the size of River Crossing with no terrain, where Red's army is Blue's turned 180°. Neither side has an edge, so each should win about half; a lopsided result means the AI is biased.

Latest run (40 matches each, seeds 1–40, 2026-12-21, River Crossing v2, with the army posture of issue #53):

| Board          | Blue | Red | Median turns (before #53) | Ended by the match timer | Winner's HP left |
| -------------- | ---- | --- | ------------------------- | ------------------------ | ---------------- |
| Fairness board | 45%  | 55% | 20 (24)                   | 2 (4)                    | 51%              |
| River Crossing | 40%  | 60% | 20 (29)                   | 2 (5)                    | 61%              |

The side split is within the noise of 40 matches (about ±8 points either way). Generals, in matches between two different ones on River Crossing: Bulwark 44%, Marksman 53%, Vanguard 53%.

Where the time went before #53: the losing army broke one unit at a time, and the winner advanced slowly as a line into the remnants. Committing the whole army when it is at least as strong, and hunting for the last units on their side once nothing is in sight, brings the median to 20, the top of the GDD's 15–20. What is left of the long tail (a few matches still go past 30) is mostly one or two fresh enemy units walking away along their own edge at the same speed as the chasers: under the win rule they keep the match going, and units of equal speed never catch them.

## Not yet

- Looking a turn or two ahead with the engine (the GDD's optional step).
- Difficulty levels.
- A smarter army plan: holding a hill, refusing a flank, keeping a reserve, cutting off a unit that walks away instead of following it.

## Tuning

Every weight is in `src/data/ai.json`. Change one, run `npm run ai:batch`, compare. The tests in `src/ai/ai.test.ts` pin the behaviours that must hold whatever the weights: legal and fog-honest orders, cavalry hitting an engaged enemy's flank, archers shooting an engaged enemy and staying out of melee, pursuit of a router, beating an army that only holds, and each posture (attack, fall back, hold, advance, searching).
