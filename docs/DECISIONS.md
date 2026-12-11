# Decision log

Newest first. Add a dated line whenever a design or technical decision is made, and update `docs/GDD.md` in the same pull request if it changes a rule.

## Open questions — waiting on Nathan

Raised by any studio role (see `studio/README.md`). The producer brings each to Nathan; once answered, move it to a dated entry below and update the GDD and issues it affects.

| #   | Question                                                                                                     | Working assumption in the code (until answered)                                                                               | Raised in |
| --- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --------- |
| Q6  | A volley arriving from range exactly on the line between two arcs: which arc?                                | Arcs at range are split by angle (front within 60° of the facing, flank to 120°); exact ties count in the more protected arc. | #5        |
| Q7  | Moving uphill: +1 MP per step, or +1 per level climbed when a step climbs two levels (0 to 2)?               | +1 per uphill step. River Crossing has no 0-to-2 steps, so nothing depends on it yet.                                         | #3        |
| Q8  | Routing units are hit as if from the rear: does cavalry get its own rear bonus (×2.5) there, or always ×2.0? | The attacker's normal rear multiplier, so cavalry ×2.5 and others ×2.0.                                                       | #10       |

## Provisional — to confirm

These were chosen while setting up the repo so the skeleton could run. They are placeholders, not decisions. Confirm or change each before building on it.

| Topic            | Placeholder in the code                             | Why it needs a decision                                                               |
| ---------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Size names       | `small`, `medium`, `large` in `src/data/sizes.json` | The GDD's MVP scope says "light, medium, heavy"; its tables say Small, Medium, Large. |
| Data file shapes | The JSON structure in `src/data`                    | Written to mirror the GDD tables. Reshape as tickets need.                            |

## 2026-12-11

