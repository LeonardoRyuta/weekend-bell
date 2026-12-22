import { describe, expect, it } from 'vitest';
import { weekendWindow, nyWall } from './nytime';
import { EARLY_CLOSES, HOLIDAYS } from './calendar';
import * as keeper from '../../../keeper/src/time';

const iso = (d: Date) => d.toISOString();
const ny = (y: number, m: number, d: number, h: number, mi = 0) => iso(nyWall(y, m, d, h, mi));

describe('calendar tables', () => {
  it('match the keeper exactly', () => {
    expect([...HOLIDAYS].sort()).toEqual([...keeper.HOLIDAYS].sort());
    expect([...EARLY_CLOSES].sort()).toEqual([...keeper.EARLY_CLOSES].sort());
  });
});

describe('weekendWindow', () => {
  it('a normal weekend runs Fri 16:00 to Mon 09:30 with a Sunday 18:00 cutoff', () => {
    const w = weekendWindow(new Date(ny(2026, 12, 9, 12)));
    expect(iso(w.fridayClose)).toBe(ny(2026, 12, 11, 16));
    expect(iso(w.mondayBell)).toBe(ny(2026, 12, 14, 9, 30));
    expect(iso(w.sundayCutoff)).toBe(ny(2026, 12, 13, 18));
    expect(w.inWeekend).toBe(false);
  });

  it('Christmas 2026 opens at the Thursday 13:00 early close and reopens Mon 28 Dec', () => {
    const w = weekendWindow(new Date(ny(2026, 12, 22, 12)));
    expect(iso(w.fridayClose)).toBe(ny(2026, 12, 24, 13));
    expect(iso(w.mondayBell)).toBe(ny(2026, 12, 28, 9, 30));
    expect(iso(w.sundayCutoff)).toBe(ny(2026, 12, 27, 18));
    const inside = weekendWindow(new Date(ny(2026, 12, 25, 10)));
    expect(inside.inWeekend).toBe(true);
    expect(iso(inside.fridayClose)).toBe(ny(2026, 12, 24, 13));
  });

  it('New Year 2027 opens Thu 31 Dec 16:00 and reopens Mon 4 Jan', () => {
    const w = weekendWindow(new Date(ny(2026, 12, 29, 12)));
    expect(iso(w.fridayClose)).toBe(ny(2026, 12, 31, 16));
    expect(iso(w.mondayBell)).toBe(ny(2027, 1, 4, 9, 30));
  });

  it('a Friday holiday (Good Friday 2027) opens on Thursday', () => {
    const w = weekendWindow(new Date(ny(2027, 3, 24, 12)));
    expect(iso(w.fridayClose)).toBe(ny(2027, 3, 25, 16));
    expect(iso(w.mondayBell)).toBe(ny(2027, 3, 29, 9, 30));
  });

  it('a Monday holiday (MLK day 2027) reopens on Tuesday with a Monday 18:00 cutoff', () => {
    const w = weekendWindow(new Date(ny(2027, 1, 16, 12)));
    expect(w.inWeekend).toBe(true);
    expect(iso(w.fridayClose)).toBe(ny(2027, 1, 15, 16));
    expect(iso(w.mondayBell)).toBe(ny(2027, 1, 19, 9, 30));
    expect(iso(w.sundayCutoff)).toBe(ny(2027, 1, 18, 18));
  });

  it('a midweek holiday is not a weekend (Thanksgiving 2026 week)', () => {
    const w = weekendWindow(new Date(ny(2026, 11, 24, 12)));
    expect(iso(w.fridayClose)).toBe(ny(2026, 11, 27, 13));
    expect(iso(w.mondayBell)).toBe(ny(2026, 11, 30, 9, 30));
  });

  it('agrees with the keeper schedule for every weekend in 2026 and 2027', () => {
    for (let t = Date.parse('2026-01-05T17:00:00Z'); t < Date.parse('2027-12-20T00:00:00Z'); t += 7 * 86_400_000) {
      const w = weekendWindow(new Date(t));
      const k = keeper.currentWeekend(w.fridayClose.getTime() + 60_000);
      expect(BigInt(w.fridayClose.getTime()) * 1000n - 200_000n).toBe(k.refTsUs);
      expect(BigInt(w.mondayBell.getTime()) * 1000n).toBe(k.openTsUs);
      expect(BigInt(w.sundayCutoff.getTime() / 1000)).toBe(k.closeTs);
    }
  });
});
