import { describe, expect, it } from 'vitest';
import {
  airSpeedForGroup,
  calfColdStressRisk,
  CALF_MAX_AGE_DAYS,
  coldLevel,
  extraMilk,
  LCT_TABLE,
  lowerCriticalTemp,
  youngestCalfAgeDays,
} from '../src/risks/calfColdStressRisk';
import type { DailyWeather, RiskContext } from '../src/types';

const day = (date: string, over: Partial<DailyWeather> = {}): DailyWeather => ({
  date,
  tempMeanC: 5,
  tempMaxC: 8,
  tempMinC: 2,
  humidityMeanPct: 80,
  precipitationMm: 0,
  ...over,
});

const calving = (
  start: string,
  end: string,
  over: Partial<NonNullable<RiskContext['group']>> = {},
): RiskContext => ({
  group: { species: 'cattle', calvingStart: start, calvingEnd: end, ...over },
});

describe('lowerCriticalTemp against AHDB Table 1', () => {
  /*
   * The four corners AHDB publishes in "Managing calves in cold weather" (citing Webster 1981).
   * These are the published figures, not ours, so the test is a check on the code rather than
   * a restatement of it.
   */
  it.each([
    ['newborn, draught-free', 0, 0.2, LCT_TABLE.newbornStill],
    ['newborn, 2.0 m/s', 0, 2.0, LCT_TABLE.newbornWindy],
    ['1 month, draught-free', 28, 0.2, LCT_TABLE.monthOldStill],
    ['1 month, 2.0 m/s', 28, 2.0, LCT_TABLE.monthOldWindy],
  ])('%s', (_name, age, air, expected) => {
    expect(lowerCriticalTemp(age, air)).toBeCloseTo(expected, 6);
  });

  it('reads the published corners as 9, 17, 0 and 9 °C', () => {
    expect([
      LCT_TABLE.newbornStill,
      LCT_TABLE.newbornWindy,
      LCT_TABLE.monthOldStill,
      LCT_TABLE.monthOldWindy,
    ]).toEqual([9, 17, 0, 9]);
  });

  it('interpolates between the corners', () => {
    // Halfway in age, draught-free: halfway between 9 and 0.
    expect(lowerCriticalTemp(14, 0.2)).toBeCloseTo(4.5, 6);
    // Halfway in air speed, newborn: halfway between 9 and 17.
    expect(lowerCriticalTemp(0, 1.1)).toBeCloseTo(13, 6);
  });

  it('does not extrapolate beyond the published table', () => {
    expect(lowerCriticalTemp(-5, 0.2)).toBeCloseTo(LCT_TABLE.newbornStill, 6);
    expect(lowerCriticalTemp(60, 0.2)).toBeCloseTo(LCT_TABLE.monthOldStill, 6);
    expect(lowerCriticalTemp(0, 0)).toBeCloseTo(LCT_TABLE.newbornStill, 6);
    expect(lowerCriticalTemp(0, 9)).toBeCloseTo(LCT_TABLE.newbornWindy, 6);
  });

  it('a draught costs a newborn more than a month-old calf in absolute terms', () => {
    const newborn = lowerCriticalTemp(0, 2.0) - lowerCriticalTemp(0, 0.2);
    const monthOld = lowerCriticalTemp(28, 2.0) - lowerCriticalTemp(28, 0.2);
    expect(newborn).toBeCloseTo(8, 6);
    expect(monthOld).toBeCloseTo(9, 6);
  });
});

