import { describe, expect, it } from 'vitest';
import {
  TRANSPORT_GUIDANCE_MAX_C,
  apparentTemperatureC,
  transportHeatApplies,
  transportHeatRisk,
} from '../src/risks/transportHeatRisk';
import type { GroupContext, HourlyWeather } from '../src/types';
import { day } from './helpers';

/** Dry and breezy, so the apparent temperature stays below the air temperature. */
function hour(h: number, tempC: number, humidityPct = 40, windSpeedMs = 4): HourlyWeather {
  return {
    time: `2026-07-01T${String(h).padStart(2, '0')}:00`,
    tempC,
    humidityPct,
    windSpeedMs,
    precipitationMm: 0,
  };
}

const dayWithHours = (hours: HourlyWeather[]) =>
  day({ date: '2026-07-01', tempMaxC: 10, humidityMeanPct: 50, hours });

const cattle: GroupContext = { species: 'cattle' };

const assessHours = (hours: HourlyWeather[], group: GroupContext = cattle) =>
  transportHeatRisk.assess([dayWithHours(hours)], { group })[0]!;

const flat = (tempC: number, humidityPct?: number, windSpeedMs?: number) =>
  Array.from({ length: 24 }, (_, h) => hour(h, tempC, humidityPct, windSpeedMs));

