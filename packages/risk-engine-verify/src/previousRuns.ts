import type { DailyWeather, HourlyWeather } from '@bellwether/risk-engine';

/**
 * Open-Meteo's Previous Model Runs API serves, for each hour, both the latest estimate and what
 * the run N days earlier predicted for that same hour, as `<variable>_previous_dayN`.
 * https://open-meteo.com/en/docs/previous-runs-api
 *
 * Only these four are documented there, which is why soil temperature and ET0 modules cannot be
 * checked this way (docs/verification.md says which modules that leaves out).
 */
export const HOURLY_FIELDS = [
  'temperature_2m',
  'relative_humidity_2m',
  'wind_speed_10m',
  'precipitation',
] as const;

export type HourlyField = (typeof HOURLY_FIELDS)[number];

/** Lead 0 is the latest estimate; 1–7 are the runs that many days before the hour they describe. */
export const MAX_LEAD_DAYS = 7;

export const PREVIOUS_RUNS_BASE_URL = 'https://previous-runs-api.open-meteo.com';

/** `temperature_2m` at lead 0, `temperature_2m_previous_day3` at lead 3. */
export function fieldForLead(field: HourlyField, leadDays: number): string {
  return leadDays === 0 ? field : `${field}_previous_day${leadDays}`;
}

export interface PreviousRunsQuery {
  latitude: number;
  longitude: number;
  /** How many days back to ask for. The API serves leads 1–7, so 7 past days is the useful span. */
  pastDays: number;
  maxLeadDays?: number;
}

export function previousRunsUrl(
  query: PreviousRunsQuery,
  baseUrl = PREVIOUS_RUNS_BASE_URL,
): string {
  const maxLead = query.maxLeadDays ?? MAX_LEAD_DAYS;
  const hourly: string[] = [];
  for (const field of HOURLY_FIELDS) {
    for (let lead = 0; lead <= maxLead; lead += 1) hourly.push(fieldForLead(field, lead));
  }
  const params = new URLSearchParams({
    latitude: String(query.latitude),
    longitude: String(query.longitude),
    hourly: hourly.join(','),
    past_days: String(query.pastDays),
    forecast_days: '1',
    wind_speed_unit: 'ms',
    timezone: 'Europe/London',
  });
  return `${baseUrl}/v1/forecast?${params.toString()}`;
}

export interface PreviousRunsResponse {
  hourly?: { time: string[] } & Record<string, Array<number | null> | string[] | undefined>;
  error?: boolean;
  reason?: string;
}

/** Hours per day we insist on before using a day at all. */
const FULL_DAY_HOURS = 24;

/**
 * Turn one lead time's hourly series into whole days.
 *
 * A day is used only when all 24 of its hours are present for that lead, because a daily maximum
 * or a rainfall total taken over half a day would not be comparable with a full one. Days short
 * of that are returned in `incompleteDates` so a run can report what it threw away.
 */
export function dailyForLead(
  body: PreviousRunsResponse,
  leadDays: number,
): { days: DailyWeather[]; incompleteDates: string[] } {
  const hourly = body.hourly;
  if (!hourly?.time) throw new Error('Open-Meteo response has no hourly data');

  const series = (field: HourlyField): Array<number | null> => {
    const key = fieldForLead(field, leadDays);
    const values = hourly[key];
    if (!values) throw new Error(`Open-Meteo response has no "${key}"`);
    return values as Array<number | null>;
  };
  const temps = series('temperature_2m');
  const humidity = series('relative_humidity_2m');
  const wind = series('wind_speed_10m');
  const rain = series('precipitation');

  const byDate = new Map<string, HourlyWeather[]>();
  hourly.time.forEach((time, i) => {
    const t = temps[i];
    const rh = humidity[i];
    const ws = wind[i];
    const mm = rain[i];
    // One missing value makes the hour unusable, so the whole day will fall short of 24.
    if (t == null || rh == null || ws == null || mm == null) return;
    const date = time.slice(0, 10);
    const hours = byDate.get(date) ?? [];
    hours.push({ time, tempC: t, humidityPct: rh, windSpeedMs: ws, precipitationMm: mm });
    byDate.set(date, hours);
  });

  const days: DailyWeather[] = [];
  const incompleteDates: string[] = [];
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

  for (const [date, hours] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    if (hours.length < FULL_DAY_HOURS) {
      incompleteDates.push(date);
      continue;
    }
    const temperatures = hours.map((h) => h.tempC);
    days.push({
      date,
      tempMeanC: mean(temperatures),
      tempMaxC: Math.max(...temperatures),
      tempMinC: Math.min(...temperatures),
      humidityMeanPct: mean(hours.map((h) => h.humidityPct)),
      precipitationMm: hours.reduce((sum, h) => sum + h.precipitationMm, 0),
      windSpeedMeanMs: mean(hours.map((h) => h.windSpeedMs)),
      hours,
    });
  }
  return { days, incompleteDates };
}
