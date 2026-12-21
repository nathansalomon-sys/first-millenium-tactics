# First-Millennium Tactics — MVP Game Design Doc

Exported 2026-11-14 from the Claude project doc "First-Millennium Tactics — MVP Game Design Doc" (first drafted 2026-11-01), then updated with the decisions made on 2026-11-14. The changes from the original are listed in [Changes from the project doc](#changes-from-the-project-doc) at the end.

This file is the source of truth for the game rules. If code and this doc disagree, one of them has a bug: fix the code, or change the doc in the same pull request.

## Motivation and Target Player

Many war/army simulation games exist. Usually, they tend towards one of two sides: highly realistic simulations (Mount & Blade, Total War…) which have high spec requirements to run, and rely on RTS systems; Overly simplified turn-based systems which either exist as a sub-gameplay (Civilization) or with mechanics that are overly gamified (Fire Emblem, Chess).

For strategy and medieval age game enthusiasts, there is currently no lightweight games that engage historical mechanics of what commanding a large-scale army would be like.

## Overview

A 1v1 hex-based tactics game where each player commands a first-millennium army of infantry, foot archers and cavalry in simultaneous turns. Battles are won by breaking the enemy's cohesion, not by grinding down hit points. Inspirations: Prussian Kriegsspiel (umpired resolution, fog of war), Fire Emblem and Chess (readable boards, direct control), Mount & Blade (weight of a cavalry charge), and _Kingdom_ (generals and sand-table strategy).

**Design pillars**

- **Feel like a commander.** The decisions are about positioning, timing, flanks, managing armies, and when to commit reserves, not micro-managing individual soldiers.
- **Historically grounded.** Morale and cohesion decide battles. Most losses happen once a unit breaks and is pursued. Flank and rear attacks are decisive.
- **Endurance matters most (Nathan, 2026-12-11).** Morale and endurance are one stat. You win by draining the enemy's endurance, then crushing their HP as they rout. Arrows are the only attack that takes more HP than endurance, because they actually thin the ranks. If panic never triggers, that is fine.
- **Readable and fast.** One unit per hex, Fire Emblem-level control, and a match capped at 25 minutes.
- **Realistic over arcade (decided 2026-12-10).** When a rule could go either way, choose the more realistic mechanic over the more game-like one.

**MVP scope:** 1v1, 3 unit types in 3 sizes (light, medium, heavy), 1 general per side with passive buffs, 2–3 handmade maps, simultaneous turns with phased resolution, fog of war, routing and rallying, chess-style timers. Everything else is in the backlog at the end of this doc.

**MVP opponent (decided 2026-11-14):** pass-and-play on one device first, then an AI opponent. Online 1v1 comes after the MVP. See [Opponent](#opponent).

**Platforms (decided 2026-11-14):** web first (PC and phone browsers), then Google Play and the App Store. See `docs/TECH_STACK.md`.

All numbers in this doc are first-pass values meant for playtesting, not final balance.

## Match flow

A match runs in five stages, from map choice to a decisive result or the 25-minute cap.

1. **Map selection.** The map defines terrain, both deployment zones, the army budget and a default army.
2. **Army building.** Each player spends the budget on units (type and size) and picks one general, or accepts the map's default army. Neither player sees the other's choices.
3. **Deployment.** Players place units and set their facing inside their own deployment zone, simultaneously and hidden from each other.
4. **Turn loop.** Both players issue orders at the same time (1:30 limit), then the engine resolves the turn in fixed phases (see Turn structure). Repeat.
5. **End.** The match ends on one of the conditions in Timers & win conditions.

## Board & terrain

The board is a hex grid. Each hex holds at most one unit, and each unit faces one of the 6 hex corners: it points at the corner between two adjacent hexsides. On screen the unit's wedge marker is its facing arrow and points at that corner. Suggested MVP map size: about 20 × 14 hexes.

The hexes are pointy-top, so rows run straight across the board and a unit can face straight up or down the map at an enemy line. On phones the game is played in landscape only (decided 2026-12-10).

**Facing arcs.** A unit's facing sets three arcs, and attacks are judged by the arc they come from:

- **Front:** the two hexsides on either side of the faced corner (2 hexsides).
- **Flank:** the next hexside on each side (2 hexsides).
- **Rear:** the two hexsides opposite the front (2 hexsides).

**Elevation.** Hexes have an elevation level of 0 (plain), 1 or 2 (hill). Mountains are their own impassable terrain.

| Terrain                 | Move cost (MP)                         | Line of sight                                                                         | Combat effect                                                                     |
| ----------------------- | -------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Open                    | 1                                      | Clear                                                                                 | None                                                                              |
| Woods                   | 2 (cavalry 3)                          | Blocks sight past the first woods hex; units inside are seen only from adjacent hexes | Volleys into woods ×0.5; cavalry shock ×0.5 and melee ×0.7 in woods (cavalry only; applies when the cavalry or its target stands in woods)               |
| Hill (higher elevation) | +1 when moving uphill; normal downhill. A unit changes at most one level per step, up or down: between level 0 and level 2 it must pass through a level-1 hex | Units on higher ground see +2 hexes and over lower obstacles                          | Attacking downhill ×1.2; attacking uphill ×0.8; archers on higher ground +1 range |
| River                   | Impassable                             | Clear (archers can shoot across)                                                      | None                                                                              |
| Mountain                | Impassable                             | Blocks                                                                                | None                                                                              |

Every map must give both sides at least one way around or across a river, so rivers shape the battle without splitting the map in two.

## Units

There are three unit types, each with one defining trait. Each type comes in three sizes. Bigger units hit harder and last longer, but move and turn more slowly.

**Stats every unit has**

- **HP:** permanent strength (men and horses). It scales damage dealt and never regenerates.
- **Endurance (0–100, starts at 100):** cohesion and fighting spirit. Morale and endurance are one stat (Nathan, 2026-12-11). It acts as a shield in front of HP, scales the damage the unit deals and decides initiative. At 0, the unit routs.
- **MP:** movement points per turn.
- **Melee, Shock, Volley, Range, Vision, Ammo:** see the tables in Draft balance tables.

**Type traits**

- **Infantry — shield wall.** Takes 30% less damage from attacks into its front arc (40% until 2026-12-11) (melee, shock and volleys).
- **Foot archers — volleys.** Attack from 2–4 hexes away with limited ammo. Weak in melee, and they take ×1.25 melee damage.
- **Cavalry — speed and shock.** Twice the infantry's MP, which lets it reach flanks, plus the strongest shock and a bigger bonus than other types when hitting a flank or rear. No frontal protection. Shock is halved when charging an infantry unit's front arc, into woods, or uphill.

**Size effects**

| Size   | HP  | Cost multiplier | MP modifier | Turning cost per facing step (tuning only) | Shock multiplier |
| ------ | --- | --------------- | ----------- | ------------------------------------------ | ---------------- |
| Small  | 60  | ×0.6            | +1          | 0 MP                                       | ×0.7             |
| Medium | 100 | ×1.0            | 0           | 0.5 MP                                     | ×1.0             |
| Large  | 150 | ×1.5            | −1          | 1 MP                                       | ×1.3             |

**Turning.** Turning one facing step (60°) costs 1 MP, except the first step a unit turns each turn, which is free. Engaged units get no free step. After a move, the unit faces the direction of its last step unless its order adds a turn: of the two corners beside the hexside it last stepped across, it faces the one nearer its facing before that step (decided 2026-12-10). A unit turns to face each step as it moves, and every facing change along the path is charged as above, so a straight advance is free while wheeling or stepping back costs MP (decided 2026-12-10). The size-based turning costs in the table above are not used in the MVP; they stay in the data for tuning.

No unit spans more than one hex in the MVP. The Large cap keeps big armies built as several adjacent units, which preserves flanking.

## Army building & generals

Each player spends a points budget (default 1,000, set per map) on up to 10 units, then picks one general. Unit cost = the type's base cost × the size's cost multiplier.

| Type         | Base cost (Medium) | Small | Large |
| ------------ | ------------------ | ----- | ----- |
| Infantry     | 100                | 60    | 150   |
| Foot archers | 90                 | 54    | 135   |
| Cavalry      | 160                | 96    | 240   |

**Example default army (960 pts):** 4 Medium infantry, 1 Small infantry, 2 Medium archers, 2 Medium cavalry.

**Generals.** The general is a passive buff for the whole army and does not appear on the board in the MVP. Three starter generals:

| General      | Style      | Passive buffs                                                                     |
| ------------ | ---------- | --------------------------------------------------------------------------------- |
| The Vanguard | Aggressive | Shock +15%; cavalry start at 120 endurance (Nathan, 2026-12-13)                   |
| The Bulwark  | Defensive  | Infantry front damage reduction 40% (instead of 30%); endurance regen +3 per turn |
| The Marksman | Ranged     | Archers +1 range and +2 ammo                                                      |

The Vanguard's extra 20 endurance is a one-time cushion: rest and rally never refill a unit above 100, and endurance above 100 doesn't raise its damage (engineering readings, 2026-12-13). The Bulwark's +3 adds to the +5 a resting unit regains. The Marksman's +1 range stacks with the higher-ground bonus. An enemy's general is hidden, like its army. General names and buffs are placeholders. In the backlog, generals become units on the board with a command radius.

## Turn structure

Both players give orders at the same time, then the engine resolves everything in fixed phases. Within a phase, all effects are calculated first and applied together, so acting order never gives an advantage.

**Orders (one per unit)**

- **Move:** a path, plus an optional turn at the end (see Turning). Without one, the unit faces the way it last stepped. Moving into an enemy-adjacent hex ends movement. If the unit moved far enough, this counts as a charge (see Shock).
- **Hold:** stay in place; rotating is allowed. Optionally pick a melee target: an enemy to fight if it is next to the unit and in its front arc.
- **Volley (archers only):** shoot a target hex in range and line of sight. Allowed after moving at most 1 hex; range and sight are measured from where the archers end up. The volley hits whatever unit is in the hex when it lands, after movement, friend or foe, so a unit that steps out dodges it and one that steps in takes it. An empty hex is a miss, and the ammo is spent either way. If a blocked step leaves the hex out of range or sight, the volley is not shot.
- **Disengage (engaged units only):** step 1 hex away from the enemy, at an endurance cost.
- **Pursue (Nathan, 2026-12-11):** chase a routing enemy you can see. It resolves in the movement phase, after rout movement: the unit takes the cheapest path, with its full MP, to the free hex next to where the target fled to (a hex in its rear arc wins ties), and fights it in melee if it gets there, in any arc, with shock if it moved its charge distance. Out of reach, it ends as close as its MP allows. If the target is gone before movement, the unit holds. Like other orders, Pursue repeats on later turns until you give a new one, so the unit keeps chasing until the target is destroyed, rallies or leaves the map (Nathan, 2026-12-12). A unit engaged with a steady enemy can't pursue. While planning, each routing unit's predicted flight shows as a dashed arrow.

Units without a new order when the turn timer expires repeat their last order. Engaged units stay engaged.

**Resolution phases**

1. **Rout movement.** Routing units flee automatically.
2. **Movement.** Moves happen in ticks of 1 MP, so faster units cover more ground and reach flanks first. If two units want the same hex in the same tick, initiative decides: higher endurance moves first, then the smaller unit (fewer HP), then a seeded random roll. The loser stops in its previous hex.
   - A unit enters a hex on the tick its full cost has been paid, so a 2 MP woods hex takes two ticks.
   - A unit may enter a hex that another unit leaves in the same tick, so columns can march nose to tail. Two units that would swap hexes both stop instead, and a unit cannot pass through an enemy.
   - A unit may plan a path through a friend's hex. If that hex is still occupied when the unit wants to step in, it stops where it is.
   - When enemies become adjacent during movement, both stop at once, whichever of them moved. Either one counts as charging if it moved far enough this turn (see Shock).
3. **Volleys.** All archers fire at once.
4. **Shock.** Units that charged into contact this turn apply their shock damage.
5. **Melee.** Every engaged unit attacks one enemy: the one it charged; otherwise the target picked in its Hold order, if that enemy is in its front arc; otherwise the enemy in its front arc with the lowest endurance (a seeded roll breaks ties). A unit with no enemy in its front arc strikes no one. A unit hit from several sides still strikes back at only one of them, which is what makes flanking pay.
6. **Morale & status.** Routs trigger, morale events apply to endurance, rallies are checked and endurance regenerates.
7. **Visibility.** Fog of war updates for both players.

## Combat model

Damage hits endurance first. While endurance holds, only a small "bleed" share of melee and shock reaches HP. Arrows are the exception: they thin the ranks, so they take more HP than endurance. Once a unit breaks, damage goes straight to HP. This reproduces how ancient battles went: long, low-casualty pressure, then collapse and slaughter.

**Damage formula (melee and volleys)**

```text
D = Atk × (HP_attacker / 100) × M_arc × M_terrain × M_endurance × M_general × (1 − R_front) × U(0.85, 1.15)
```

- **Atk:** the unit's Melee or Volley value.
- **M_arc:** front ×1.0, flank ×1.5, rear ×2.0. Cavalry attacking: flank ×2.0, rear ×2.5.
- **M_terrain:** from the terrain table (uphill, downhill, woods), multiplied together.
- **M_endurance:** 0.75 + 0.35 × endurance / 100. That gives ×1.1 for a fresh unit (endurance 100) down to ×0.75 at 0, so tired units hit softer. It replaces the old morale multiplier, keeping a fresh unit's damage at today's level (×1.1, as at the old starting morale of 70).
- **R_front:** the defender's front damage reduction, applied only to front-arc hits (infantry 0.30, others 0).
- **U(0.85, 1.15):** a seeded random spread of ±15%.

**Where damage lands**

| Unit state                    | To endurance  | To HP                                              |
| ----------------------------- | ------------- | -------------------------------------------------- |
| Steady (endurance > 0), melee | 100% of D     | 10% of D                                           |
| Steady, volley                | 50% of D      | 100% of D                                          |
| Steady, shock                 | 100% of shock | 20% of shock                                       |
| Steady, shock into the rear   | 100% of shock | 50% of shock ("rear shocks spell doom")           |
| Routing                       | —             | 100% of D, always resolved as a rear attack (×2.0) |

**Shock.** A unit that moved at least 1 hex (infantry) or 2 hexes (cavalry) before making contact deals one-time shock damage that turn:

```text
S = Shock_type × M_size × M_arc × M_general × (1 − R_front)
```

Cavalry shock is ×0.5 when charging an infantry unit's front arc, into woods, or uphill. These penalties stack.

**Volleys.** These need line of sight and range 2–4 (+1 from higher ground), and cost 1 ammo each. Range falloff: 2 hexes ×1.0, 3 hexes ×0.8, 4 hexes and beyond (5 or 6 with the Marksman or higher ground) ×0.6 (Nathan, 2026-12-13). Into woods ×0.5. A unit engaged in melee can't watch for arrows and takes ×1.5 volley damage (decided 2026-12-10). A steady unit that is not engaged raises its shields or takes cover and takes ×0.5 (Nathan, 2026-12-11: "a non-engaged unit should be able to protect itself from most of the damage"). A routing unit gets no cover. Friendly units do not block volleys; woods, mountains and higher hills do.

**Worked example.** A fresh Medium infantry unit (Melee 40, endurance 100) attacks another infantry unit's front on open ground: 40 × 1.0 × 1.0 × 1.1 × 0.7 ≈ 31 endurance and about 3 HP per turn. Two such units trading blows tire together, so each hits a little softer every turn, and one breaks on turn 4. The same attack into the flank deals 40 × 1.5 × 1.1 = 66 per turn and breaks it in 2 turns.

## Morale, engagement, rout & rally

Units commit by engaging, break when endurance runs out, and can recover if left alone. Morale and endurance are one stat, endurance (Nathan, 2026-12-11): the morale events below add to it or take from it.

**Engagement.** A unit is engaged when it is adjacent to an enemy and either side has it in its front arc, or when it fought in melee this turn. Engaged units have 1 MP and no free turning step, so they can rotate one facing step (60°) or disengage.

**Disengage.** The unit steps 1 hex away into a hex that is not adjacent to an enemy, and loses 10 endurance. It backs away, keeping its facing toward the enemy. It may step onto any passable ground, whatever the hex's MP cost (decided 2026-12-10). An engaged unit cannot take a normal Move; if its step is blocked (a friend still in the hex), it stays engaged and loses no endurance.

**Morale events**

| Event                                       | Endurance change |
| ------------------------------------------- | ---------------- |
| A friendly unit routs within 2 hexes        | −20 (was −10)    |
| A friendly unit is destroyed within 3 hexes | −10              |
| A routing friend runs through its hex       | −10              |
| Disengaging                                 | −10              |
| Attacked in the flank this turn             | 0 (was −5)       |
| Attacked in the rear this turn              | −10              |
| An adjacent enemy unit routs                | +10              |

Flank and rear hits count per attacking enemy unit, volleys included, so a unit hit in the rear by two enemies loses 20. Flank hits cost nothing extra since 2026-12-11 (Nathan); the row stays in the data for tuning. A friend's rout costs 20 so that a line collapses together rather than one unit at a time (designer, picked by Nathan 2026-12-11). One attacker that hits twice in a turn (shock, then melee) counts once, at its worst arc (decided 2026-12-10). Each rout or loss nearby counts on its own. Morale events only reach steady units: a routing unit is already broken.

**Endurance regen.** Units gain +5 endurance per turn if they were neither engaged nor shot that turn, and none if their endurance is below 25.

**Rout.** A unit routs when its endurance reaches 0, or when its HP drops below 20% of its starting HP. The HP trigger fires only the first time a unit drops below 20%, and is used up if that happens while the unit is already routing, so a rallied unit fights on until its endurance runs out (Nathan, 2026-12-11). There is no separate panic rout. A unit that morale events bring to 0 endurance routs that turn, and its rout applies the usual events at once; units those bring to 0 rout at the next turn's check, so a collapse spreads turn by turn. A routing unit:

- leaves the player's control;
- flees automatically with MP −1 (minimum 1), away from the nearest visible enemy and toward its own deployment edge. Home edge first (decided 2026-12-10): it takes the shortest way to the map edge nearest its deployment zone. Each step must bring it closer to that edge and must not end next to a steady enemy; among such steps it takes the one farthest from the nearest enemy its side can see (with fog on, a hidden enemy doesn't steer it; it still can't step next to one or into its hex). If it cannot take even its first step, it is cornered and stays put. Routing units flee one at a time in unit order. Its first step each turn is always allowed, whatever the hex's MP cost, as with disengaging, so a slow unit is never stuck in front of woods (Nathan, 2026-12-11).
- does not attack, unless it is cornered and cannot move, in which case it strikes the weakest adjacent enemy, in any arc, at ×0.25 damage (decided 2026-12-10);
- does not engage anyone, but moving next to it still ends a move, and enemies can strike it in melee;
- may run through a friendly unit's hex if it can step out into a free hex the same turn, and never ends its flight there. It takes a free hex when one is as close to home. Each friend it runs through is disordered and loses 10 endurance in that turn's status phase, which can rout it; this is not an attack, so it doesn't reset a rally count (Nathan, 2026-12-11: "Yes, and disorder them");
- takes all damage straight to HP, always as a rear attack (×2.0);
- is removed from the match if it leaves the map. Its remaining HP counts as lost.

**Rally.** A routing unit that goes 2 consecutive turns without being attacked or shot rallies at the end of the turn. It regains 30 endurance, added to whatever it kept, and is under player control from the next turn. Friendly fire counts as being shot (Nathan, 2026-12-11).

## Fog of war & visibility

You only see enemies inside at least one of your units' vision range and line of sight. What you can see of an enemy is approximate.

- **Vision range:** every unit sees 7 hexes (Nathan, 2026-12-12), so cavalry cannot strike unseen across open ground. Higher ground adds +2.
- **Line of sight:** a straight line from hex center to hex center. A hex in between blocks it if it is a mountain, higher than both ends, or woods (unless the viewer stands higher than the woods hex). The target hex itself never blocks, so archers can shoot into the first woods hex. A line running exactly along a hex edge is clear if either side is clear. Units inside woods are seen only from adjacent hexes. (Exact rule decided 2026-12-10.)
- **What you see of an enemy:** its type, size, facing, and whether it is routing. Endurance shows only as a band: Fresh (above 66), Worn (33–66), Shaken (below 33). HP is hidden.
- **Last-known markers:** when an enemy leaves your vision, a ghost marker stays at its last seen hex, showing the turn it was seen.
- **Before the battle:** army composition and deployment are hidden from the opponent.
- **Details (engineering readings, 2026-12-11):** the +2 vision from higher ground applies when the viewer stands higher than the hex it looks at, like the archers' range bonus. A ghost marker is dropped once its hex is back in sight and the enemy is not there, or when that enemy is destroyed or flees. Orders are checked against what the player can see, so a move planned into a hidden enemy is legal and stops when it meets the enemy, under the normal contact rule.
- **Fog toggle (Nathan, 2026-12-10):** fog of war can be switched off for testing and A/B comparisons. It is a match setting, on by default. On the web build, add `?fog=off` to the page address.
- **Replay under fog (Nathan, 2026-12-11):** in pass-and-play each player watches the turn's replay on their own, after taking the device, and sees only what their units could see as it happened. Engineering readings: a hit from an unseen attacker shows the damage but not where it came from; a shot into an unseen hex shows "?" rather than the damage.

## Timers & win conditions

Three timers keep a match under 25 minutes. The model is Pokémon Champions' turn, player and match timers.

| Timer  | Length                    | Counts during                           | When it runs out                                                              |
| ------ | ------------------------- | --------------------------------------- | ----------------------------------------------------------------------------- |
| Turn   | 1:30                      | Each order phase                        | Units without a new order repeat their last order; engaged units stay engaged |
| Player | 15:00 for the whole match | Only while that player is giving orders | That player loses                                                             |
| Match  | 25:00                     | The whole match, from deployment onward | The match is decided by remaining strength (below)                            |

**Win conditions, checked at the end of every turn**

1. **Decisive victory:** every enemy unit is destroyed or has left the map. Routing units still count as on the field, so the match goes on while both sides have units there; if both armies are destroyed or flee in the same turn, it is a draw (Nathan, 2026-12-13; until then, an army that was all routing also lost).
2. **Player timer:** a player whose 15:00 runs out loses (raised from 10:00 by Nathan, 2026-12-13).
3. **Match timer:** at 25:00, the higher remaining HP% wins. HP% is current HP across all units divided by starting HP; destroyed and fled units count as 0.
4. **Tiebreaker:** if HP% is equal, the higher total remaining endurance % wins. If still tied, the match is a draw.

- **Pause (Nathan, 2026-12-13):** a pause button in the top right corner stops the game and all three timers, for now. While paused the board is covered.
- **Details (engineering readings, 2026-12-13, to confirm):** the timers run in pass-and-play too. Each player gets their own 1:30 turn timer each turn. The match timer also runs during deployment, hand-overs and replays; the player timers don't run during deployment. When the turn timer or a player's own timer runs out, the orders given so far are sent. A timer that runs out is acted on at the end of that turn, as the conditions above say, so the turn in progress still resolves and plays back; if the match timer runs out during a replay or hand-over, one more full turn is played (kept by Nathan, 2026-12-13). If both player timers have run out, the match is a draw. Starting endurance for the tiebreaker is each unit's own start (Vanguard cavalry 120). Once the match is over, both players watch the last turn with fog lifted, then the end screen names the winner, the reason and what each side has left, with Home (clears the match) and Play again. On the web build, `?timers=off` switches the timers off for testing, like `?fog=off`.

## Draft balance tables

Base stats for Medium units. Apply the size modifiers from Units for Small and Large. These are starting points to tune in playtests, kept in data files rather than code.

| Stat                   | Infantry | Foot archers | Cavalry |
| ---------------------- | -------- | ------------ | ------- |
| HP                     | 100      | 100          | 100     |
| Endurance              | 100      | 100          | 100     |
| MP                     | 3        | 3            | 6       |
| Melee (Atk)            | 40       | 12           | 32      |
| Shock                  | 12       | 0            | 30      |
| Volley (Atk)           | —        | 8            | —       |
| Range (hexes)          | —        | 2–4          | —       |
| Ammo (volleys)         | —        | 6            | —       |
| Vision (hexes)         | 7        | 7            | 7       |
| Front damage reduction | 30%      | 0%           | 0%      |
| Melee damage taken     | ×1.0     | ×1.25        | ×1.0    |
| Cost (pts)             | 100      | 90           | 160     |

**Targets to check in playtests**

- Once a clash begins, it should end with one side routing within at most 4 turns (Nathan, 2026-12-11: "the game needs to be more dynamic"). A 1v1 frontal infantry fight breaks a side on turn 4 (now and then 5); a flank attack breaks it in 1–2 turns. In a line, a friend's rout costing 20 makes the rest follow.
- A fresh Medium cavalry charge into an infantry flank (30 × 2.0 = 60 shock) plus one round of melee (about 70) can break it (Nathan, 2026-12-11: "flank could break"). A charge into the rear (75 shock) breaks it and takes a big chunk of HP, about 45 before the pursuit ("rear shocks basically spell doom").
- Arrows thin the ranks without breaking cohesion. A shield wall free to watch for arrows blocks most of 6 front volleys from 2 hexes (it keeps over 75% of its HP) and stays Fresh. Infantry engaged in melee takes the full brunt, losing about half its HP, and still stays Fresh (Nathan, 2026-12-11, replacing the 2026-12-10 target).
- A typical match should reach a decision in about 15–20 turns, inside the 25-minute cap.

## Visual direction

Decided 2026-11-14.

- Top-down view of the battlefield.
- Very simple graphics. What matters is that the board is easy to understand and looks minimally neat.
- Little scrolling: the player should see the whole battlefield, or close to it, at once.

## Opponent

Decided 2026-11-14. This closes the open question "MVP opponent: hotseat, online 1v1, or a basic AI?".

1. **Pass-and-play on one device** comes first. Each player enters orders in turn with the other's orders hidden, then the turn resolves. It needs no AI and no server, and it is enough to playtest the rules.
2. **AI opponent** is the MVP's single-player mode (built in M9, `docs/AI.md`: the person plays Blue, the AI plays Red with the map's default army). Chess-style search does not carry over directly, because turns are simultaneous and every unit moves each turn, so the number of combinations explodes. The planned approach is a scoring AI: each unit rates its possible orders (threat, target value, terrain, support from neighbors) under a simple army-level plan. Because the engine is deterministic, the AI can later simulate a few turns ahead, and AI-vs-AI matches can be run in bulk to check balance.
3. **Online 1v1** comes after the MVP. Hidden simultaneous orders need a server that resolves each turn, so no client can peek at the other's orders. The rules engine must not need changes for this.

## Implementation notes for Claude Code

Build the rules as a pure, deterministic engine, separate from rendering. That makes simultaneous turns, testing, replays and later netplay or AI much easier. `docs/ARCHITECTURE.md` has the details; `docs/TECH_STACK.md` has the tools.

**Architecture**

- **Rules engine (pure TypeScript):** `resolveTurn(state, ordersA, ordersB, seed) → { newState, events[] }`, with one function per resolution phase. No rendering or timers inside.
- **Seeded RNG:** every random roll comes from a seed stored in the match state, so a match can be replayed exactly and tests are deterministic.
- **Data files:** `units.json`, `sizes.json`, `terrain.json`, `generals.json`, `rules.json` and one JSON file per map. All numbers in this doc live there, not in code.
- **Hex math:** axial coordinates. [Red Blob Games' hex grid guide](https://www.redblobgames.com/grids/hexagons/) is the standard reference for neighbors, distance, line of sight and pathfinding.
- **Client:** Phaser 4 as the 2D renderer, plus an order-input UI and a visibility filter that only draws what the active player can see.
- **Event log:** the engine emits events (moved, volleyed, charged, routed, rallied), and the client animates them in phase order.

**Suggested build order**

1. Hex grid, map loading from JSON, terrain rendering.
2. Units, facing, movement with MP, terrain costs and turning costs.
3. Order input, plus simultaneous resolution of movement ticks with initiative, in pass-and-play mode on one device.
4. Combat: arcs, volleys, shock, melee, endurance and HP.
5. Morale events, engagement, disengage, rout and rally.
6. Fog of war and last-known markers.
7. Army builder, generals and default armies.
8. Timers and win conditions.
9. AI opponent (scoring AI).
10. Mobile packaging for the stores.

`docs/BACKLOG.md` turns this order into milestones and tickets.

**Testing:** unit tests per phase, plus "golden" scenarios: small fixed setups with known expected outcomes, such as "cavalry flank charge leaves the target Shaken". They catch balance regressions whenever the data files change.

## Post-MVP backlog & open questions

**Backlog (deliberately left out of the MVP)**

- Online 1v1, with a server that resolves turns.
- Generals on the board, with a command radius, delayed orders outside it, and a morale shock if the general falls.
- Formations that link adjacent units so they move together, in place of multi-hex units.
- Fords and bridges as river crossings and chokepoints.
- A free strike against a disengaging unit, on top of the morale cost.
- Rout contagion beyond the morale hit (a nearby rout can trigger a rout check).
- More unit types: skirmishers, heavy infantry, heavy cavalry, horse archers, chariots.
- Active general abilities with limited uses per battle.
- Weather, time of day, ammo resupply, campaigns, replays.

**Open questions**

From the original doc:

- Scale: how many meters per hex and minutes per turn, if any, should be stated to players?
- Should players see the opponent's general before deployment?
- Final map size, and how many maps ship with the MVP?
- Cap the number of turns as well as the 25-minute timer?

Added on 2026-11-14 while setting up the repo:

- **Size names.** The MVP scope says "light, medium, heavy"; the size table and everything after it say Small, Medium, Large. Which names does the game use? The data files use `small`, `medium`, `large` until this is settled.
- **Timers outside online play.** Do the turn, player and match timers apply in pass-and-play and against the AI, or only online? Working reading (2026-12-13): on in pass-and-play, since Nathan asked for a pause button for the timer.
- **Woods melee penalty.** "Cavalry shock ×0.5 and melee ×0.7 in woods" is read as applying to cavalry only. Confirm, or should every unit's melee be ×0.7 in woods?


## Changes from the project doc

What differs from the Claude project doc as it stood on 2026-11-14:

- Added the MVP opponent and platform lines to the Overview, and the new Opponent and Visual direction sections.
- Implementation notes: the client is now Phaser 4 (was "for example Phaser or PixiJS"); `rules.json` added to the data files; build order step 3 says pass-and-play (was "hotseat"), step 9 is the AI opponent (was "online play or a simple AI"), and step 10 (mobile packaging) is new. The tip about exporting the doc to the repo was removed, since this file is that export.
- Backlog: online 1v1 added as the first item.
- Open questions: the opponent question was removed (now decided), and five questions were added.
- Formulas are written as plain text.

Rules, numbers and tables are unchanged, except for the dated changes below.

Changed on 2026-12-10 (Nathan): units face a hex corner instead of a hexside, and the facing arcs are now 2 front, 2 flank and 2 rear hexsides. Turning costs 1 MP per step with the first step each turn free, replacing the size-based turning cost. Cavalry gets flank ×2.0 and rear ×2.5. See `docs/DECISIONS.md`.