describe('extraMilk against the AHDB feeding table', () => {
  /*
   * Every row of AHDB's published table of extra milk needed to hold 0.75 kg/day of growth.
   * Columns: environmental temperature, then grams of milk replacer for birth-3 weeks and for
   * 3 weeks-weaning, then litres of whole milk for birth-3 weeks and for over 3 weeks.
   * AHDB prints 1.01 l where the arithmetic gives 1.00; see docs/thresholds.md.
   */
  const published: [number, number, number, number, number][] = [
    [20, 0, 0, 0, 0],
    [15, 0, 0, 0, 0],
    [10, 50, 0, 0.33, 0],
    [5, 100, 50, 0.67, 0.33],
    [0, 150, 100, 1.0, 0.67],
    [-5, 200, 150, 1.33, 1.01],
    [-10, 250, 200, 1.67, 1.33],
  ];

  it.each(published)(
    'at %i °C needs %i g (young) and %i g (older) of replacer',
    (tempC, youngG, olderG) => {
      expect(extraMilk(7, tempC).replacerG).toBeCloseTo(youngG, 6);
      expect(extraMilk(28, tempC).replacerG).toBeCloseTo(olderG, 6);
    },
  );

  it.each(published)(
    'at %i °C needs the published litres of whole milk',
    (tempC, _y, _o, youngL, olderL) => {
      expect(extraMilk(7, tempC).wholeMilkL).toBeCloseTo(youngL, 2);
      // AHDB's 1.01 at -5 °C is a rounding slip in the source; everything else matches to 2 dp.
      expect(extraMilk(28, tempC).wholeMilkL).toBeCloseTo(olderL, tempC === -5 ? 1 : 2);
    },
  );

  it('switches base temperature at three weeks', () => {
    expect(extraMilk(20, 12).replacerG).toBeGreaterThan(0);
    expect(extraMilk(21, 12).replacerG).toBe(0);
  });

  it('never asks for less than nothing', () => {
    expect(extraMilk(0, 30).replacerG).toBe(0);
    expect(extraMilk(0, 30).wholeMilkL).toBe(0);
  });
});

describe('coldLevel', () => {
  it('is LOW at or above the LCT', () => {
    expect(coldLevel(0)).toBe('LOW');
    expect(coldLevel(-3)).toBe('LOW');
  });
  it('is MEDIUM just below it', () => {
    expect(coldLevel(0.1)).toBe('MEDIUM');
    expect(coldLevel(4.9)).toBe('MEDIUM');
  });
  it('is HIGH 5 °C below it', () => {
    expect(coldLevel(5)).toBe('HIGH');
    expect(coldLevel(20)).toBe('HIGH');
  });
});

describe('youngestCalfAgeDays', () => {
  it('is null without calving dates', () => {
    expect(youngestCalfAgeDays({ group: { species: 'cattle' } }, '2026-02-01')).toBeNull();
    expect(youngestCalfAgeDays({}, '2026-02-01')).toBeNull();
  });
  it('is null before calving starts', () => {
    expect(youngestCalfAgeDays(calving('2026-02-01', '2026-02-20'), '2026-01-20')).toBeNull();
  });
  it('is 0 while calving is still going on', () => {
    expect(youngestCalfAgeDays(calving('2026-02-01', '2026-02-20'), '2026-02-10')).toBe(0);
    expect(youngestCalfAgeDays(calving('2026-02-01', '2026-02-20'), '2026-02-20')).toBe(0);
  });
  it('counts from the last calving once it is over', () => {
    expect(youngestCalfAgeDays(calving('2026-02-01', '2026-02-20'), '2026-02-27')).toBe(7);
  });
});

describe('airSpeedForGroup', () => {
  it('assumes draught-free indoors whatever the wind outside', () => {
    expect(
      airSpeedForGroup(
        calving('2026-02-01', '2026-02-20', { housed: true }),
        day('2026-02-05', { windSpeedMeanMs: 12 }),
      ),
    ).toBe(0.2);
  });
  it('uses the forecast wind outdoors', () => {
    expect(
      airSpeedForGroup(
        calving('2026-02-01', '2026-02-20'),
        day('2026-02-05', { windSpeedMeanMs: 1.0 }),
      ),
    ).toBe(1.0);
  });
  it('clamps to the range the table covers', () => {
    const ctx = calving('2026-02-01', '2026-02-20');
    expect(airSpeedForGroup(ctx, day('2026-02-05', { windSpeedMeanMs: 20 }))).toBe(2.0);
    expect(airSpeedForGroup(ctx, day('2026-02-05', { windSpeedMeanMs: 0 }))).toBe(0.2);
  });
  it('falls back to draught-free when there is no wind data', () => {
    expect(airSpeedForGroup(calving('2026-02-01', '2026-02-20'), day('2026-02-05'))).toBe(0.2);
  });
});