describe('transportHeatRisk (FR-3.7)', () => {
  describe('apparent temperature', () => {
    // Values from ECMWF thermofeel 2.3.0 calculate_apparent_temperature, which implements the
    // same Bureau of Meteorology / Steadman (1984) formula independently. See
    // scripts/check-apparent-temperature.py.
    it.each([
      [30, 80, 2, 35.763811],
      [30, 40, 2, 30.181905],
      [25, 60, 0, 27.253427],
      [20, 50, 5, 16.348242],
      [35, 90, 1, 46.936903],
      [10, 70, 3, 6.732005],
      [0, 50, 0, -2.992675],
      [28, 85, 1, 33.868458],
    ])('matches thermofeel at %s°C / %s%% / %s m/s', (tempC, rh, wind, expected) => {
      expect(apparentTemperatureC(tempC, rh, wind)).toBeCloseTo(expected, 5);
    });

    it('rises with humidity and falls with wind', () => {
      expect(apparentTemperatureC(28, 90, 2)).toBeGreaterThan(apparentTemperatureC(28, 30, 2));
      expect(apparentTemperatureC(28, 60, 8)).toBeLessThan(apparentTemperatureC(28, 60, 1));
    });
  });

  describe('against the 30°C guidance', () => {
    it('is HIGH above 30°C and says the guidance is about transport, not the law', () => {
      const result = assessHours([
        ...flat(20).slice(0, 12),
        ...flat(31).slice(12, 18),
        ...flat(20).slice(18),
      ]);
      expect(result.level).toBe('HIGH');
      expect(result.reason).toContain('31.0°C');
      expect(result.reason).toContain(`${TRANSPORT_GUIDANCE_MAX_C}°C guidance`);
      expect(result.reason).toContain('temperature-controlled');
      expect(result.reason).not.toMatch(/illegal|unlawful|offence/i);
    });

    it('names the window it is over the limit, from the hourly forecast', () => {
      const hours = flat(20);
      hours[11] = hour(11, 32);
      hours[16] = hour(16, 31);
      expect(assessHours(hours).reason).toContain('over the limit from 11am to 4pm');
    });

    it('treats exactly 30°C as within the guidance, which says "over 30°C"', () => {
      const result = assessHours(flat(TRANSPORT_GUIDANCE_MAX_C));
      expect(result.level).toBe('MEDIUM');
      expect(result.reason).toContain('within 3°C');
    });

    it('is MEDIUM within 3°C of the limit', () => {
      expect(assessHours(flat(27)).level).toBe('MEDIUM');
      expect(assessHours(flat(26.9)).level).toBe('LOW');
    });

    it('is LOW on an ordinary day, with no transport concern', () => {
      const result = assessHours(flat(18));
      expect(result.level).toBe('LOW');
      expect(result.reason).toBe('Peak 18.0°C around 12am: no transport heat concern');
    });
  });

  describe('feels like', () => {
    it('is MEDIUM when the air is under 30°C but it feels over', () => {
      // 28°C at 85% humidity with light wind feels like about 33°C.
      const result = assessHours(flat(28, 85, 1));
      expect(apparentTemperatureC(28, 85, 1)).toBeGreaterThan(TRANSPORT_GUIDANCE_MAX_C);
      expect(result.level).toBe('MEDIUM');
      expect(result.reason).toContain('feels like');
      expect(result.reason).toContain('once humidity is counted');
    });

    it('counts a feels-like hour in the over-the-limit window', () => {
      const hours = flat(20);
      hours[14] = hour(14, 29, 90, 0);
      expect(assessHours(hours).reason).toContain('it feels over the limit at 2pm');
    });

    it('does not raise a cool day because humidity is high', () => {
      expect(assessHours(flat(14, 100, 0)).level).toBe('LOW');
    });
  });

  describe('sheep in full fleece', () => {
    const sheep = (lastShearingDate: string | null): GroupContext => ({
      species: 'sheep',
      lastShearingDate,
    });

    it('raises MEDIUM to HIGH when the flock was shorn long ago', () => {
      const result = assessHours(flat(28), sheep('2026-04-01'));
      expect(result.level).toBe('HIGH');
      expect(result.reason).toContain('shorn 91 days ago');
      expect(result.reason).toContain('full fleece');
    });

    it('does not raise a recently shorn flock', () => {
      const result = assessHours(flat(28), sheep('2026-06-20'));
      expect(result.level).toBe('MEDIUM');
      expect(result.reason).not.toContain('fleece');
    });

    it('says so when no shearing date is recorded', () => {
      expect(assessHours(flat(28), sheep(null)).reason).toContain('no shearing date is recorded');
    });

    it('leaves a LOW day alone whatever the fleece', () => {
      const result = assessHours(flat(15), sheep('2026-01-01'));
      expect(result.level).toBe('LOW');
      expect(result.reason).not.toContain('fleece');
    });

    it('stays HIGH, without a second raise, above the limit', () => {
      const result = assessHours(flat(32), sheep('2026-01-01'));
      expect(result.level).toBe('HIGH');
      expect(result.reason).toContain('full fleece');
    });

    it('ignores fleece for cattle', () => {
      const result = assessHours(flat(28), { species: 'cattle', lastShearingDate: '2026-01-01' });
      expect(result.level).toBe('MEDIUM');
      expect(result.reason).not.toContain('fleece');
    });
  });

  describe('without hourly data', () => {
    it('falls back to the daily maximum and mean humidity', () => {
      const result = transportHeatRisk.assess([day({ tempMaxC: 32, humidityMeanPct: 50 })], {
        group: cattle,
      })[0]!;
      expect(result.level).toBe('HIGH');
      expect(result.reason).toContain('Peak 32.0°C:');
      expect(result.reason).not.toContain('around');
      expect(result.reason).not.toContain('over the limit');
    });

    it('treats missing wind as calm, the worst case for feels-like', () => {
      const still = transportHeatRisk.assess([day({ tempMaxC: 28, humidityMeanPct: 90 })], {
        group: cattle,
      })[0]!;
      const breezy = transportHeatRisk.assess(
        [day({ tempMaxC: 28, humidityMeanPct: 90, windSpeedMeanMs: 8 })],
        { group: cattle },
      )[0]!;
      expect(still.reason).toContain('feels like');
      expect(breezy.reason).not.toContain('feels like');
    });
  });

  describe('when the module applies', () => {
    it('stays out of the way when nothing comes near the limit', () => {
      expect(transportHeatApplies([day({ tempMaxC: 20 }), day({ tempMaxC: 24 })])).toBe(false);
    });

    it('applies when any day is within the margin', () => {
      expect(transportHeatApplies([day({ tempMaxC: 20 }), day({ tempMaxC: 27 })])).toBe(true);
    });

    it('applies when a day only feels over the limit', () => {
      expect(transportHeatApplies([day({ tempMaxC: 26, humidityMeanPct: 95 })])).toBe(true);
    });

    it('is wired into the registry for both species', () => {
      expect(transportHeatRisk.animals).toEqual(['cattle', 'sheep']);
      expect(transportHeatRisk.appliesTo?.({ group: cattle }, [day({ tempMaxC: 31 })])).toBe(true);
      expect(transportHeatRisk.appliesTo?.({ group: cattle }, [day({ tempMaxC: 12 })])).toBe(false);
    });
  });

  describe('scores', () => {
    it('rises with temperature and stays inside 0–100', () => {
      const score = (tempC: number) => assessHours(flat(tempC)).score;
      expect(score(10)).toBe(0);
      expect(score(25)).toBeGreaterThan(score(20));
      expect(score(40)).toBe(100);
    });
  });

  describe('suggested checks', () => {
    it('never names a product, drug or dose', () => {
      const all = [...transportHeatRisk.checks!.MEDIUM, ...transportHeatRisk.checks!.HIGH].join(
        ' ',
      );
      expect(all).not.toMatch(/mg|ml|dose|drench|pour-on|injection/i);
    });

    it('tells the user to cut stocking density when it is too hot', () => {
      expect(transportHeatRisk.checks!.HIGH.join(' ')).toContain('30%');
    });
  });
});
