import { describe, expect, it } from 'vitest';
import { addDays } from '../src/dates';
import { LEVEL_SCORE } from '../src/levels';
import {
  LUNGWORM_DEVELOPMENT_MIN_C,
  LUNGWORM_HIGH,
  LUNGWORM_MEDIUM,
  LUNGWORM_MIN_WINDOW_DAYS,
  LUNGWORM_WINDOW_DAYS,
  PILOBOLUS_MAX_C,
  PILOBOLUS_MIN_C,
  PILOBOLUS_PEAK_C,
  RAIN_SPLASH_MM,
  SIGNS_LAG_MAX_DAYS,
  SIGNS_LAG_MIN_DAYS,
  dailyDispersal,
  dispersalWindow,
  inLungwormSeason,
  lungwormLevel,
  lungwormRisk,
  pilobolusFactor,
} from '../src/risks/lungwormRisk';
import type { DailyWeather, GroupContext } from '../src/types';
import { day } from './helpers';

const cattleAtGrass: GroupContext = { species: 'cattle' };

/** A run of identical days ending the day before `firstForecastDay`. */
function history(firstForecastDay: string, count: number, overrides: Partial<DailyWeather>) {
  return Array.from({ length: count }, (_, i) =>
    day({ date: addDays(firstForecastDay, -(count - i)), ...overrides }),
  );
}

describe('published parameters (McCarthy et al. 2022)', () => {
  it('keeps the values the model was fitted with', () => {
    expect(LUNGWORM_DEVELOPMENT_MIN_C).toBe(1.4);
    expect(PILOBOLUS_MIN_C).toBe(8.8);
    expect(PILOBOLUS_PEAK_C).toBe(20.0);
    expect(PILOBOLUS_MAX_C).toBe(30.7);
    expect(RAIN_SPLASH_MM).toBe(2);
    expect([SIGNS_LAG_MIN_DAYS, SIGNS_LAG_MAX_DAYS]).toEqual([22, 26]);
  });
});

/*
 * The expected values below were produced by an independent implementation (numpy.interp
 * for the triangle, a convolution for the window) rather than by reading this module's code.
 */
describe('pilobolusFactor', () => {
  it.each([
    [0, 0],
    [8.8, 0],
    [8.9, 0.0089285714],
    [12, 0.2857142857],
    [14.4, 0.5],
    [20.0, 1],
    [25, 0.5327102804],
    [30.7, 0],
    [31, 0],
    [40, 0],
  ])('%s °C → %s', (tempC, want) => {
    expect(pilobolusFactor(tempC)).toBeCloseTo(want, 9);
  });

  it('is symmetric about nothing: the fall from the peak is steeper than the rise', () => {
    // 11.2 °C of rise, 10.7 °C of fall, so equal steps off the peak are not equal factors.
    expect(pilobolusFactor(PILOBOLUS_PEAK_C - 5)).not.toBeCloseTo(
      pilobolusFactor(PILOBOLUS_PEAK_C + 5),
      3,
    );
  });
});

describe('dailyDispersal', () => {
  it.each([
    ['too cold to develop, however wet', 1.0, 10, 0],
    ['just warm enough, wet', 1.4, 10, 0.5],
    ['cool and wet: splash only', 5, 3, 0.5],
    ['warm but under the rain threshold', 20, 1.9, 0],
    ['warm and wet at the Pilobolus peak', 20, 2, 1],
    ['mid-range and wet', 14.4, 5, 0.5],
    ['too hot for Pilobolus, but still splashing', 31, 20, 0.5],
    ['exactly at the Pilobolus minimum, wet', 8.8, 4, 0.5],
  ])('%s', (_name, tempMeanC, precipitationMm, want) => {
    expect(dailyDispersal(day({ tempMeanC, precipitationMm }))).toBeCloseTo(want, 9);
  });

  it('needs rain: a warm dry spell moves nothing onto the grass', () => {
    const dry = Array.from({ length: 10 }, () => day({ tempMeanC: 20, precipitationMm: 0 }));
    expect(dry.map(dailyDispersal)).toEqual(Array(10).fill(0));
  });
});

