import { describe, expect, it } from 'vitest';
import {
  bestSilageWindow,
  DEFAULT_MOW_HOUR,
  DM_TARGET,
  DRYING_END_HOUR,
  DRYING_START_HOUR,
  dryMatterAfterLoss,
  et0ShareOfHour,
  hourlySlots,
  LOSS_PORES_CLOSED_L_PER_TONNE_HOUR,
  LOSS_PORES_OPEN_L_PER_TONNE_HOUR,
  MAX_WILT_HOURS,
  plantCeilingMm,
  PORES_OPEN_HOURS,
  RAIN_RETENTION,
  silageWindows,
  SWATH_FACTOR,
  waterToRemoveMm,
  WET_GROUND_LOOKBACK_DAYS,
  WET_GROUND_RAIN_MM,
  type SilageCrop,
  type SilageCutOptions,
  type SwathTreatment,
} from '../src/planners/silageWindow';
import { addDays } from '../src/dates';
import type { DailyWeather, HourlyWeather } from '../src/types';
import { day } from './helpers';

/** A run of forecast days from 2026-06-01, each with the same ET0 and rainfall. */
function forecast(count: number, each: Partial<DailyWeather> = {}): DailyWeather[] {
  return Array.from({ length: count }, (_, i) =>
    day({ date: addDays('2026-06-01', i), et0Mm: 4, precipitationMm: 0, ...each }),
  );
}

/** A forecast with a single shower of `mm` in one hour, and dry hours either side. */
function withShower(days: DailyWeather[], dayIndex: number, hour: number, mm: number) {
  const out = days.map((d) => ({ ...d, precipitationMm: 0, hours: hoursOf(d.date, 0) }));
  out[dayIndex]!.hours[hour]!.precipitationMm = mm;
  out[dayIndex]!.precipitationMm = mm;
  return out;
}

const hoursOf = (date: string, rainMm: number): HourlyWeather[] =>
  Array.from({ length: 24 }, (_, hour) => ({
    time: `${date}T${String(hour).padStart(2, '0')}:00`,
    tempC: 16,
    humidityPct: 65,
    windSpeedMs: 3,
    precipitationMm: rainMm,
  }));

const clamp: SilageCutOptions = {
  crop: 'CLAMP',
  swath: 'SPREAD',
  startingDryMatterPct: 18,
  freshYieldTPerHa: 25,
};

describe('the sourced constants', () => {
  it('keeps the dry matter bands AHDB and BRP Manual 5 give', () => {
    expect(DM_TARGET.CLAMP).toEqual({ min: 28, max: 32 });
    expect(DM_TARGET.BALE).toEqual({ min: 35, max: 45 });
  });

  it('keeps the maximum wilt BRP and Farmers Weekly give', () => {
    expect(MAX_WILT_HOURS).toEqual({ CLAMP: 24, BALE: 48 });
  });

  it("keeps Farmers Weekly's litres per tonne per hour", () => {
    expect(PORES_OPEN_HOURS).toBe(2);
    expect(LOSS_PORES_OPEN_L_PER_TONNE_HOUR).toBe(100);
    expect(LOSS_PORES_CLOSED_L_PER_TONNE_HOUR).toBe(20);
  });

  it('dries a spread swath faster than a row, and lets a row hold more rain', () => {
    expect(SWATH_FACTOR.SPREAD).toBeGreaterThan(SWATH_FACTOR.ROW);
    expect(RAIN_RETENTION.ROW).toBeGreaterThan(RAIN_RETENTION.SPREAD);
  });
});

