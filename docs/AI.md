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

1. **Where the enemy is:** the centre of the steady enemies in sight; if none are in sight, of where they were last seen; if none were ever seen, of the enemy's deployment zone. The centre usually falls between hexes, so every hex about as near as the nearest one counts as the centre (rounding to one hex pulled the army to one side).
2. **Objectives:** infantry and archers head for that centre. Cavalry heads for the hexes beside and behind the enemies it can see (their flank and rear arcs), so it works around the wings. With no steady enemy in sight, cavalry sweeps instead: toward routers it can see and every last-known marker, else along the enemy's home edge, where routers flee and rally.
3. **Hunting:** when it has at least twice as many steady units as the enemies it sees, and sees at most 3, the army drops the line and every unit heads for the nearest enemy, closing in from all sides.
4. **The infantry line:** how far the middle infantry unit can advance this turn. Infantry is penalised for ending ahead of that line, and archers for ending less than one hex behind it, so the army moves as a line rather than a stream. Cavalry is free of it.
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
| Archers in melee | A flat penalty: archers are poor fighters and take extra melee damage.                                                                                                                                                                                                                                                        |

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

Latest run (40 matches each, seeds 1–40, 2026-12-21, after the designer's review):

| Board          | Blue | Red | Median turns | First rout | Winner's HP left |
| -------------- | ---- | --- | ------------ | ---------- | ---------------- |
| Fairness board | 48%  | 53% | 28           | turn 1     | 49%              |
| River Crossing | 65%  | 35% | 24           | turn 2.5   | 59%              |

On the fairness board the sides are now even (before the tie fix: 26 to 4 for the bottom side). So River Crossing's Blue edge now comes from the map itself; the designer saw it flip to the top side when the terrain was turned 180°. Generals, in matches between two different ones: Bulwark 63%, Marksman 53%, Vanguard 35%.

Matches are still long, about 24 turns. Mop-up is only part of it: the losing army is down to 4 steady units around turn 10–17, because units break one at a time and routers rally, rather than the whole line breaking at once. Changing the weights (less fear of threats, more aggression, more pursuit) moved the median by 1–3 turns at most, within the noise of 16–40 matches. Getting to the GDD's 15–20 likely needs the army-level plan in issue #53 (committing the whole line, then running down routers), or a rules look at rally.

## Not yet

- Looking a turn or two ahead with the engine (the GDD's optional step).
- Difficulty levels.
- A smarter army plan: holding the line, falling back to rally (issue #53), holding a hill, refusing a flank, keeping a reserve.
- Searching for a hidden enemy once its last-known position turns out empty.

## Tuning

Every weight is in `src/data/ai.json`. Change one, run `npm run ai:batch`, compare. The tests in `src/ai/ai.test.ts` pin the behaviours that must hold whatever the weights: legal and fog-honest orders, cavalry hitting an engaged enemy's flank, archers shooting an engaged enemy and staying out of melee, pursuit of a router, and beating an army that only holds.
