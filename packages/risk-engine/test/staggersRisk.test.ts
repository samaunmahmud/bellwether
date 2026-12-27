import { describe, expect, it } from 'vitest';

import { addDays } from '../src/dates';
import {
  FLUSH_MIN_DAYS,
  FLUSH_RAIN_MM,
  SWARD_LAG_DAYS,
  FLUSH_WINDOW_DAYS,
  flushScore,
  grazingWeather,
  isFlush,
  isSuppressed,
  staggersLevel,
  staggersRisk,
  suppressionCount,
  swardWindow,
} from '../src/risks/staggersRisk';
import type { DailyWeather, GroupContext } from '../src/types';
import { day } from './helpers';

const START = '2026-04-20';

/** A run of days ending the day before START: the fortnight the sward window looks at. */
function history(overrides: Partial<DailyWeather> = {}): DailyWeather[] {
  return Array.from({ length: FLUSH_WINDOW_DAYS }, (_, i) =>
    day({ date: addDays(START, -FLUSH_WINDOW_DAYS + i), tempMeanC: 11, ...overrides }),
  );
}

/** A fortnight of growing, wet weather: rain spread over the window to exceed FLUSH_RAIN_MM. */
const LUSH = history({ precipitationMm: FLUSH_RAIN_MM / FLUSH_WINDOW_DAYS + 0.5 });
/** A fortnight too cold for grass to grow, and dry. */
const BARE = history({ tempMeanC: 2, precipitationMm: 0 });

const group = (overrides: Partial<GroupContext> = {}): GroupContext => ({
  species: 'cattle',
  livestockClass: 'BEEF_CATTLE',
  ...overrides,
});

const grazingDay = day({ date: START, tempMeanC: 14, precipitationMm: 0, windSpeedMeanMs: 2 });
const badDay = day({ date: START, tempMeanC: 7, precipitationMm: 9, windSpeedMeanMs: 9 });

describe('sward window', () => {
  it('counts growing days and totals the rain over the fortnight', () => {
    // The window is the day itself and the 13 before it, so the oldest LUSH day drops out.
    const w = swardWindow(START, [...LUSH, grazingDay]);
    expect(w.daysSeen).toBe(FLUSH_WINDOW_DAYS);
    expect(w.growingDays).toBe(FLUSH_WINDOW_DAYS);
    expect(w.rainMm).toBeCloseTo((FLUSH_RAIN_MM / FLUSH_WINDOW_DAYS + 0.5) * 13, 6);
  });

  it('only looks back, never forward', () => {
    const future = day({ date: addDays(START, 3), tempMeanC: 20, precipitationMm: 50 });
    const w = swardWindow(START, [grazingDay, future]);
    expect(w.daysSeen).toBe(1);
    expect(w.rainMm).toBe(0);
  });

  it('ignores days beyond its reach', () => {
    const old = day({ date: addDays(START, -(FLUSH_WINDOW_DAYS + SWARD_LAG_DAYS)) });
    expect(swardWindow(START, [old, grazingDay]).daysSeen).toBe(1);
  });

  it('keeps only the most recent fortnight when more days are in reach', () => {
    const extra = day({ date: addDays(START, -FLUSH_WINDOW_DAYS), precipitationMm: 99 });
    const w = swardWindow(START, [extra, ...LUSH, grazingDay]);
    expect(w.daysSeen).toBe(FLUSH_WINDOW_DAYS);
    expect(w.rainMm).toBeLessThan(99);
  });

  it('still judges the sward when the archive lags behind the day', () => {
    // The archive can end 11 days before the day being judged; a strict fortnight would
    // then see almost nothing, so the window reaches further back.
    const lagged = LUSH.map((d) => ({ ...d, date: addDays(d.date, -SWARD_LAG_DAYS) }));
    const w = swardWindow(START, lagged);
    // 13, not 14: shifted back, the oldest of those days falls outside the reach.
    expect(w.daysSeen).toBe(FLUSH_WINDOW_DAYS - 1);
    expect(isFlush(w)).toBe(true);

    const [risk] = staggersRisk.assess([grazingDay], { group: group(), history: lagged });
    expect(risk!.level).toBe('MEDIUM');
    expect(risk!.reason).toContain('Sward lush and wet');
  });

  it('treats negative rainfall as none', () => {
    expect(swardWindow(START, [day({ date: START, precipitationMm: -5 })]).rainMm).toBe(0);
  });

  it('prefers the soil reading and says when there was none', () => {
    const soil = day({ date: START, tempMeanC: 20, soilTempMeanC: 3 });
    const w = swardWindow(START, [soil]);
    expect(w.growingDays).toBe(0);
    expect(w.airOnly).toBe(false);
    expect(swardWindow(START, [day({ date: START })]).airOnly).toBe(true);
  });
});

