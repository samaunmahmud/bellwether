import { describe, expect, it } from 'vitest';
import {
  dailyForLead,
  fieldForLead,
  previousRunsUrl,
  type PreviousRunsResponse,
} from '../src/previousRuns';

/** 24 hourly readings for one date, with the given constant-ish shape. */
function dayOfHours(date: string, make: (hour: number) => number): number[] {
  return Array.from({ length: 24 }, (_, hour) => make(hour));
}

function times(date: string): string[] {
  return Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, '0')}:00`);
}

describe('field names', () => {
  it('asks for the plain variable at lead 0 and the previous-run suffix after that', () => {
    expect(fieldForLead('temperature_2m', 0)).toBe('temperature_2m');
    expect(fieldForLead('temperature_2m', 3)).toBe('temperature_2m_previous_day3');
    expect(fieldForLead('precipitation', 7)).toBe('precipitation_previous_day7');
  });
});

describe('request URL', () => {
  it('asks for every variable at every lead, in UK local time and m/s', () => {
    const url = previousRunsUrl({ latitude: 54.45, longitude: -3.29, pastDays: 7 });
    const params = new URL(url).searchParams;
    expect(url.startsWith('https://previous-runs-api.open-meteo.com/v1/forecast?')).toBe(true);
    expect(params.get('latitude')).toBe('54.45');
    expect(params.get('past_days')).toBe('7');
    expect(params.get('timezone')).toBe('Europe/London');
    expect(params.get('wind_speed_unit')).toBe('ms');

    const hourly = params.get('hourly')!.split(',');
    // 4 variables x leads 0-7
    expect(hourly).toHaveLength(32);
    expect(hourly).toContain('temperature_2m');
    expect(hourly).toContain('temperature_2m_previous_day7');
    expect(hourly).toContain('wind_speed_10m_previous_day1');
    expect(hourly).not.toContain('temperature_2m_previous_day8');
  });

  it('can be cut to fewer leads, and points at another host for tests', () => {
    const url = previousRunsUrl(
      { latitude: 0, longitude: 0, pastDays: 2, maxLeadDays: 1 },
      'http://localhost:1234',
    );
    expect(url.startsWith('http://localhost:1234/v1/forecast?')).toBe(true);
    expect(new URL(url).searchParams.get('hourly')!.split(',')).toHaveLength(8);
  });
});

describe('turning hours into days', () => {
  const body = (): PreviousRunsResponse => ({
    hourly: {
      time: [...times('2026-06-01'), ...times('2026-06-02')],
      // 10 degrees overnight rising to 20 at midday on day 1; 2 degrees cooler on day 2.
      temperature_2m: [
        ...dayOfHours('2026-06-01', (h) => 10 + (h <= 12 ? h : 24 - h)),
        ...dayOfHours('2026-06-02', (h) => 8 + (h <= 12 ? h : 24 - h)),
      ],
      relative_humidity_2m: [
        ...dayOfHours('2026-06-01', () => 80),
        ...dayOfHours('2026-06-02', () => 70),
      ],
      wind_speed_10m: [...dayOfHours('2026-06-01', () => 4), ...dayOfHours('2026-06-02', () => 6)],
      precipitation: [
        ...dayOfHours('2026-06-01', (h) => (h === 3 ? 2.5 : 0)),
        ...dayOfHours('2026-06-02', () => 0),
      ],
      temperature_2m_previous_day2: [
        ...dayOfHours('2026-06-01', () => 15),
        ...dayOfHours('2026-06-02', () => 15),
      ],
      relative_humidity_2m_previous_day2: [
        ...dayOfHours('2026-06-01', () => 60),
        ...dayOfHours('2026-06-02', () => 60),
      ],
      wind_speed_10m_previous_day2: [
        ...dayOfHours('2026-06-01', () => 3),
        ...dayOfHours('2026-06-02', () => 3),
      ],
      precipitation_previous_day2: [
        ...dayOfHours('2026-06-01', () => 0),
        ...dayOfHours('2026-06-02', () => 0),
      ],
    },
  });

  it('works out the mean, max, min, total and wind for each whole day', () => {
    const { days, incompleteDates } = dailyForLead(body(), 0);
    expect(incompleteDates).toEqual([]);
    expect(days).toHaveLength(2);

    const first = days[0]!;
    expect(first.date).toBe('2026-06-01');
    expect(first.tempMaxC).toBe(22); // h=12 -> 10 + 12
    expect(first.tempMinC).toBe(10); // h=0  -> 10 + 0
    expect(first.humidityMeanPct).toBeCloseTo(80, 10);
    expect(first.precipitationMm).toBeCloseTo(2.5, 10);
    expect(first.windSpeedMeanMs).toBeCloseTo(4, 10);
    expect(first.hours).toHaveLength(24);
    // mean of 10..22 and back down to 11
    const expectedMean =
      dayOfHours('2026-06-01', (h) => 10 + (h <= 12 ? h : 24 - h)).reduce((a, b) => a + b, 0) / 24;
    expect(first.tempMeanC).toBeCloseTo(expectedMean, 10);
  });

  it('reads a different lead from the same response', () => {
    const { days } = dailyForLead(body(), 2);
    expect(days.map((d) => d.tempMaxC)).toEqual([15, 15]);
    expect(days.map((d) => d.humidityMeanPct)).toEqual([60, 60]);
  });

  it('drops a day that is short of 24 hours rather than averaging part of one', () => {
    const partial = body();
    // Cut day two down to 20 hours by blanking the last four.
    for (const field of [
      'temperature_2m',
      'relative_humidity_2m',
      'wind_speed_10m',
      'precipitation',
    ] as const) {
      const series = partial.hourly![field] as Array<number | null>;
      for (let i = 44; i < 48; i += 1) series[i] = null;
    }
    const { days, incompleteDates } = dailyForLead(partial, 0);
    expect(days.map((d) => d.date)).toEqual(['2026-06-01']);
    expect(incompleteDates).toEqual(['2026-06-02']);
  });

  it('drops a day when just one hour of one variable is missing', () => {
    const partial = body();
    (partial.hourly!.wind_speed_10m as Array<number | null>)[5] = null;
    const { days, incompleteDates } = dailyForLead(partial, 0);
    expect(days.map((d) => d.date)).toEqual(['2026-06-02']);
    expect(incompleteDates).toEqual(['2026-06-01']);
  });

  it('complains clearly when the response is not what we asked for', () => {
    expect(() => dailyForLead({}, 0)).toThrow(/no hourly data/);
    expect(() => dailyForLead(body(), 5)).toThrow(/temperature_2m_previous_day5/);
  });
});
