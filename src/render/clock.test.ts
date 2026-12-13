import { describe, expect, it } from 'vitest';
import { formatTime, newClock, setPaused, startTurnTimer, tick } from './clock';
import type { Phase } from './hotseat';

const blue: Phase = { kind: 'planning', player: 'A' };
const handover: Phase = { kind: 'handover', to: 'B' };
const deploy: Phase = { kind: 'deploy', player: 'A' };

describe('match timers (GDD: Timers & win conditions)', () => {
  it('start at 1:30 per turn, 10:00 per player, 25:00 per match', () => {
    const c = newClock();
    expect(formatTime(c.turn)).toBe('1:30');
    expect(formatTime(c.player.A)).toBe('10:00');
    expect(formatTime(c.match)).toBe('25:00');
  });

  it('a planning player spends their turn and player timer; the match timer always runs', () => {
    const { clock } = tick(newClock(), blue, 10_000);
    expect(clock.turn).toBe(80_000);
    expect(clock.player).toEqual({ A: 590_000, B: 600_000 });
    expect(clock.match).toBe(1_490_000);
  });

  it('only the match timer counts during deployment, hand-overs and replays', () => {
    for (const phase of [deploy, handover]) {
      const { clock } = tick(newClock(), phase, 10_000);
      expect(clock.match).toBe(1_490_000);
      expect(clock.player).toEqual({ A: 600_000, B: 600_000 });
      expect(clock.turn).toBe(90_000);
    }
  });

  it('a new planning phase gets a fresh 1:30', () => {
    const { clock } = tick(newClock(), blue, 60_000);
    expect(startTurnTimer(clock).turn).toBe(90_000);
    expect(startTurnTimer(clock).player.A).toBe(540_000);
  });

  it('orders are due when the turn timer runs out', () => {
    const { clock, expired } = tick(newClock(), blue, 90_000);
    expect(clock.turn).toBe(0);
    expect(expired).toEqual({ ordersDue: true, playerUp: null, matchUp: false });
  });

  it('a player timer running out makes orders due and reports the player once', () => {
    const low = { ...newClock(), player: { A: 500, B: 600_000 } };
    const first = tick(low, blue, 1000);
    expect(first.expired).toEqual({ ordersDue: true, playerUp: 'A', matchUp: false });
    expect(tick(first.clock, blue, 1000).expired.playerUp).toBeNull();
  });

  it('the match timer reports running out once', () => {
    const low = { ...newClock(), match: 500 };
    const first = tick(low, handover, 1000);
    expect(first.expired.matchUp).toBe(true);
    expect(first.clock.match).toBe(0);
    expect(tick(first.clock, handover, 1000).expired.matchUp).toBe(false);
  });

  it('pause stops every timer (Nathan, 2026-12-13)', () => {
    const paused = setPaused(newClock(), true);
    expect(tick(paused, blue, 60_000).clock).toBe(paused);
    const resumed = tick(setPaused(paused, false), blue, 1000).clock;
    expect(resumed.turn).toBe(89_000);
  });

  it('nothing counts once the match is over, or with timers off', () => {
    const ended: Phase = { kind: 'ended', result: { winner: 'A', reason: 'decisive' } };
    const c = newClock();
    expect(tick(c, ended, 1000).clock).toBe(c);
    const off = newClock(false);
    expect(tick(off, blue, 1_000_000).clock).toBe(off);
  });

  it('shows whole seconds, rounded up', () => {
    expect(formatTime(89_001)).toBe('1:30');
    expect(formatTime(7_000)).toBe('0:07');
    expect(formatTime(1)).toBe('0:01');
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(-5)).toBe('0:00');
  });
});