- **Fog of war engine** (engineering readings to confirm). Vision +2 from higher ground applies when the viewer stands higher than the hex it looks at (same reading as the archers' range bonus). A ghost marker is dropped once its hex is in sight again and empty, or when that enemy is destroyed or flees. Orders are checked against each player's own view, so a move into a hidden enemy is legal and stops on contact. Fog is a match setting (`fog`), on by default; the board keeps it off until fog drawing lands.
- **Morale is endurance** (Nathan: "morale/endurance is what matters the most"). There is no separate morale stat. Morale events take from or add to endurance, at the same sizes, and only reach steady units. A unit routs at 0 endurance or the first time it drops below 20% HP (used up if that happens while routing); the panic rout is gone. Rally gives back 30 endurance; friendly fire restarts the rally count. The damage multiplier now reads endurance: ×1.1 fresh down to ×0.75 at 0 (Nathan picked ×1.1 so fresh units hit as hard as before). Initiative ties go to higher endurance. Rest stops below 25 endurance. Arrows thin the ranks: a steady unit takes volleys 50% on endurance and 100% on HP, and one not engaged in melee blocks half (×0.5). A flank hit costs no extra endurance (was −5), so a fresh cavalry flank charge leaves infantry Shaken, not broken. Engineering readings to confirm: rally adds 30 to what the unit kept rather than setting it to 30; a unit that morale events bring to 0 routs that turn, and collapse spreads one step per turn. Open: what the Vanguard's "cavalry start with morale 80" becomes.
- **Low-HP rout fires only once** (Nathan). The under-20% HP rout trigger fires only the first time a unit drops below 20% HP, so a unit rallied below 20% stays steady and recovery play stays possible (tracked per unit as `lowHpRoutUsed`). It still routs again at endurance 0 or from panic. GDD updated.
- **Panic can rout a unit** (Nathan, from the PR 35 balance pass: a friend's rout cost neighbours only about 5% damage, so morale never decided anything). A steady unit whose morale ends the turn below 20 routs (`rules.rout.panicBelowMorale`; 20 is a first value to tune). Its rout applies the usual morale events at once; units those push below 20 rout at the next turn's check, so panic spreads turn by turn rather than wiping a line in one turn (engineering reading to confirm). GDD updated.

## 2026-12-10

- **Rout direction: home edge first** (Nathan). A routing unit takes the shortest way to the map edge nearest its deployment zone, each step closer to it and never ending next to a steady enemy, preferring the step farthest from the nearest enemy. A unit that cannot take its first step is cornered. Engineering choices to confirm: routing units flee one at a time in unit-id order; a unit on its edge with MP left runs off the map that turn; until fog of war exists every enemy counts as visible. GDD and BACKLOG updated.
- **Cornered routing units strike the weakest adjacent enemy in any arc, at ×0.25** (Nathan). Routing units never engage, but moving next to one still ends a move and it can be struck in melee (engineering reading of the existing rules). GDD updated.
- **Flank and rear morale hits count per attacker** (Nathan). Every enemy unit that hits a unit's flank or rear in a turn costs it morale (−5 flank, −10 rear), volleys included. One attacker that hits twice in a turn (shock, then melee) counts once, at its worst arc (engineering reading). Engineering choices to confirm: a destroyed unit triggers only "friendly destroyed within 3", not the rout events.
- **Order menu and incomplete-orders check** (Nathan, UI). Tapping your unit opens a small menu of the orders it can take (Move, Face, Attack, Shoot, Disengage, Hold); the board then highlights only what that order can tap. Confirming while some units have no new order asks first, since those units repeat last turn's order or hold.
- **Disengage** (Nathan). The unit backs away 1 hex keeping its facing, into any passable hex no enemy is next to, whatever its MP cost (woods and uphill included). Why: a 1 MP limit would be confusing and too unforgiving for new players. Engaged units cannot Move; they turn in place or disengage. A blocked disengage (friend still in the hex) costs no morale (engineering choice: the morale is the price of actually leaving). GDD updated.
- **Volleys against engaged units** (Nathan). A shield wall free to watch for arrows holds: archers keep Volley 8 and infantry keeps its 0.40 front reduction, so 6 front volleys leave it Fresh. A unit engaged in melee takes ×1.5 volley damage (`rules.volley.engagedTargetMultiplier`; the number is an engineering pick to tune), so 6 front volleys from 2 hexes leave engaged infantry Worn (about 52). GDD playtest target updated.
- **Design principle: realistic over arcade** (Nathan). When a rules question could go either way, prefer the realistic mechanic. Use it as the tiebreaker for future rules proposals. GDD design pillars updated.
- **Volleys hit whatever is in the target hex when they land** (Nathan; first answered "miss", then changed the same day). Volleys resolve after movement, so stepping out of the target hex dodges and stepping in gets hit. An empty hex is a miss; the ammo is spent. Friendly units in the hex are hit too (Nathan, `rules.volley.hitsFriendlyUnits`). A volley whose hex is out of range or sight after a blocked step is not shot (engineering choice, keeps the ammo). GDD updated.
- **Line of sight** (Nathan). In-between hexes block if mountain, higher than both ends, or woods unless the viewer stands higher than the woods; the target hex never blocks; a line along a hex edge is clear if either side is. GDD updated.
- **Melee target** (Nathan). A Hold order may pick a melee target. A unit fights the enemy it charged; otherwise its picked target if that enemy is in its front arc; otherwise the weakest (lowest endurance) enemy in its front arc, with a seeded roll on ties. No enemy in front means no strike. Following the same fallback (engineering, not yet confirmed), a charge that meets several enemies at once deals its shock to the weakest of them. GDD updated.
- **Woods melee penalty is cavalry only** (Nathan). Cavalry hits at ×0.7 when it or its target stands in woods. GDD updated.
- **Simultaneous movement** (Nathan, three B-13 questions). A hex is entered on the tick its full MP cost has been paid. A unit may enter a hex vacated in the same tick, but two units swapping hexes both stop. Enemies that become adjacent mid-move both stop at once, and either may count as charging if it moved far enough. Orders may plan through a friend's hex; if the friend is still there when the step comes, the mover stops. GDD updated.
- **Turning while moving** (Nathan). The unit turns to face each step it takes, and every facing change along the path costs MP under the turning rule (first facing step each turn free, then 1 MP per step; none free when engaged). A straight advance costs nothing extra; bending, wheeling or stepping back does. An extra turn added at the end of a Move is charged the same way. GDD updated.
- **Facing after a step** (Nathan, answering Q5). A step crosses a hexside, which sits between two corners. After a move the unit faces whichever of those two corners is nearer its facing before the step, so a straight advance keeps its facing. This is never a tie. GDD updated.
- **Hex orientation: pointy-top; phones play in landscape only** (Nathan). Rows run straight across the board, and with corner facing, units can face straight up or down the map, so armies deploy on the long top and bottom edges. A 20 × 14 board is too small to read held upright, so in portrait the game asks the player to turn the phone. Maps stay in odd-r offset coordinates.
- **Facing: units face a hex corner** (Nathan). A unit points at the corner between two adjacent hexsides, giving 6 facings. The facing wedge on the token is the unit's facing arrow. Arcs: front = the 2 hexsides beside the faced corner, flank = the next hexside each way, rear = the 2 opposite hexsides. This replaces the GDD's original "faces one hexside, 3/2/1 arcs". GDD updated in the same pull request. The engine keeps `Direction` (0–5) for hexsides and adds `Facing` (0–5) for corners, corner c lying between hexsides c and c + 1 (`src/engine/facing.ts`).
- **Turning** (Nathan, approving issue #5's proposal). Each facing step costs 1 MP, except the first step per unit per turn, which is free. After a move the unit faces its last step's direction unless a turn is added to the order. Engaged units get no free step, so their 1 MP buys exactly one step (Nathan, answering Q4). The GDD's size-based turning cost (Small 0, Medium 0.5, Large 1 MP) is no longer the rule but stays in `src/data/sizes.json` for tuning. GDD updated.
- **Cavalry flank and rear bonus** (Nathan, approving issue #5's proposal). When cavalry attacks, the arc multipliers are flank ×2.0 and rear ×2.5 (other types keep ×1.5 and ×2.0). Applies to melee and shock, since both use M_arc. GDD updated.
- **Square grid moves to the backlog** (Nathan). It is for later iteration and experimentation, not part of the MVP. Issue #4 is labeled `backlog`. Engine code does not need a shared hex/square grid interface for now.
- **GitHub issues are the master ticket list; `docs/BACKLOG.md` is the development priority order** (Nathan). Each ticket's content (story, acceptance criteria, worked examples) lives in its GitHub issue. `docs/BACKLOG.md` says what gets built in what order, through its milestones. Where a draft ticket in the backlog (B-01 to B-14) differs from an issue, the issue wins; the producer keeps the backlog's order in step with the issues.

## 2026-11-14

- **Tech stack:** TypeScript, Phaser 4, Vite and Vitest, with Capacitor later for the stores. Web first, then mobile. Details and reasons in `docs/TECH_STACK.md`.
- **Target platforms:** PC and mobile, including Google Play and the App Store if possible.
- **MVP opponent:** pass-and-play on one device first, then a scoring AI. Online 1v1 with a server comes after the MVP.
- **Visual direction:** top-down, very simple graphics, little scrolling, easy to understand.
- **Process:** GitHub issues with acceptance criteria and a definition of done, one branch and pull request per issue. Development happens in Claude Code and VS Code.
- **No Mac:** iPhone testing goes through the browser; iOS store builds will use a cloud Mac.

## 2026-11-01

- **MVP ruleset** agreed and written up as the GDD: 1v1 on a hex board, one unit per hex, three unit types in three sizes, simultaneous turns with phased resolution, HP / endurance / morale, rout and rally, fog of war.
- **Control:** Fire Emblem-style direct control of every unit. Command radius and order friction are post-MVP.
- **Generals:** passive army-wide buffs only; not on the board in the MVP.
- **Rivers:** fully impassable for now.
- **Disengaging** costs morale.
- **Timers:** 1:30 per turn, 10:00 per player, 25:00 per match. When the turn timer runs out, units repeat their last order. When a player's 10:00 runs out, that player loses. At 25:00 the higher remaining HP% wins, with remaining endurance % as the tiebreaker.