describe('flush', () => {
  it('needs both growth and moisture', () => {
    const wet = swardWindow(addDays(START, -1), LUSH);
    expect(isFlush(wet)).toBe(true);
    expect(isFlush(swardWindow(addDays(START, -1), BARE))).toBe(false);
    const dryButGrowing = history({ precipitationMm: 0 });
    expect(isFlush(swardWindow(addDays(START, -1), dryButGrowing))).toBe(false);
  });

  it('scores nothing when the window is empty', () => {
    const empty = swardWindow(START, []);
    expect(empty.daysSeen).toBe(0);
    expect(flushScore(empty)).toBe(0);
    expect(isFlush(empty)).toBe(false);
  });

  it('will not call a sward lush on fewer than a week of weather', () => {
    // One very wet growing day on its own would otherwise look like a lush fortnight.
    const oneDay = swardWindow(START, [day({ date: START, tempMeanC: 12, precipitationMm: 40 })]);
    expect(oneDay.daysSeen).toBeLessThan(FLUSH_MIN_DAYS);
    expect(isFlush(oneDay)).toBe(false);
    expect(flushScore(oneDay)).toBe(0);
  });

  it('caps the moisture part of the score at the threshold', () => {
    const soaked = history({ precipitationMm: 40 });
    expect(flushScore(swardWindow(addDays(START, -1), soaked))).toBe(1);
  });
});

describe('grazing weather', () => {
  it('reads cold, wet and windy from the day', () => {
    const w = grazingWeather(badDay);
    expect(w).toMatchObject({ cold: true, wet: true, windy: true, windUnknown: false });
    expect(suppressionCount(w)).toBe(3);
    expect(isSuppressed(w)).toBe(true);
  });

  it('cannot judge wind when there is no reading', () => {
    const w = grazingWeather(day({ tempMeanC: 7, precipitationMm: 0 }));
    expect(w.windUnknown).toBe(true);
    expect(w.windy).toBe(false);
    expect(isSuppressed(w)).toBe(false);
  });

  it('needs two of the three', () => {
    const coldOnly = grazingWeather(day({ tempMeanC: 7, windSpeedMeanMs: 1 }));
    expect(suppressionCount(coldOnly)).toBe(1);
    expect(isSuppressed(coldOnly)).toBe(false);
  });
});

describe('levels', () => {
  it('is High only when a lush sward meets weather that stops grazing', () => {
    expect(staggersLevel(true, true)).toBe('HIGH');
    expect(staggersLevel(true, false)).toBe('MEDIUM');
    expect(staggersLevel(false, true)).toBe('MEDIUM');
    expect(staggersLevel(false, false)).toBe('LOW');
  });
});