describe('dispersalWindow', () => {
  it('averages over the days found, not the full window', () => {
    const weather = history('2026-07-29', 4, { tempMeanC: 20, precipitationMm: 5 });
    const w = dispersalWindow(weather, '2026-07-28');
    expect(w.daysFound).toBe(4);
    expect(w.dispersalDays).toBe(4);
    expect(w.index).toBeCloseTo(1, 9);
    expect(w.rainMm).toBeCloseTo(20, 9);
  });

  it('ignores weather older than the window', () => {
    const old = day({ date: '2026-06-01', tempMeanC: 20, precipitationMm: 10 });
    const recent = day({ date: '2026-07-28', tempMeanC: 20, precipitationMm: 10 });
    const w = dispersalWindow([old, recent], '2026-07-28');
    expect(w.daysFound).toBe(1);
  });

  it('includes the window edge and excludes the day before it', () => {
    const end = '2026-07-28';
    const edge = addDays(end, -(LUNGWORM_WINDOW_DAYS - 1));
    const wet = { tempMeanC: 20, precipitationMm: 10 };
    expect(dispersalWindow([day({ date: edge, ...wet })], end).daysFound).toBe(1);
    expect(dispersalWindow([day({ date: addDays(edge, -1), ...wet })], end).daysFound).toBe(0);
  });

  it('reads an empty history as unknown, scoring zero days found', () => {
    expect(dispersalWindow([], '2026-07-28')).toMatchObject({ daysFound: 0, index: 0 });
  });
});

describe('lungwormLevel', () => {
  it.each([
    [0, 'LOW'],
    [LUNGWORM_MEDIUM - 0.001, 'LOW'],
    [LUNGWORM_MEDIUM, 'MEDIUM'],
    [LUNGWORM_HIGH - 0.001, 'MEDIUM'],
    [LUNGWORM_HIGH, 'HIGH'],
    [1, 'HIGH'],
  ])('index %s → %s', (index, level) => {
    expect(lungwormLevel(index)).toBe(level);
  });
});

describe('inLungwormSeason (June–November)', () => {
  it.each([
    ['2026-05-31', false],
    ['2026-06-01', true],
    ['2026-09-15', true],
    ['2026-11-30', true],
    ['2026-12-01', false],
  ])('%s → %s', (date, want) => {
    expect(inLungwormSeason(date)).toBe(want);
  });
});