describe('waterToRemoveMm', () => {
  // Checked against mass bookkeeping: a square metre of 25 t/ha at 18% DM carries 2.5 kg of
  // crop, 0.45 kg of it dry matter. At 28% that dry matter sits in 0.45/0.28 = 1.607 kg, so
  // 2.5 - 1.607 = 0.893 kg of water, and 1 kg/m² of water is 1 mm.
  it('matches the figure worked out from the masses', () => {
    expect(waterToRemoveMm(25, 18, 28)).toBeCloseTo(0.8929, 4);
    expect(waterToRemoveMm(25, 18, 35)).toBeCloseTo(1.2143, 4);
  });

  it('agrees with mass bookkeeping over a range of crops', () => {
    for (const yieldT of [12, 18, 25, 33.3]) {
      for (const from of [14, 18, 22, 29]) {
        for (const to of [28, 32, 35, 45]) {
          if (to <= from) continue; // already at target: covered by its own test
          const freshKgPerM2 = yieldT * 0.1;
          const dryKgPerM2 = (freshKgPerM2 * from) / 100;
          const expected = freshKgPerM2 - dryKgPerM2 / (to / 100);
          expect(waterToRemoveMm(yieldT, from, to)).toBeCloseTo(expected, 10);
        }
      }
    }
  });

  it('is zero when the crop is already at or above the target', () => {
    expect(waterToRemoveMm(25, 30, 28)).toBe(0);
    expect(waterToRemoveMm(25, 28, 28)).toBe(0);
  });

  it('scales with the yield: twice the crop, twice the water', () => {
    expect(waterToRemoveMm(50, 18, 28)).toBeCloseTo(2 * waterToRemoveMm(25, 18, 28), 10);
  });

  it('rejects dry matter outside 0–100%', () => {
    expect(() => waterToRemoveMm(25, 0, 28)).toThrow(RangeError);
    expect(() => waterToRemoveMm(25, 18, 101)).toThrow(RangeError);
  });
});

describe('dryMatterAfterLoss', () => {
  it('is the inverse of waterToRemoveMm', () => {
    for (const to of [28, 32, 35, 45]) {
      const removed = waterToRemoveMm(25, 18, to);
      expect(dryMatterAfterLoss(25, 18, removed)).toBeCloseTo(to, 8);
    }
  });

  it('leaves the crop where it was when nothing has dried off', () => {
    expect(dryMatterAfterLoss(25, 18, 0)).toBeCloseTo(18, 10);
  });

  it('caps at 100% rather than reporting impossible dry matter', () => {
    expect(dryMatterAfterLoss(25, 18, 99)).toBe(100);
  });
});

describe('plantCeilingMm', () => {
  it("follows Farmers Weekly's two rates", () => {
    // 25 t/ha: 2 h at 100 L/t then 22 h at 20 L/t = 640 L/t = 25 × 640 / 10 000 mm
    expect(plantCeilingMm(25, 24)).toBeCloseTo(1.6, 10);
    expect(plantCeilingMm(25, 48)).toBeCloseTo(2.8, 10);
    expect(plantCeilingMm(25, 2)).toBeCloseTo(0.5, 10);
  });

  it('loses water fastest in the first two hours', () => {
    const firstTwo = plantCeilingMm(25, 2);
    const nextTwo = plantCeilingMm(25, 4) - firstTwo;
    expect(firstTwo).toBeGreaterThan(nextTwo);
  });

  it('is zero at mowing and never negative', () => {
    expect(plantCeilingMm(25, 0)).toBe(0);
    expect(plantCeilingMm(25, -3)).toBe(0);
  });
});

describe('spreading the day over its hours', () => {
  it('only credits drying between the daylight hours', () => {
    expect(et0ShareOfHour(DRYING_START_HOUR - 1)).toBe(0);
    expect(et0ShareOfHour(DRYING_END_HOUR)).toBe(0);
    expect(et0ShareOfHour(12)).toBeCloseTo(1 / (DRYING_END_HOUR - DRYING_START_HOUR), 10);
  });

  it('shares the whole day out and no more', () => {
    const total = Array.from({ length: 24 }, (_, h) => et0ShareOfHour(h)).reduce((a, b) => a + b);
    expect(total).toBeCloseTo(1, 10);
  });

  it('spreads the daily rain evenly when there is no hourly detail', () => {
    const slots = hourlySlots([day({ precipitationMm: 24, et0Mm: 4 })]);
    expect(slots).toHaveLength(24);
    expect(slots.every((s) => s.rainMm === 1)).toBe(true);
  });

  it('uses the hourly rain when it is there', () => {
    const hours = hoursOf('2026-06-01', 0);
    hours[13]!.precipitationMm = 6;
    const slots = hourlySlots([day({ precipitationMm: 6, hours })]);
    expect(slots[13]!.rainMm).toBe(6);
    expect(slots[12]!.rainMm).toBe(0);
  });
});

