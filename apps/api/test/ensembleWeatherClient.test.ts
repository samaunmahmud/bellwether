import { describe, expect, it, vi } from 'vitest';
import {
  createOpenMeteoEnsembleClient,
  seriesByMember,
  toDailyWeather,
} from '../src/clients/ensembleWeatherClient';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Six hours of one day, spaced as a 3-hourly member is. */
const times = (date: string) =>
  ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00'].map((t) => `${date}T${t}`);

const series = (value: number, length = 6) => Array.from({ length }, () => value);

const responseFor = (hourly: Record<string, unknown>) => ({
  hourly: { time: times('2026-04-06'), ...hourly },
});

describe('seriesByMember', () => {
  it('groups series by member number', () => {
    const grouped = seriesByMember({
      time: times('2026-04-06'),
      temperature_2m_member01: series(8),
      temperature_2m_member02: series(9),
      relative_humidity_2m_member01: series(80),
    });

    expect([...grouped.keys()]).toEqual([1, 2]);
    expect(grouped.get(1)).toEqual({
      temperature_2m: series(8),
      relative_humidity_2m: series(80),
    });
  });

  it('accepts either zero-padding of the member suffix', () => {
    const grouped = seriesByMember({
      time: times('2026-04-06'),
      temperature_2m_member1: series(8),
      temperature_2m_member007: series(9),
    });

    expect([...grouped.keys()].sort((a, b) => a - b)).toEqual([1, 7]);
  });

  it('treats an unsuffixed series as the control run, member 0', () => {
    const grouped = seriesByMember({ time: times('2026-04-06'), temperature_2m: series(8) });

    expect([...grouped.keys()]).toEqual([0]);
  });

  it('ignores variables the engine did not ask for', () => {
    const grouped = seriesByMember({
      time: times('2026-04-06'),
      temperature_2m_member01: series(8),
      cape_member01: series(300),
    });

    expect(grouped.get(1)).toEqual({ temperature_2m: series(8) });
  });
});

describe('toDailyWeather', () => {
  const hours = times('2026-04-06');

  it('folds the hours into the daily figures the risk engine reads', () => {
    const day = toDailyWeather(hours, {
      temperature_2m: [5, 7, 9, 11, 9, 7],
      relative_humidity_2m: series(80),
      wind_speed_10m: series(4),
      precipitation: [0, 0.5, 1, 0, 0, 0.5],
      soil_temperature_0_to_10cm: series(6),
    })[0]!;

    expect(day.date).toBe('2026-04-06');
    expect(day.tempMeanC).toBeCloseTo(8, 10);
    expect(day.tempMaxC).toBe(11);
    expect(day.tempMinC).toBe(5);
    expect(day.humidityMeanPct).toBe(80);
    expect(day.precipitationMm).toBeCloseTo(2, 10);
    expect(day.windSpeedMeanMs).toBe(4);
    expect(day.soilTempMeanC).toBe(6);
    expect(day.hours).toHaveLength(6);
  });

  it('leaves out a part-day that would understate its own range', () => {
    const shortDay = [...hours, '2026-04-07T00:00', '2026-04-07T03:00'];

    const days = toDailyWeather(shortDay, { temperature_2m: [5, 7, 9, 11, 9, 7, 6, 6] });

    expect(days.map((d) => d.date)).toEqual(['2026-04-06']);
  });

  it('skips hours this member has no temperature for', () => {
    const day = toDailyWeather(hours, {
      temperature_2m: [5, 7, null, 11, 9, 7],
      relative_humidity_2m: series(80),
    })[0]!;

    expect(day.hours).toHaveLength(5);
    expect(day.tempMeanC).toBeCloseTo((5 + 7 + 11 + 9 + 7) / 5, 10);
  });

  it('omits soil temperature when the model does not supply it', () => {
    const day = toDailyWeather(hours, { temperature_2m: series(8) })[0]!;

    expect(day.soilTempMeanC).toBeUndefined();
    expect(day.humidityMeanPct).toBe(0);
  });

  it('returns the days in date order', () => {
    const twoDays = [...times('2026-04-07'), ...times('2026-04-06')];

    const days = toDailyWeather(twoDays, { temperature_2m: series(8, 12) });

    expect(days.map((d) => d.date)).toEqual(['2026-04-06', '2026-04-07']);
  });
});

describe('Open-Meteo ensemble client', () => {
  const options = { model: 'gfs_seamless', forecastDays: 14 };

  it('requests the hourly fields per member and returns the members in order', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(
        responseFor({
          temperature_2m_member02: series(9),
          temperature_2m_member01: series(8),
          temperature_2m: series(7),
        }),
      ),
    );
    const client = createOpenMeteoEnsembleClient('https://ens.test', options, fetchFn);

    const members = await client.getEnsembleForecast(54.1, -2.2);

    expect(members.map((m) => m.memberId)).toEqual([0, 1, 2]);
    expect(members[0]!.days[0]!.tempMeanC).toBe(7);
    // Daily figures only: the hourly paths stay with the deterministic forecast.
    expect(members[0]!.days[0]!.hours).toBeUndefined();

    const url = new URL(fetchFn.mock.calls[0]![0] as string);
    expect(url.pathname).toBe('/v1/ensemble');
    expect(url.searchParams.get('models')).toBe('gfs_seamless');
    expect(url.searchParams.get('forecast_days')).toBe('14');
    expect(url.searchParams.get('timezone')).toBe('Europe/London');
    expect(url.searchParams.get('wind_speed_unit')).toBe('ms');
    expect(url.searchParams.get('hourly')).toContain('soil_temperature_0_to_10cm');
  });

  it('drops a member whose run has no usable day', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse(
        responseFor({
          temperature_2m_member01: series(8),
          temperature_2m_member02: [8, 8, null, null, null, null],
        }),
      ),
    );
    const client = createOpenMeteoEnsembleClient('https://ens.test', options, fetchFn);

    const members = await client.getEnsembleForecast(54.1, -2.2);

    expect(members.map((m) => m.memberId)).toEqual([1]);
  });

  it('throws when the service is unavailable, so the caller can fall back', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse({}, 503));
    const client = createOpenMeteoEnsembleClient('https://ens.test', options, fetchFn);

    await expect(client.getEnsembleForecast(54.1, -2.2)).rejects.toThrow('responded 503');
  });

  it('throws when the response has no hourly data', async () => {
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse({ hourly: {} }));
    const client = createOpenMeteoEnsembleClient('https://ens.test', options, fetchFn);

    await expect(client.getEnsembleForecast(54.1, -2.2)).rejects.toThrow('missing hourly data');
  });
});
