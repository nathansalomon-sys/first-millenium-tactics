/**
 * The scoring AI (GDD → Opponent; docs/AI.md).
 *
 * The AI is a function from one player's view of the match to that player's
 * orders. It only reads what the player can see: `aiOrders` builds the fogged
 * view (`viewFor`) and drops the other player's memory before planning, so the
 * AI never learns about a hidden enemy.
 *
 * Each turn it makes a simple army plan (where the enemy is, how far the
 * infantry line should advance), then plans its units one at a time, nearest
 * the enemy first. Every unit lists its legal orders (each move with every
 * affordable final facing, Hold with each facing and melee target, volleys,
 * Disengage, Pursue), rates each one and keeps the best. The rating adds up:
 * - the fight it walks into: damage it deals (shock and melee, or a volley)
 *   minus damage it takes back, with bonuses for breaking an enemy;
 * - threat: enemies that could reach it next turn, worse on its flank or rear;
 * - opportunity: the best attack it could make next turn from there;
 * - progress toward its objective, without running ahead of the line;
 * - support from friends next to it, terrain (high ground, woods).
 * Weights live in src/data/ai.json. Everything is deterministic: same view,
 * same orders.
 */
import { type Arc, type UnitType, ai as w, rules, sizes, unitCost, units } from '../data';
import {
  type AttackKind,
  applyDamage,
  meleeDamage,
  shockDamage,
  volleyDamage,
} from '../engine/damage';
import { type Facing, FACINGS, arcOf, turnCost, turnSteps } from '../engine/facing';
import { type Hex, hexDistance, hexKey, neighbors } from '../engine/hex';
import {
  type PlayerId,
  allHexes,
  cellAt,
  deploymentZone,
  isPassable,
  opponent,
} from '../engine/map';
import { stepCost } from '../engine/movement';
import { type Order, orderProblem } from '../engine/orders';
import {
  checkMove,
  disengageHexes,
  enemiesAround,
  isEngaged,
  movementRange,
  mpThisTurn,
  pursuitPath,
} from '../engine/range';
import { homeEdge } from '../engine/rout';
import { volleyProblem } from '../engine/sight';
import { type MatchState, type Unit, createUnit, isOnBoard, mpOf } from '../engine/unit';
import { strength } from '../engine/victory';
import { viewFor, visibleHexes } from '../engine/vision';

/**
 * The AI's orders for `player`, planned from what that player can see. Pass
 * the real match state: the fogged view is built here.
 */
export function aiOrders(state: MatchState, player: PlayerId): Order[] {
  return planOrders(aiView(state, player), player);
}

/** The player's fogged view, without the other player's last-known markers. */
export function aiView(state: MatchState, player: PlayerId): MatchState {
  const view = viewFor(state, player);
  if (view.lastSeen === undefined) return view;
  const lastSeen = player === 'A' ? { A: view.lastSeen.A, B: [] } : { A: [], B: view.lastSeen.B };
  return { ...view, lastSeen };
}

/** Plans one order for every steady unit of `player`, from `view` alone. */
export function planOrders(view: MatchState, player: PlayerId): Order[] {
  const plan = armyPlan(view, player);
  const own = view.units.filter((u) => u.owner === player && u.status === 'steady');
  // Engaged units first (they can't go anywhere), then nearest the enemy first.
  const ordered = [...own].sort(
    (a, b) =>
      Number(isEngaged(view, b)) - Number(isEngaged(view, a)) ||
      plan.distance(a, a.position) - plan.distance(b, b.position) ||
      (a.id < b.id ? -1 : 1),
  );
  /** Hexes a planned friend will end the turn in. */
  const taken = new Map<string, string>();
  const orders: Order[] = [];
  for (const unit of ordered) {
    const best = bestCandidate(view, plan, unit, taken);
    taken.set(hexKey(best.end), unit.id);
    plan.ends.set(unit.id, best.end);
    orders.push(best.order);
  }
  return orders.sort((a, b) => (a.unitId < b.unitId ? -1 : 1));
}

/**
 * Every candidate order for one unit with its score, best first, as if it were
 * planned first this turn. For tests and tuning.
 */
