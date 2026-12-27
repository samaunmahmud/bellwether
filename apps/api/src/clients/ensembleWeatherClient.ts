import type { DailyWeather, EnsembleMember, HourlyWeather } from '@bellwether/risk-engine';

export interface EnsembleWeatherClient {
  /**
   * Every member of the ensemble forecast, each a complete run. Throws when the service is
   * unavailable, so callers can fall back to the single deterministic forecast.
   */
  getEnsembleForecast(latitude: number, longitude: number): Promise<EnsembleMember[]>;
}

/**
 * Open-Meteo's ensemble endpoint serves per-member series for hourly variables, named
 * `<variable>_memberNN`. Daily aggregates are not requested here: the hourly fields are the
 * ones documented per member, so the daily figures the risk engine needs are worked out below
 * from the hours, the same way the deterministic client does it.
 *
 * Checked against the Open-Meteo ensemble docs on 27 December 2026. The live endpoint is not
 * reachable from the build environment, so the parsing is written to accept any zero-padding
 * (`_member1` or `_member01`) and an unsuffixed control series.
 */
const HOURLY_FIELDS = [
  'temperature_2m',
  'relative_humidity_2m',
  'wind_speed_10m',
  'precipitation',
  'soil_temperature_0_to_10cm',
] as const;

type Field = (typeof HOURLY_FIELDS)[number];

/** Hours per day a member must supply before its day is used (GFS members are 3-hourly). */
const MIN_HOURS_PER_DAY = 4;

interface EnsembleResponse {
  hourly?: { time?: string[] } & Record<string, unknown>;
}

const MEMBER_KEY = /^(.*)_member(\d+)$/;

function numberAt(series: unknown, i: number): number | null {
  if (!Array.isArray(series)) return null;
  const value = series[i];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Sorts the response's series by member. A key with no `_memberNN` suffix is the control run,
 * which Open-Meteo numbers 0.
 */
export function seriesByMember(
  hourly: NonNullable<EnsembleResponse['hourly']>,
): Map<number, Partial<Record<Field, unknown>>> {
  const fields = new Set<string>(HOURLY_FIELDS);
  const byMember = new Map<number, Partial<Record<Field, unknown>>>();

  for (const [key, series] of Object.entries(hourly)) {
    if (key === 'time') continue;
    const match = MEMBER_KEY.exec(key);
    const field = match ? match[1]! : key;
    if (!fields.has(field)) continue;

    const memberId = match ? Number(match[2]) : 0;
    const entry = byMember.get(memberId) ?? {};
    entry[field as Field] = series;
    byMember.set(memberId, entry);
  }

  return byMember;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Folds one member's hourly series into the daily weather the risk engine reads. */
export function toDailyWeather(
  times: string[],
  series: Partial<Record<Field, unknown>>,
): DailyWeather[] {
  const byDate = new Map<string, { hours: HourlyWeather[]; soil: number[] }>();

  times.forEach((time, i) => {
    const tempC = numberAt(series.temperature_2m, i);
    if (tempC === null) return; // a gap in this member's run

    const date = time.slice(0, 10);
    const entry = byDate.get(date) ?? { hours: [], soil: [] };
    entry.hours.push({
      time,
      tempC,
      humidityPct: numberAt(series.relative_humidity_2m, i) ?? 0,
      windSpeedMs: numberAt(series.wind_speed_10m, i) ?? 0,
      precipitationMm: numberAt(series.precipitation, i) ?? 0,
    });
    const soil = numberAt(series.soil_temperature_0_to_10cm, i);
    if (soil !== null) entry.soil.push(soil);
    byDate.set(date, entry);
  });

  return (
    [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      // A part-day at either end would understate its own range, so it is left out.
      .filter(([, { hours }]) => hours.length >= MIN_HOURS_PER_DAY)
      .map(([date, { hours, soil }]) => {
        const temps = hours.map((h) => h.tempC);
        const day: DailyWeather = {
          date,
          tempMeanC: mean(temps),
          tempMaxC: Math.max(...temps),
          tempMinC: Math.min(...temps),
          humidityMeanPct: mean(hours.map((h) => h.humidityPct)),
          precipitationMm: hours.reduce((sum, h) => sum + h.precipitationMm, 0),
          windSpeedMeanMs: mean(hours.map((h) => h.windSpeedMs)),
          hours,
        };
        if (soil.length) day.soilTempMeanC = mean(soil);
        return day;
      })
  );
}

export interface EnsembleClientOptions {
  /** Open-Meteo ensemble model, e.g. `gfs_seamless`. */
  model: string;
  forecastDays: number;
}

export function createOpenMeteoEnsembleClient(
  baseUrl: string,
  options: EnsembleClientOptions,
  fetchFn: typeof fetch = fetch,
): EnsembleWeatherClient {
  return {
    async getEnsembleForecast(latitude, longitude) {
      const params = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
        hourly: HOURLY_FIELDS.join(','),
        models: options.model,
        forecast_days: String(options.forecastDays),
        wind_speed_unit: 'ms',
        timezone: 'Europe/London',
      });

      const res = await fetchFn(`${baseUrl}/v1/ensemble?${params.toString()}`);
      if (!res.ok) throw new Error(`Open-Meteo ensemble responded ${res.status}`);

      const body = (await res.json()) as EnsembleResponse;
      const times = body.hourly?.time;
      if (!times) throw new Error('Open-Meteo ensemble response missing hourly data');

      return [...seriesByMember(body.hourly!).entries()]
        .sort(([a], [b]) => a - b)
        .map(([memberId, series]) => ({
          memberId,
          // Daily figures only. Ensemble members are often 3-hourly, and a peak THI read off
          // 3-hourly samples would quietly understate the afternoon, so the hourly paths in
          // the risk engine stay with the hourly deterministic forecast. This also keeps a
          // 31-member forecast small enough to cache.
          days: toDailyWeather(times, series).map(({ hours: _hours, ...day }) => day),
        }))
        .filter((member) => member.days.length > 0);
    },
  };
}