describe('assess', () => {
  const forecast = [day({ date: '2026-07-28', tempMeanC: 18, precipitationMm: 4 })];

  it('calls a wet, mild four weeks a High loading and names when signs would show', () => {
    const ctx = {
      group: cattleAtGrass,
      history: history('2026-07-28', LUNGWORM_WINDOW_DAYS, { tempMeanC: 18, precipitationMm: 5 }),
    };
    const [result] = lungwormRisk.assess(forecast, ctx);
    expect(result!.level).toBe('HIGH');
    expect(result!.reason).toContain('2026-08-19'); // 22 days on
    expect(result!.reason).toContain('2026-08-23'); // 26 days on
    expect(result!.reason).toMatch(/act now, not then/);
  });

  it('calls a dry four weeks Low and says nothing about coughing', () => {
    const ctx = {
      group: cattleAtGrass,
      history: history('2026-07-28', LUNGWORM_WINDOW_DAYS, { tempMeanC: 22, precipitationMm: 0 }),
    };
    const [result] = lungwormRisk.assess(
      [day({ date: '2026-07-28', tempMeanC: 22, precipitationMm: 0 })],
      ctx,
    );
    expect(result!.level).toBe('LOW');
    expect(result!.reason).not.toMatch(/Coughing/);
  });

  it('says so rather than guessing when there is barely any history', () => {
    // One wet forecast day is not four weeks of loading, so it must not read as High.
    const [result] = lungwormRisk.assess(forecast, { group: cattleAtGrass });
    expect(result!.level).toBe('LOW');
    expect(result!.score).toBe(0);
    expect(result!.reason).toMatch(/Only 1 days.*cannot be said/);
  });

  it('judges once there are enough days, and not before', () => {
    const wet = { tempMeanC: 18, precipitationMm: 5 };
    const atLimit = history('2026-07-28', LUNGWORM_MIN_WINDOW_DAYS - 1, wet);
    const enough = history('2026-07-28', LUNGWORM_MIN_WINDOW_DAYS, wet);
    // The forecast day counts towards the window too, hence the -1 above.
    expect(
      lungwormRisk.assess(forecast, { group: cattleAtGrass, history: atLimit })[0]!.level,
    ).toBe('HIGH');
    expect(
      lungwormRisk.assess(forecast, {
        group: cattleAtGrass,
        history: history('2026-07-28', LUNGWORM_MIN_WINDOW_DAYS - 2, wet),
      })[0]!.reason,
    ).toMatch(/cannot be said/);
    expect(lungwormRisk.assess(forecast, { group: cattleAtGrass, history: enough })[0]!.level).toBe(
      'HIGH',
    );
  });

  it('is Low and says why outside the season', () => {
    const [result] = lungwormRisk.assess(
      [day({ date: '2026-12-25', tempMeanC: 18, precipitationMm: 10 })],
      { group: cattleAtGrass },
    );
    expect(result!.level).toBe('LOW');
    expect(result!.score).toBe(LEVEL_SCORE.LOW);
    expect(result!.reason).toMatch(/Outside the lungworm season/);
  });

  it('notes when the group is housed', () => {
    const ctx = {
      group: { ...cattleAtGrass, housed: true },
      history: history('2026-07-28', LUNGWORM_WINDOW_DAYS, { tempMeanC: 18, precipitationMm: 5 }),
    };
    const [result] = lungwormRisk.assess(forecast, ctx);
    expect(result!.reason).toMatch(/housed: these cattle are not grazing/);
  });

  it('scores 0–100 and rises with wetter weather', () => {
    const level = (precipitationMm: number) =>
      lungwormRisk.assess(forecast, {
        group: cattleAtGrass,
        history: history('2026-07-28', LUNGWORM_WINDOW_DAYS, { tempMeanC: 18, precipitationMm }),
      })[0]!.score;
    expect(level(0)).toBeLessThan(level(5));
    expect(level(5)).toBeLessThanOrEqual(100);
    expect(level(0)).toBeGreaterThanOrEqual(0);
  });
});

describe('appliesTo', () => {
  const inSeason = [day({ date: '2026-07-28' })];

  it('applies to cattle at grass in the season', () => {
    expect(lungwormRisk.appliesTo!({ group: cattleAtGrass }, inSeason)).toBe(true);
  });

  it.each([
    ['sheep', { species: 'sheep' as const }, inSeason],
    ['housed cattle', { species: 'cattle' as const, housed: true }, inSeason],
    ['cattle out of season', cattleAtGrass, [day({ date: '2026-12-25' })]],
  ])('does not apply to %s', (_name, group, days) => {
    expect(lungwormRisk.appliesTo!({ group }, days)).toBe(false);
  });
});

describe('historyRange', () => {
  it('asks for the four weeks before the forecast', () => {
    expect(lungwormRisk.historyRange!('2026-07-01')).toEqual({
      start: '2026-06-03',
      end: '2026-06-30',
    });
  });

  it('asks for nothing in winter, when the season is out of reach', () => {
    // The caller works the range out before it knows whether a module applies, so asking
    // here would fetch four weeks of archive all winter and never use it.
    expect(lungwormRisk.historyRange!('2026-01-10')).toBeNull();
    expect(lungwormRisk.historyRange!('2026-12-25')).toBeNull();
  });

  it('asks once the season is within the forecast, before it starts', () => {
    // 16 days ahead of 2026-05-20 is June, so the history is wanted already.
    expect(lungwormRisk.historyRange!('2026-05-20')).not.toBeNull();
    expect(lungwormRisk.historyRange!('2026-05-01')).toBeNull();
  });
});

describe('checks', () => {
  it('names no products, doses or withdrawal periods (FR-5.1)', () => {
    const all = [...lungwormRisk.checks!.MEDIUM, ...lungwormRisk.checks!.HIGH].join(' ');
    expect(all).not.toMatch(/\bmg\b|\bml\b|withdrawal|ivermectin|moxidectin|eprinomectin/i);
  });
});