export function rankOrders(state: MatchState, player: PlayerId, unitId: string): Candidate[] {
  const view = aiView(state, player);
  const unit = view.units.find((u) => u.id === unitId && u.owner === player);
  if (unit === undefined) return [];
  const all: Candidate[] = [];
  bestCandidate(view, armyPlan(view, player), unit, new Map(), all);
  return all.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Army plan
// ---------------------------------------------------------------------------

interface Plan {
  readonly player: PlayerId;
  /** Visible enemies on the board. */
  readonly enemies: readonly Unit[];
  /** Steps (in MP) from a hex to the unit's objective. */
  readonly distance: (unit: Unit, h: Hex) => number;
  /** How far from the objective the infantry line should end this turn. */
  readonly line: number | null;
  /** Where each friend planned so far ends the turn. */
  readonly ends: Map<string, Hex>;
  /** What the army as a whole does this turn. */
  readonly posture: Posture;
}

function armyPlan(view: MatchState, player: PlayerId): Plan {
  const enemies = view.units.filter((u) => u.owner !== player && isOnBoard(u));
  const steadyEnemies = enemies.filter((u) => u.status === 'steady');
  const other: PlayerId = opponent(player);

  // Where the enemy army is: the ones in sight, else where they were last
  // seen, else their deployment zone.
  const seen = steadyEnemies.map((u) => u.position);
  const remembered = (view.lastSeen?.[player] ?? [])
    .filter((s) => !enemies.some((e) => e.id === s.unitId))
    .map((s) => s.position);
  // Once the enemy has lost units, and none is in sight or remembered, the
  // army hunts for the rest: each unit heads for the nearest hex of the
  // enemy's side (deployment zone and home edge) it cannot see now. Before
  // that, it advances on the enemy's deployment zone.
  const enemyHasLosses = view.units.some((u) => u.owner !== player && !isOnBoard(u));
  const searching = seen.length === 0 && remembered.length === 0 && enemyHasLosses;
  const targets =
    seen.length > 0
      ? seen
      : remembered.length > 0
        ? remembered
        : searching
          ? searchHexes(view, player)
          : deploymentZone(view.map, other);
  // The army's posture, from how its strength compares with the enemy's.
  const posture = armyPosture(view, player, seen.length > 0);
  // Attacking, every unit heads for the nearest enemy and the line is dropped;
  // falling back, the whole army heads for its own home edge.
  const centre =
    posture === 'attack'
      ? [...seen]
      : posture === 'fallBack'
        ? homeEdge(view.map, player)
        : searching
          ? targets
          : centreHexes(view, targets);

  // Cavalry heads for the hexes beside and behind enemies it can see. With
  // none in sight it sweeps for the rest: routers it can see, then each
  // last-known marker, then the enemy's home edge, where routers flee and rally.
  const flankHexes = steadyEnemies.flatMap((e) =>
    neighbors(e.position).filter(
      (h) => arcOf(e.position, e.facing, h) !== 'front' && cellAt(view.map, h) !== null,
    ),
  );
  const routers = enemies.filter((e) => e.status === 'routing').map((e) => e.position);
  const sweep =
    flankHexes.length > 0
      ? flankHexes
      : routers.length > 0 || remembered.length > 0
        ? [...routers, ...remembered]
        : homeEdge(view.map, other);

  const fields = new Map<string, Map<string, number>>();
  const field = (type: UnitType, flank: boolean): Map<string, number> => {
    const key = `${type}|${flank}`;
    let f = fields.get(key);
    if (f === undefined) {
      f = costField(view, flank && posture !== 'fallBack' ? sweep : centre, type);
      fields.set(key, f);
    }
    return f;
  };
  const distance = (unit: Unit, h: Hex): number =>
    field(unit.type, unit.type === 'cavalry').get(hexKey(h)) ?? 99;

  // The infantry line: where the median infantry unit can get to this turn.
  const own = view.units.filter((u) => u.owner === player && u.status === 'steady');
  const infantry = own
    .filter((u) => u.type === 'infantry')
    .map((u) => Math.max(0, distance(u, u.position) - mpOf(u)))
    .sort((a, b) => a - b);
  const keepsLine = !searching && (posture === 'advance' || posture === 'hold');
  const line =
    !keepsLine || infantry.length === 0 ? null : infantry[Math.floor(infantry.length / 2)]!;
  return { player, enemies, distance, line, ends: new Map(), posture };
}

/**
 * What the army as a whole does this turn (issue #53), from the strength it
 * can see on each side (`armyStrength`):
 * - attack: at least as strong (attackRatio) with the enemy in sight; the
 *   whole army commits, drops the line, heads for the nearest enemies and
 *   fears threats less (postureThreat);
 * - fallBack: clearly beaten; the army withdraws to its home edge and stands
 *   there together, rather than scattering;
 * - hold: weaker, and not yet in contact; it stays where it is and waits
 *   (high ground and support still count);
 * - advance: otherwise; it advances as a line.
 */
export type Posture = 'advance' | 'attack' | 'hold' | 'fallBack';

export function armyPosture(view: MatchState, player: PlayerId, enemyInSight: boolean): Posture {
  const own = armyStrength(view, player);
  const theirs = enemyStrength(view, player);
  if (theirs === 0) return 'advance';
  const ratio = own / theirs;
  // Behind on time (issue #66), waiting loses: with the enemy in sight, the
  // army commits instead of holding or falling back.
  const behind = (): boolean => enemyInSight && losingOnTime(view, player);
  if (ratio <= w.fallBackRatio) return 'fallBack';
  if (enemyInSight && ratio >= w.attackRatio) return 'attack';
  const inContact = view.units.some(
    (u) => u.owner === player && u.status === 'steady' && isEngaged(view, u),
  );
  if (ratio < w.holdRatio && !inContact)
    return behind() ? 'attack' : losingOnTime(view, player) ? 'advance' : 'hold';
  return 'advance';
}

/**
 * Whether the player would lose if the match timer ran out now (issue #66),
 * judged as `matchResult` does (HP%, then endurance %) from what the player
 * knows: its own units exactly, and of the enemy the units in sight as fog
 * shows them, units last seen elsewhere as they were seen (counted fresh),
 * and units known to be gone. A weaker army holds only while a time-out would
 * go its way, so if both sides wait, the one behind has to move.
 */
export function losingOnTime(view: MatchState, player: PlayerId): boolean {
  const known = new Set(view.units.map((u) => u.id));
  const other: PlayerId = opponent(player);
  const remembered = (view.lastSeen?.[player] ?? [])
    .filter((s) => !known.has(s.unitId))
    .map((s) => createUnit(s.unitId, other, s.type, s.size, s.position, s.facing));
  const estimate = { ...view, units: [...view.units, ...remembered] };
  const own = strength(estimate, player);
  const theirs = strength(estimate, other);
  // Level on HP%: endurance % decides, as at the real time-out.
  const eps = 1e-9;
  const hpLead = own.hp - theirs.hp;
  if (Math.abs(hpLead) <= eps) return own.endurance - theirs.endurance < -eps;
  return hpLead < -w.holdTimeMargin;
}

/** A unit's fighting worth: its points cost, scaled by the HP and endurance it has left. */
function unitStrength(type: UnitType, size: Unit['size'], hp: number, endurance: number): number {
  const fresh = Math.min(endurance, rules.endurance.max) / rules.endurance.max;
  return unitCost(type, size) * (hp / sizes[size].hp) * fresh;
}

/** The player's own steady units' strength. */
function armyStrength(view: MatchState, player: PlayerId): number {
  return view.units
    .filter((u) => u.owner === player && u.status === 'steady')
    .reduce((sum, u) => sum + unitStrength(u.type, u.size, u.hp, u.endurance), 0);
}

/**
 * The enemy's strength as the player knows it: steady enemies in sight (HP
 * and endurance as fog shows them), plus enemies last seen steady elsewhere,
 * counted fresh.
 */
function enemyStrength(view: MatchState, player: PlayerId): number {
  const inSight = view.units.filter((u) => u.owner !== player && isOnBoard(u));
  const visible = inSight
    .filter((u) => u.status === 'steady')
    .reduce((sum, u) => sum + unitStrength(u.type, u.size, u.hp, u.endurance), 0);
  const remembered = (view.lastSeen?.[player] ?? [])
    .filter((s) => !s.routing && !inSight.some((u) => u.id === s.unitId))
    .reduce(
      (sum, s) => sum + unitStrength(s.type, s.size, sizes[s.size].hp, rules.endurance.max),
      0,
    );
  return visible + remembered;
}

/** The enemy's side of the board (deployment zone and home edge) that `player` cannot see now; all of it if every hex is in sight. */
function searchHexes(view: MatchState, player: PlayerId): Hex[] {
  const other: PlayerId = opponent(player);
  const side = [...deploymentZone(view.map, other), ...homeEdge(view.map, other)].filter((h) =>
    isPassable(view.map, h),
  );
  const inSight = visibleHexes(view, player);
  const hidden = side.filter((h) => !inSight.has(hexKey(h)));
  return hidden.length > 0 ? hidden : side;
}

/**
 * The passable hexes nearest the middle of `hexes`. The middle usually falls
 * between hexes; rounding it to one would pull the army to one side, and to a
 * different side for an army heading north than for one heading south, so
 * every hex about as near as the nearest is kept.
 */
function centreHexes(view: MatchState, hexes: readonly Hex[]): Hex[] {
  const q = hexes.reduce((s, h) => s + h.q, 0) / hexes.length;
  const r = hexes.reduce((s, h) => s + h.r, 0) / hexes.length;
  const distance = (h: Hex): number => {
    const dq = h.q - q;
    const dr = h.r - r;
    return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
  };
  const passable = allHexes(view.map).filter((h) => isPassable(view.map, h));
  const nearest = Math.min(...passable.map(distance));
  return passable.filter((h) => distance(h) <= nearest + 0.5 + 1e-9);
}

/** MP from every hex to the nearest of `goals` for a unit of `type`, ignoring units. */
function costField(view: MatchState, goals: readonly Hex[], type: UnitType): Map<string, number> {
  const dist = new Map<string, number>();
  const open: { h: Hex; d: number }[] = [];
  for (const g of goals) {
    if (cellAt(view.map, g) === null) continue;
    dist.set(hexKey(g), 0);
    open.push({ h: g, d: 0 });
  }
  while (open.length > 0) {
    open.sort((a, b) => a.d - b.d);
    const { h, d } = open.shift()!;
    if (d > (dist.get(hexKey(h)) ?? Infinity)) continue;
    for (const n of neighbors(h)) {
      // Walking from n into h costs what it costs to enter h.
      const c = stepCost(view.map, n, h, type);
      if (c === null || stepCost(view.map, h, n, type) === null) continue;
      const nd = d + c;
      if (nd < (dist.get(hexKey(n)) ?? Infinity)) {
        dist.set(hexKey(n), nd);
        open.push({ h: n, d: nd });
      }
    }
  }
  return dist;
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

export interface Candidate {
  readonly order: Order;
  /** Where the unit ends the turn, if the order runs as planned. */
  readonly end: Hex;
  readonly score: number;
}

function bestCandidate(
  view: MatchState,
  plan: Plan,
  unit: Unit,
  taken: ReadonlyMap<string, string>,
  candidates: Candidate[] = [],
): Candidate {
  const free = (h: Hex): boolean => !taken.has(hexKey(h));
  const add = (order: Order, end: Hex, score: number): void => {
    if (orderProblem(view, plan.player, order) === null) candidates.push({ order, end, score });
  };
  const engaged = isEngaged(view, unit);
  const mp = mpThisTurn(view, unit);

  // Hold: every affordable facing (unless a friend plans to move into its hex).
  const staysFree = free(unit.position);
  for (const facing of FACINGS) {
    if (!staysFree) break;
    const steps = turnSteps(unit.facing, facing);
    if (steps > 0 && turnCost(steps, engaged) > mp) continue;
    const at = { ...unit, facing };
    const order: Order =
      facing === unit.facing
        ? { kind: 'hold', unitId: unit.id }
        : { kind: 'hold', unitId: unit.id, facing };
    add(order, unit.position, rate(view, plan, unit, at, { charged: false }));
  }

  if (engaged) {
    // Back away from a fight that is going badly (GDD → Disengage).
    for (const to of disengageHexes(view, unit)) {
      if (!free(to)) continue;
      const at = { ...unit, position: to };
      const cost = -rules.endurance.events.disengaging;
      const score = rate(view, plan, unit, at, { charged: false }) - lossOfEndurance(unit, cost);
      add({ kind: 'disengage', unitId: unit.id, to }, to, score);
    }
  } else {
    // Moves, with every final facing the unit can still afford.
    for (const reach of movementRange(view, unit).values()) {
      if (!free(reach.hex) || reach.path.slice(1, -1).some((h) => isHolding(taken, h))) continue;
      const charge = units[unit.type].chargeMinHexes;
      const charged = reach.contact && charge !== null && reach.path.length - 1 >= charge;
      for (const facing of FACINGS) {
        const order: Order =
          facing === reach.facing
            ? { kind: 'move', unitId: unit.id, path: reach.path }
            : { kind: 'move', unitId: unit.id, path: reach.path, facing };
        if (facing !== reach.facing) {
          const check = checkMove(view, unit, reach.path, facing);
          if (!check.ok) continue;
        }
        const at = { ...unit, position: reach.hex, facing };
        add(order, reach.hex, rate(view, plan, unit, at, { charged }));
      }
    }
    // Pursue a router it can catch.
    for (const target of plan.enemies.filter((e) => e.status === 'routing')) {
      const path = pursuitPath(view, unit, target);
      if (path === null) continue;
      const end = path[path.length - 1]!;
      if (!free(end)) continue;
      const at = { ...unit, position: end };
      // The router flees first; the chase pays off if the pursuer can close the gap.
      const catches = hexDistance(end, target.position) <= 1 + routMpOf(target);
      const s = shockDamage(view.map, at, target).amount;
      const m = meleeDamage(view.map, at, target).amount;
      const bonus = catches ? w.pursue * Math.min(target.hp, s + m) * w.dealtHp : 0;
      add(
        { kind: 'pursue', unitId: unit.id, target: target.id },
        end,
        rate(view, plan, unit, at, { charged: false }) + bonus,
      );
    }
  }

  // Volleys, from where it stands or after one step.
  if (units[unit.type].volley !== null && unit.ammo >= rules.volley.ammoPerVolley) {
    const starts: { path?: Hex[]; at: Unit }[] = [{ at: unit }];
    if (!engaged) {
      for (const n of neighbors(unit.position)) {
        if (!free(n)) continue;
        const check = checkMove(view, unit, [unit.position, n]);
        if (!check.ok || check.contact) continue;
        starts.push({
          path: [unit.position, n],
          at: { ...unit, position: n, facing: check.facing },
        });
      }
    }
    for (const { path, at } of starts) {
      if (path === undefined && !staysFree) continue;
      const base = rate(view, plan, unit, at, { charged: false, volley: true });
      for (const target of plan.enemies) {
        if (volleyProblem(view, unit, at.position, target.position) !== null) continue;
        const value = volleyValue(view, at, target);
        if (value < w.volleyMinValue) continue;
        const reserve = unit.ammo <= w.ammoReserve ? w.lowAmmoPenalty : 0;
        const order: Order =
          path === undefined
            ? { kind: 'volley', unitId: unit.id, target: target.position }
            : { kind: 'volley', unitId: unit.id, target: target.position, path };
        add(order, at.position, base + value - reserve);
      }
    }
  }

  // Always legal: Hold in place.
  if (candidates.length === 0)
    return { order: { kind: 'hold', unitId: unit.id }, end: unit.position, score: 0 };
  // Equal scores are common on open ground. Picking the first one listed would
  // favour some directions (an army moving north and one moving south list
  // their moves in a different order), so ties go to a hash of the match seed,
  // the unit and the order: deterministic, but with no preferred direction.
  const tieKey = (c: Candidate) => tieBreak(view.rng, unit.id, JSON.stringify(c.order));
  let best = candidates[0]!;
  let bestKey = tieKey(best);
  for (const c of candidates) {
    if (c.score < best.score - TIE) continue;
    const key = tieKey(c);
    if (c.score > best.score + TIE || key < bestKey) {
      best = c;
      bestKey = key;
    }
  }
  return best;
}

/** Scores closer than this count as equal. */
const TIE = 1e-6;

/** A 32-bit FNV-1a hash of the seed and the text: an unbiased, repeatable tie-breaker. */
function tieBreak(seed: number, unitId: string, text: string): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (const ch of `${unitId}|${text}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}

function isHolding(taken: ReadonlyMap<string, string>, h: Hex): boolean {
  return taken.has(hexKey(h));
}

function routMpOf(u: Unit): number {
  return Math.max(rules.rout.minMp, mpOf(u) + rules.rout.mpModifier);
}

// ---------------------------------------------------------------------------
// Rating a position
// ---------------------------------------------------------------------------

/**
 * How good it is for `unit` to end the turn as `at` (its position and facing
 * there). `volley`: the unit shoots this turn, rated separately.
 */
function rate(
  view: MatchState,
  plan: Plan,
  unit: Unit,
  at: Unit,
  how: { readonly charged: boolean; readonly volley?: boolean },
): number {
  // Routers flee before anyone moves (GDD → Resolution phases), so only steady
  // enemies will still be there; chasing a router is the Pursue order's job.
  const adjacent = enemiesAround(view, unit, at.position).filter((e) => e.status === 'steady');
  let score = 0;
  if (adjacent.length > 0) {
    score += fightValue(view, unit, at, adjacent, how.charged);
    // Archers are poor in melee and take extra damage there: they keep out of it.
    if (unit.type === 'archers') score -= w.archersInMelee;
  } else score += opportunity(view, plan, at);
  score -= threat(view, plan, at, adjacent);
  score += progress(plan, unit, at);
  score += support(view, plan, unit, at);
  score += terrainValue(view, unit, at);
  return score;
}

/** Value of `amount` endurance damage to `target`: more when it is close to breaking. */
function enduranceValue(target: Unit, amount: number): number {
  const fresh = Math.min(target.endurance, rules.endurance.max) / rules.endurance.max;
  let v = amount * w.dealtEndurance * (1 + w.finishingBonus * (1 - fresh));
  if (target.status === 'steady' && target.endurance - amount <= rules.rout.atEndurance)
    v += w.routBonus;
  return v;
}

/** Value of a hit landing on `target` with the GDD's endurance/HP split. */
function hitValue(target: Unit, kind: AttackKind, amount: number, arc: Arc): number {
  const after = applyDamage(target, kind, amount, arc);
  const end = target.endurance - after.endurance;
  const hp = target.hp - after.hp;
  return enduranceValue(target, end) + hp * w.dealtHp;
}

/** Cost to us of losing `amount` endurance outright (disengaging). */
function lossOfEndurance(unit: Unit, amount: number): number {
  const worn = 1 - Math.min(unit.endurance, rules.endurance.max) / rules.endurance.max;
  let v = amount * w.takenEndurance * (1 + worn);
  if (unit.endurance - amount <= rules.rout.atEndurance) v += w.ownRoutPenalty;
  return v;
}

/** Cost to us of taking a hit. */
function lossValue(unit: Unit, kind: AttackKind, amount: number, arc: Arc): number {
  const after = applyDamage(unit, kind, amount, arc);
  const end = unit.endurance - after.endurance;
  const hp = unit.hp - after.hp;
  const worn = 1 - Math.min(unit.endurance, rules.endurance.max) / rules.endurance.max;
  let v = end * w.takenEndurance * (1 + worn) + hp * w.takenHp;
  if (after.endurance <= rules.rout.atEndurance) v += w.ownRoutPenalty;
  return v;
}

/** The fight `at` walks into with the enemies next to it. */
function fightValue(
  view: MatchState,
  unit: Unit,
  at: Unit,
  adjacent: readonly Unit[],
  charged: boolean,
): number {
  let value = 0;
  if (charged) {
    // Shock lands on the weakest enemy it meets (src/engine/shock.ts).
    const target = [...adjacent].sort((a, b) => a.endurance - b.endurance)[0]!;
    const d = shockDamage(view.map, at, target);
    value += hitValue(target, 'shock', d.amount, d.arc);
  }
  // It strikes the best enemy in its front arc (a Hold target picks it next turn).
  const inFront = adjacent.filter((e) => arcOf(at.position, at.facing, e.position) === 'front');
  let bestStrike = 0;
  for (const e of inFront) {
    const d = meleeDamage(view.map, at, e);
    bestStrike = Math.max(bestStrike, hitValue(e, 'melee', d.amount, d.arc));
  }
  value += bestStrike;
  // Each steady enemy that has it in its front arc strikes back.
  for (const e of adjacent) {
    if (e.status !== 'steady') continue;
    if (arcOf(e.position, e.facing, at.position) !== 'front') continue;
    const d = meleeDamage(view.map, e, at);
    value -= lossValue(unit, 'melee', d.amount, d.arc);
  }
  return value;
}

/** Enemies that could hit `at` next turn, by the arc they would come from. */
function threat(view: MatchState, plan: Plan, at: Unit, adjacent: readonly Unit[]): number {
  const near = new Set(adjacent.map((e) => e.id));
  const hits: number[] = [];
  for (const e of plan.enemies) {
    if (e.status !== 'steady') continue;
    if (near.has(e.id)) {
      // Next turn it can turn to face us and fight on.
      const m = meleeDamage(view.map, e, at);
      hits.push(lossValue(at, 'melee', m.amount, m.arc));
      continue;
    }
    const d = hexDistance(e.position, at.position);
    // An enemy locked in melee can only step back 1 hex next turn.
    const locked = isEngaged(view, e);
    // Through fog an enemy's ammo is unknown: assume it can still shoot.
    if (units[e.type].volley !== null) {
      const v = volleyDamage(view.map, e, at, false);
      const [min, max] = [units[e.type].volley!.rangeMin, units[e.type].volley!.rangeMax];
      if (d >= min && d <= max + 1) hits.push(lossValue(at, 'volley', v.amount, v.arc));
    }
    const reach = locked ? 1 : mpOf(e) + 1;
    if (d > reach + 1) continue;
    const s = shockDamage(view.map, e, at);
    const m = meleeDamage(view.map, e, at);
    const loss = lossValue(at, 'shock', s.amount, s.arc) + lossValue(at, 'melee', m.amount, m.arc);
    hits.push(loss * (d <= reach ? 1 : w.threatOutOfReach));
  }
  hits.sort((a, b) => b - a);
  return w.postureThreat[plan.posture] * w.threat * ((hits[0] ?? 0) + (hits[1] ?? 0) * 0.5);
}

/** The best attack `at` could make next turn from here. */
function opportunity(view: MatchState, plan: Plan, at: Unit): number {
  let best = 0;
  const shoots = units[at.type].volley !== null && at.ammo > 0;
  for (const e of plan.enemies) {
    if (e.status !== 'steady') continue;
    const d = hexDistance(e.position, at.position);
    if (shoots) {
      if (volleyProblem(view, at, at.position, e.position) === null)
        best = Math.max(best, volleyValue(view, at, e));
      continue;
    }
    if (d > mpOf(at) + 1) continue;
    // Coming at it from this side.
    const s = shockDamage(view.map, at, e);
    const m = meleeDamage(view.map, at, e);
    best = Math.max(
      best,
      hitValue(e, 'shock', s.amount, s.arc) + hitValue(e, 'melee', m.amount, m.arc),
    );
  }
  return w.opportunity * best;
}

function volleyValue(view: MatchState, at: Unit, target: Unit): number {
  const engaged = target.status === 'steady' && isEngaged(view, target);
  const d = volleyDamage(view.map, at, target, engaged);
  return hitValue(target, 'volley', d.amount, d.arc);
}

/** Closer to the objective, without running ahead of the infantry line. */
function progress(plan: Plan, unit: Unit, at: Unit): number {
  // Holding, the army doesn't press forward.
  if (plan.posture === 'hold') return 0;
  const from = plan.distance(unit, unit.position);
  const to = plan.distance(unit, at.position);
  let v = (from - to) * w.progress;
  if (plan.line !== null && unit.type !== 'cavalry') {
    const limit = unit.type === 'archers' ? plan.line + w.archerLineGap : plan.line;
    if (to < limit) v -= (limit - to) * (w.aheadOfLine + w.progress);
  }
  return v;
}

/** Friends beside it cover its flanks; a unit far from any friend is exposed. */
function support(view: MatchState, plan: Plan, unit: Unit, at: Unit): number {
  const friends = view.units.filter(
    (u) => u.owner === plan.player && u.id !== unit.id && u.status === 'steady',
  );
  const where = friends.map((f) => plan.ends.get(f.id) ?? f.position);
  const beside = where.filter((h) => hexDistance(h, at.position) === 1).length;
  const near = where.some((h) => hexDistance(h, at.position) <= 2);
  return Math.min(beside, w.maxSupport) * w.support - (near ? 0 : w.isolation);
}

function terrainValue(view: MatchState, unit: Unit, at: Unit): number {
  const cell = cellAt(view.map, at.position);
  if (cell === null) return 0;
  let v = cell.elevation * w.elevation;
  if (cell.terrain === 'woods') v += unit.type === 'cavalry' ? -w.woodsCover : w.woodsCover;
  return v;
}