describe('staggersRisk.assess', () => {
  it('gives High, and says why, when both come together', () => {
    const [risk] = staggersRisk.assess([badDay], { group: group(), history: LUSH });
    expect(risk!.level).toBe('HIGH');
    expect(risk!.score).toBeGreaterThanOrEqual(67);
    expect(risk!.reason).toContain('Sward lush and wet');
    expect(risk!.reason).toContain('cold and wet and windy today');
    expect(risk!.reason).toContain('magnesium');
  });

  it('gives Low on a fair day after a bare fortnight', () => {
    const [risk] = staggersRisk.assess([grazingDay], { group: group(), history: BARE });
    expect(risk!.level).toBe('LOW');
    expect(risk!.score).toBeLessThanOrEqual(33);
    expect(risk!.reason).toContain('Sward not in flush');
    expect(risk!.reason).toContain('fair for grazing today');
  });

  it('gives Medium when only the sward is lush', () => {
    const [risk] = staggersRisk.assess([grazingDay], { group: group(), history: LUSH });
    expect(risk!.level).toBe('MEDIUM');
    expect(risk!.score).toBeGreaterThanOrEqual(34);
    expect(risk!.score).toBeLessThanOrEqual(66);
  });

  it('gives Medium when only the weather keeps them off the grass', () => {
    const [risk] = staggersRisk.assess([badDay], { group: group(), history: BARE });
    expect(risk!.level).toBe('MEDIUM');
  });

  it('works with no history at all, and says the sward is unknown', () => {
    const nextDay = day({ ...grazingDay, date: addDays(START, 1) });
    const risks = staggersRisk.assess([badDay, nextDay]);
    expect(risks).toHaveLength(2);
    expect(risks[0]!.level).toBe('MEDIUM');
    expect(risks[0]!.reason).toContain('Sward unknown: only 1 day of weather');
    expect(risks[1]!.reason).toContain('Sward unknown: only 2 days of weather');
  });

  it('says when the reading came from air temperature', () => {
    const [risk] = staggersRisk.assess([grazingDay], { history: LUSH });
    expect(risk!.reason).toContain('(air)');
    const withSoil = LUSH.map((d) => ({ ...d, soilTempMeanC: 11 }));
    const [soilRisk] = staggersRisk.assess([grazingDay], { history: withSoil });
    expect(soilRisk!.reason).toContain('(soil)');
  });

  it('notes a housed group', () => {
    const [risk] = staggersRisk.assess([badDay], { group: group({ housed: true }), history: LUSH });
    expect(risk!.reason).toContain('housed');
  });

  it('says there is no wind data when the day has none', () => {
    const noWind = day({ date: START, tempMeanC: 7, precipitationMm: 9 });
    const [risk] = staggersRisk.assess([noWind], { history: LUSH });
    expect(risk!.reason).toContain('no wind data');
  });

  it('judges each day on its own, carrying nothing over', () => {
    const next = day({
      date: addDays(START, 1),
      tempMeanC: 14,
      precipitationMm: 0,
      windSpeedMeanMs: 1,
    });
    const risks = staggersRisk.assess([badDay, next], { group: group(), history: LUSH });
    expect(risks[0]!.level).toBe('HIGH');
    expect(risks[1]!.level).toBe('MEDIUM');
  });
});

describe('staggersRisk.appliesTo', () => {
  const days = [grazingDay];

  it('applies to grazing adult cattle and sheep', () => {
    for (const [species, livestockClass] of [
      ['cattle', 'DAIRY_COWS'],
      ['cattle', 'BEEF_CATTLE'],
      ['sheep', 'EWES'],
    ] as const) {
      expect(staggersRisk.appliesTo!({ group: group({ species, livestockClass }) }, days)).toBe(
        true,
      );
    }
  });

  it('does not apply to young stock, rams or a group with no class', () => {
    for (const livestockClass of ['LAMBS', 'CALVES', 'RAMS', undefined]) {
      expect(staggersRisk.appliesTo!({ group: group({ livestockClass }) }, days)).toBe(false);
    }
  });

  it('does not apply without a group', () => {
    expect(staggersRisk.appliesTo!({}, days)).toBe(false);
  });

  it('does not apply to a species it does not know', () => {
    const odd = { species: 'goat' as unknown as GroupContext['species'], livestockClass: 'EWES' };
    expect(staggersRisk.appliesTo!({ group: odd }, days)).toBe(false);
  });
});

describe('staggersRisk.historyRange', () => {
  it('asks for the fortnight before the forecast', () => {
    expect(staggersRisk.historyRange!(START)).toEqual({
      start: addDays(START, -(FLUSH_WINDOW_DAYS - 1 + SWARD_LAG_DAYS)),
      end: addDays(START, -1),
    });
  });
});