describe('calfColdStressRisk.assess', () => {
  it('is LOW and explains itself when the group has no calving dates', () => {
    const [r] = calfColdStressRisk.assess([day('2026-02-05')], { group: { species: 'cattle' } });
    expect(r!.level).toBe('LOW');
    expect(r!.reason).toMatch(/No calving dates/);
  });

  it('is LOW once the youngest calves are over a month old', () => {
    const [r] = calfColdStressRisk.assess(
      [day('2026-04-01', { tempMinC: -5 })],
      calving('2026-02-01', '2026-02-20'),
    );
    expect(r!.level).toBe('LOW');
    expect(r!.reason).toMatch(/over a month old/);
  });

  it('calls a frosty night with newborns indoors HIGH', () => {
    // Housed newborn: LCT 9 °C. A -1 °C night is 10 °C below it.
    const [r] = calfColdStressRisk.assess(
      [day('2026-02-10', { tempMinC: -1, tempMeanC: 1 })],
      calving('2026-02-01', '2026-02-20', { housed: true }),
    );
    expect(r!.level).toBe('HIGH');
    expect(r!.reason).toMatch(/newborn calves/);
    expect(r!.reason).toMatch(/draught-free/);
    expect(r!.score).toBe(100);
  });

  it('gives the feeding figure once the calf is below its LCT', () => {
    // Newborn housed, mean 0 °C: (15 - 0) / 5 = 3 steps = 150 g.
    const [r] = calfColdStressRisk.assess(
      [day('2026-02-10', { tempMinC: 0, tempMeanC: 0 })],
      calving('2026-02-01', '2026-02-20', { housed: true }),
    );
    expect(r!.reason).toMatch(/150 g more milk replacer/);
    expect(r!.reason).toMatch(/1\.00 l of whole milk/);
  });

  it('leaves the feeding figure out when the calf is warm enough', () => {
    const [r] = calfColdStressRisk.assess(
      [day('2026-02-10', { tempMinC: 14, tempMeanC: 15 })],
      calving('2026-02-01', '2026-02-20', { housed: true }),
    );
    expect(r!.level).toBe('LOW');
    expect(r!.reason).not.toMatch(/milk replacer/);
  });

  it('makes the same night worse outdoors in a wind', () => {
    const d = day('2026-02-10', { tempMinC: 5, tempMeanC: 6, windSpeedMeanMs: 2 });
    const [indoors] = calfColdStressRisk.assess(
      [d],
      calving('2026-02-01', '2026-02-20', { housed: true }),
    );
    const [outdoors] = calfColdStressRisk.assess([d], calving('2026-02-01', '2026-02-20'));
    expect(indoors!.level).toBe('MEDIUM');
    expect(outdoors!.level).toBe('HIGH');
    expect(outdoors!.score).toBeGreaterThan(indoors!.score);
  });

  it('returns one result per day', () => {
    const days = [day('2026-02-10'), day('2026-02-11'), day('2026-02-12')];
    expect(calfColdStressRisk.assess(days, calving('2026-02-01', '2026-02-20'))).toHaveLength(3);
  });
});

describe('calfColdStressRisk.appliesTo', () => {
  const days = [day('2026-02-10'), day('2026-02-16')];

  it('applies to cattle calving in the window', () => {
    expect(calfColdStressRisk.appliesTo!(calving('2026-02-01', '2026-02-20'), days)).toBe(true);
  });
  it('still applies for the month after calving ends', () => {
    expect(calfColdStressRisk.appliesTo!(calving('2026-01-01', '2026-01-20'), days)).toBe(true);
  });
  it('stops once those calves are over a month old', () => {
    expect(calfColdStressRisk.appliesTo!(calving('2025-11-01', '2025-12-01'), days)).toBe(false);
  });
  it('does not apply before calving starts', () => {
    expect(calfColdStressRisk.appliesTo!(calving('2026-06-01', '2026-06-20'), days)).toBe(false);
  });
  it('does not apply to sheep or to cattle without calving dates', () => {
    expect(
      calfColdStressRisk.appliesTo!(
        { group: { species: 'sheep', calvingStart: '2026-02-01', calvingEnd: '2026-02-20' } },
        days,
      ),
    ).toBe(false);
    expect(calfColdStressRisk.appliesTo!({ group: { species: 'cattle' } }, days)).toBe(false);
  });
  it('does not apply with no days', () => {
    expect(calfColdStressRisk.appliesTo!(calving('2026-02-01', '2026-02-20'), [])).toBe(false);
  });
});

describe('the month the table covers', () => {
  it('matches AHDB reading "1 month" as 28 days', () => {
    expect(CALF_MAX_AGE_DAYS).toBe(28);
  });
});