describe('silageWindows', () => {
  it('scores every mowing day whose wilt fits inside the forecast', () => {
    const windows = silageWindows(forecast(5), clamp);
    // A 24 h wilt from 10:00 on the last day would need hours the forecast does not have.
    expect(windows.map((w) => w.mowDate)).toEqual([
      '2026-06-01',
      '2026-06-02',
      '2026-06-03',
      '2026-06-04',
    ]);
    expect(windows.every((w) => w.mowHour === DEFAULT_MOW_HOUR)).toBe(true);
  });

  it('gives no windows at all when the forecast is shorter than one wilt', () => {
    expect(silageWindows(forecast(1), clamp)).toEqual([]);
    expect(silageWindows([], clamp)).toEqual([]);
  });

  it('finds a good window in settled drying weather', () => {
    const [first] = silageWindows(forecast(4, { et0Mm: 4, precipitationMm: 0 }), clamp);
    expect(first?.verdict).toBe('GOOD');
    expect(first?.readyAfterHours).toBeGreaterThan(0);
    expect(first?.readyAfterHours).toBeLessThanOrEqual(MAX_WILT_HOURS.CLAMP);
    expect(first?.readyAt).toMatch(/^2026-06-0[12]T\d{2}:00$/);
    expect(first?.projectedDryMatterPct).toBeGreaterThanOrEqual(DM_TARGET.CLAMP.min);
  });

  it('will not call a wet fortnight a window', () => {
    const windows = silageWindows(forecast(4, { et0Mm: 0.4, precipitationMm: 12 }), clamp);
    expect(windows.every((w) => w.verdict === 'POOR')).toBe(true);
    expect(windows.every((w) => w.readyAfterHours === null)).toBe(true);
    expect(windows[0]?.reason).toContain('short of');
  });

  it('says when the crop, not the weather, is the limit', () => {
    // Baking hot: far more drying demand than cut grass can physically give up.
    const [first] = silageWindows(forecast(4, { et0Mm: 9 }), clamp);
    expect(first?.limitedBy).toBe('PLANT');
    expect(first?.dryingAvailableMm).toBeCloseTo(plantCeilingMm(25, MAX_WILT_HOURS.CLAMP), 2);
  });

  it('says when the weather, not the crop, is the limit', () => {
    const [first] = silageWindows(forecast(4, { et0Mm: 1 }), clamp);
    expect(first?.limitedBy).toBe('WEATHER');
  });

  it('warns when the crop will go past the top of the band', () => {
    const [first] = silageWindows(forecast(4, { et0Mm: 9 }), clamp);
    expect(first!.tooDryAfterHours).not.toBeNull();
    expect(first!.tooDryAfterHours!).toBeGreaterThanOrEqual(first!.readyAfterHours!);
    expect(first?.reason).toContain('do not leave it longer');
  });

  it('needs more water off for bales than for the clamp, and allows longer to do it', () => {
    const [clampWindow] = silageWindows(forecast(4), clamp);
    const [baleWindow] = silageWindows(forecast(4), { ...clamp, crop: 'BALE' });
    expect(baleWindow!.waterToRemoveMm).toBeGreaterThan(clampWindow!.waterToRemoveMm);
    expect(baleWindow!.maxWiltHours).toBe(MAX_WILT_HOURS.BALE);
    expect(baleWindow!.readyAfterHours!).toBeGreaterThan(clampWindow!.readyAfterHours!);
  });

  it('dries a spread swath sooner than a tight row in the same weather', () => {
    const days = forecast(4, { et0Mm: 1.5 });
    const spread = silageWindows(days, clamp)[0]!;
    const row = silageWindows(days, { ...clamp, swath: 'ROW' })[0]!;
    expect(spread.readyAfterHours!).toBeLessThan(row.readyAfterHours ?? Infinity);
  });

  it('counts rain on the swath back against the drying', () => {
    const base = forecast(4, { et0Mm: 6 });
    const dry = silageWindows(withShower(base, 0, 11, 0), clamp)[0]!;
    const wet = silageWindows(withShower(base, 0, 11, 1.2), clamp)[0]!;
    expect(wet.rainOnSwathMm).toBeCloseTo(1.2, 5);
    expect(dry.readyAfterHours).not.toBeNull();
    expect(wet.readyAfterHours!).toBeGreaterThan(dry.readyAfterHours!);
    expect(wet.projectedDryMatterPct).toBeLessThanOrEqual(dry.projectedDryMatterPct);
  });

  it('calls a window that gets there through a shower merely workable', () => {
    // Enough rain to be worth saying, not enough to spoil the crop.
    const days = withShower(forecast(4, { et0Mm: 6 }), 0, 11, 1.2);
    const [first] = silageWindows(days, clamp);
    expect(first?.readyAfterHours).not.toBeNull();
    expect(first?.verdict).toBe('MARGINAL');
    expect(first?.reason).toContain('mm of rain forecast onto the swath');
  });

  it('leaves a shower out of the reckoning once the crop is already in', () => {
    const days = forecast(4, { et0Mm: 6 });
    const afterPickUp = silageWindows(withShower(days, 1, 20, 4), clamp)[0]!;
    expect(afterPickUp.readyAfterHours).not.toBeNull();
    expect(afterPickUp.rainOnSwathMm).toBe(0);
    expect(afterPickUp.verdict).toBe('GOOD');
  });

  it('rules out a window with heavy rain onto the cut swath', () => {
    const days = forecast(4, { et0Mm: 12, precipitationMm: 9 });
    const [first] = silageWindows(days, clamp);
    expect(first?.verdict).toBe('POOR');
  });

  it('says when a heavy crop cannot lose water fast enough even in fine weather', () => {
    // A very wet crop in baking weather: the plant, not the forecast, is what holds it back,
    // and a light shower is enough to put the clamp target out of reach inside 24 hours.
    const days = withShower(forecast(4, { et0Mm: 9 }), 0, 11, 0.9);
    const [first] = silageWindows(days, { ...clamp, startingDryMatterPct: 10.2 });
    expect(first?.readyAfterHours).toBeNull();
    expect(first?.limitedBy).toBe('PLANT');
    expect(first?.reason).toContain('cannot lose water fast enough');
  });

  it('rules out a window the crop would survive but the rain would not', () => {
    // A dry, heavy crop gets to target eventually, but 5.5 mm lands on it on the way.
    const days = withShower(forecast(4, { et0Mm: 9 }), 0, DEFAULT_MOW_HOUR, 5.5);
    const [first] = silageWindows(days, {
      ...clamp,
      startingDryMatterPct: 27,
      freshYieldTPerHa: 50,
    });
    expect(first?.readyAfterHours).not.toBeNull();
    expect(first?.verdict).toBe('POOR');
    expect(first?.reason).toContain('mm of rain is forecast onto the cut swath');
  });

  it('warns when the ground may not carry the machinery', () => {
    const days = forecast(6, { et0Mm: 5 });
    for (const d of days.slice(0, WET_GROUND_LOOKBACK_DAYS)) {
      d.precipitationMm = WET_GROUND_RAIN_MM; // a very wet run-up
    }
    const mowing = days[WET_GROUND_LOOKBACK_DAYS]!.date;
    const window = silageWindows(days, clamp).find((w) => w.mowDate === mowing)!;
    expect(window.rainBeforeMowMm).toBeGreaterThanOrEqual(WET_GROUND_RAIN_MM);
    expect(window.verdict).toBe('POOR');
    expect(window.reason).toContain('carry the machinery');
  });

  it('is unhurt by a forecast with no ET0 at all, and finds no window in it', () => {
    const days = forecast(4).map(({ et0Mm: _et0, ...rest }) => rest);
    const windows = silageWindows(days, clamp);
    expect(windows).toHaveLength(3);
    expect(windows.every((w) => w.readyAfterHours === null)).toBe(true);
    expect(windows.every((w) => w.verdict === 'POOR')).toBe(true);
  });

  it('uses the hourly rain to tell a wet morning from a wet evening', () => {
    const days = forecast(3, { et0Mm: 5 }).map((d) => ({ ...d, hours: hoursOf(d.date, 0) }));
    const morning = structuredClone(days);
    morning[0]!.hours![11]!.precipitationMm = 3; // just after mowing
    const evening = structuredClone(days);
    evening[0]!.hours![22]!.precipitationMm = 3; // long after it was picked up
    expect(silageWindows(morning, clamp)[0]!.rainOnSwathMm).toBeGreaterThan(
      silageWindows(evening, clamp)[0]!.rainOnSwathMm,
    );
  });

  it('rolls the pick-up time into the next day when the wilt crosses midnight', () => {
    // Grass mown at 23:00 that is already at target needs nothing taking off, so it is "ready"
    // straight away — and that lands at midnight, on the following date.
    const [first] = silageWindows(forecast(4), {
      ...clamp,
      startingDryMatterPct: DM_TARGET.CLAMP.min,
      mowHour: 23,
    });
    expect(first?.waterToRemoveMm).toBe(0);
    expect(first?.readyAfterHours).toBe(1);
    expect(first?.readyAt).toBe('2026-06-02T00:00');
  });

  it('respects a mowing hour the farmer sets', () => {
    const [first] = silageWindows(forecast(4), { ...clamp, mowHour: 6 });
    expect(first?.mowHour).toBe(6);
  });

  it('rejects impossible inputs rather than guessing', () => {
    expect(() => silageWindows(forecast(4), { ...clamp, startingDryMatterPct: 0 })).toThrow(
      RangeError,
    );
    expect(() => silageWindows(forecast(4), { ...clamp, freshYieldTPerHa: 0 })).toThrow(RangeError);
    expect(() => silageWindows(forecast(4), { ...clamp, mowHour: 24 })).toThrow(RangeError);
    expect(() => silageWindows(forecast(4), { ...clamp, mowHour: 9.5 })).toThrow(RangeError);
  });

  it('refuses a crop or swath it does not know, for callers outside TypeScript', () => {
    expect(() =>
      silageWindows(forecast(4), { ...clamp, crop: 'HAYLAGE' as unknown as SilageCrop }),
    ).toThrow(/unknown crop/);
    expect(() =>
      silageWindows(forecast(4), { ...clamp, swath: 'TEDDED' as unknown as SwathTreatment }),
    ).toThrow(/unknown swath/);
  });

  it('reads back as a sentence, with the band and the crop named', () => {
    const [first] = silageWindows(forecast(4), clamp);
    expect(first?.reason).toMatch(/^[A-Z]/);
    expect(first?.reason).toContain('28–32%');
    expect(first?.reason).not.toContain('1 hours');
    expect(first?.reason).toContain('the clamp');
  });
});

describe('bestSilageWindow', () => {
  it('prefers a good window, and the earliest of them', () => {
    const windows = silageWindows(forecast(6, { et0Mm: 4 }), clamp);
    const best = bestSilageWindow(windows);
    expect(best?.verdict).toBe('GOOD');
    expect(best?.mowDate).toBe('2026-06-01');
  });

  it('takes a workable window over a poor one', () => {
    const wet = forecast(2, { et0Mm: 0.2, precipitationMm: 10 });
    const settled = withShower(
      forecast(4, { et0Mm: 6 }).map((d, i) => ({ ...d, date: addDays('2026-06-03', i) })),
      0,
      11,
      1.2,
    );
    const windows = silageWindows([...wet, ...settled], clamp);
    expect(windows.slice(0, 2).every((w) => w.verdict === 'POOR')).toBe(true);
    const best = bestSilageWindow(windows);
    expect(best?.verdict).not.toBe('POOR');
    expect(best?.mowDate.localeCompare('2026-06-03')).toBeGreaterThanOrEqual(0);
  });

  it('has nothing to say about an empty forecast', () => {
    expect(bestSilageWindow([])).toBeNull();
  });
});
