import { describe, expect, it } from 'vitest';
import { defaultArmy } from '../engine/army';
import { MAPS } from './maps';
import {
  addUnit,
  chooseMap,
  confirmArmy,
  confirmProblems,
  generalSummary,
  handOverDone,
  newPrep,
  pickGeneral,
  pickSize,
  pickType,
  pointsLeft,
  removeSelected,
  selectUnit,
  useDefaultArmy,
} from './prep';

const map = MAPS[0]!;
const building = () => chooseMap(newPrep(), map);

describe('prep screen (issue #7)', () => {
  it('starts on map selection, then Blue builds', () => {
    expect(newPrep().step).toEqual({ kind: 'map' });
    expect(building().step).toEqual({ kind: 'build', player: 'A' });
    expect(pointsLeft(building())).toBe(1000);
  });

  it("accepts the map's default army in one tap; it costs 960", () => {
    const p = useDefaultArmy(building());
    expect(p.draft.units).toHaveLength(9);
    expect(pointsLeft(p)).toBe(40);
    expect(confirmProblems(p)).toEqual(['Pick a general']);
    expect(confirmProblems(pickGeneral(p, 'marksman'))).toEqual([]);
  });

  it('adds units with the picked type and size, and edits or removes a selected one', () => {
    let p = addUnit(pickSize(pickType(building(), 'cavalry'), 'large'));
    expect(p.draft.units).toEqual([{ type: 'cavalry', size: 'large' }]);
    expect(pointsLeft(p)).toBe(760);
    p = pickSize(selectUnit(p, 0), 'small');
    expect(p.draft.units).toEqual([{ type: 'cavalry', size: 'small' }]);
    p = removeSelected(p);
    expect(p.draft.units).toEqual([]);
    expect(confirmProblems(p)).toContain('Add at least one unit');
  });

  it('stops at 10 units and says when the army is over budget', () => {
    let p = pickType(building(), 'cavalry');
    for (let i = 0; i < 12; i++) p = addUnit(p);
    expect(p.draft.units).toHaveLength(10);
    expect(confirmProblems(pickGeneral(p, 'vanguard'))).toEqual(['Over budget by 600 points']);
  });

  it("Blue confirms, hands over, and Red starts from an empty roster without Blue's army", () => {
    let p = confirmArmy(pickGeneral(useDefaultArmy(building()), 'vanguard'));
    expect(p.step).toEqual({ kind: 'handover', to: 'B' });
    p = handOverDone(p);
    expect(p.step).toEqual({ kind: 'build', player: 'B' });
    expect(p.draft).toEqual({ units: [], general: null });
    p = confirmArmy(pickGeneral(addUnit(p), 'bulwark'));
    expect(p.step).toEqual({ kind: 'done' });
    expect(p.armies.A!.general).toBe('vanguard');
    expect(p.armies.B).toEqual({
      units: [{ type: 'infantry', size: 'medium' }],
      general: 'bulwark',
    });
  });

  it('against the AI, Blue confirms and the prep is done: Red gets the default army and its general', () => {
    const ai = { player: 'B' as const, general: 'marksman' as const };
    const p = confirmArmy(pickGeneral(useDefaultArmy(chooseMap(newPrep(ai), map)), 'vanguard'));
    expect(p.step).toEqual({ kind: 'done' });
    expect(p.armies.A!.general).toBe('vanguard');
    expect(p.armies.B).toEqual({ units: defaultArmy(map, 'B').units, general: 'marksman' });
  });

  it('Confirm does nothing while the army has problems', () => {
    const p = building();
    expect(confirmArmy(p)).toBe(p);
  });
});

describe('general summaries come from the data', () => {
  it('describes each starter general', () => {
    expect(generalSummary('vanguard')).toBe('Shock +15% · cavalry start at 120 endurance');
    expect(generalSummary('bulwark')).toBe('Infantry front cover 40% · rest +3 endurance');
    expect(generalSummary('marksman')).toBe('Archers +1 range · +2 ammo');
  });
});
