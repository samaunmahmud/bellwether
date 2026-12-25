import { daysBetween } from '../dates';
import { clampScore, raiseLevel } from '../levels';
import type {
  DailyRisk,
  DailyWeather,
  HourlyWeather,
  RiskContext,
  RiskLevel,
  RiskModule,
  SuggestedChecks,
} from '../types';

/**
 * FR-3.7: is it too hot to move this group?
 *
 * Separate from cattle heat stress, which asks how the weather feels to animals standing in a
 * field. This module asks a different question: if you put them on a lorry, does the journey
 * meet the guidance for transporting animals in hot weather?
 *
 * Thresholds and where they come from:
 *
 * - 30°C: DEFRA tells transporters to "not transport animals in temperatures over 30°C"
 *   without a temperature-controlled vehicle.
 *   Source: GOV.UK, "Keeping farm animals and horses in extreme weather", last updated
 *   19 June 2025. https://www.gov.uk/guidance/keeping-farm-animals-and-horses-in-extreme-weather
 *   NOTE: this is government *guidance*, not a numeric limit written into law. The offence in
 *   law is transporting animals in a way likely to cause injury or unnecessary suffering.
 *   We could not read the text of the Welfare of Animals (Transport) (England) Order 2006 to
 *   confirm its wording, so this module never claims a journey is illegal — only that it is
 *   outside the guidance.
 *
 * - "Feels like": DEFRA also says to "check the 'feels like' temperature for the intended route
 *   if humidity is high" (same page). It gives no number, so we apply the same 30°C to the
 *   apparent temperature.
 *
 * - Reduce stocking density by at least 30%, increase headroom, park in shade at stops, travel
 *   early morning or overnight: all from the same GOV.UK page.
 *
 * - Avoid "mid-morning through to mid-afternoon", and reduce density further (or don't travel)
 *   for sheep in full fleece: NFU Cymru, "Transporting livestock in hot weather", dated
 *   8 July 2026.
 *   https://www.nfu-cymru.org.uk/news-and-information/transporting-livestock-in-hot-weather-advice-and-guidance/
 *
 * - Long journeys (over 8 hours) additionally need a vehicle whose ventilation can hold
 *   5–30°C (±5°C) inside. That is a vehicle specification rather than a forecast question, so
 *   this module does not score it; it is noted in the README.
 *   Source: Welsh Government, "Welfare of Animals During Transport: Road Vehicle and Trailer
 *   Specification", citing Regulation (EC) 1/2005 Annex I Chapter VI 3.1–3.2.
 */

/** DEFRA guidance: do not transport above this without a temperature-controlled vehicle. */
export const TRANSPORT_GUIDANCE_MAX_C = 30;

/**
 * How close to the guidance limit counts as a day to plan around.
 * Our own planning margin, not from any source.
 * heuristic TODO(verify source)
 */
export const TRANSPORT_MARGIN_C = 3;

/** DEFRA: reduce stocking density by at least this much in hot weather. */
export const TRANSPORT_DENSITY_CUT_PCT = 30;

/**
 * Fleece regrowth after which a shorn flock is treated as being in full fleece again (~6 weeks),
 * the same regrowth heuristic the blowfly module uses.
 * heuristic TODO(verify source)
 */
export const TRANSPORT_FULL_FLEECE_DAYS = 42;

/** Range used to map temperature onto the 0–100 chart score. */
const SCORE_MIN_C = 15;
const SCORE_MAX_C = 35;

/**
 * Apparent temperature ("feels like"), the Bureau of Meteorology's non-radiation form of
 * Steadman (1984):
 *
 *   AT = Ta + 0.33e - 0.70ws - 4.00
 *   e  = (RH/100) x 6.105 x exp(17.27Ta / (237.7 + Ta))
 *
 * with Ta in °C, RH in %, and wind speed in m/s at 10 m. Checked against ECMWF's thermofeel
 * 2.3.0 (`calculate_apparent_temperature`), which implements the same formula independently.
 */
export function apparentTemperatureC(
  tempC: number,
  humidityPct: number,
  windSpeedMs: number,
): number {
  const vapourPressureHpa =
    (humidityPct / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
  return tempC + 0.33 * vapourPressureHpa - 0.7 * windSpeedMs - 4;
}

/** "2026-07-01T15:00" → "3pm" */
function clockHour(time: string): string {
  const hour = Number(time.slice(11, 13));
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}${hour < 12 ? 'am' : 'pm'}`;
}

interface Peak {
  /** Highest air temperature of the day, °C */
  airC: number;
  /** Highest apparent temperature of the day, °C */
  feelsC: number;
  /** When the air temperature peaked, e.g. "3pm", or null without hourly data */
  airAt: string | null;
  /** When the apparent temperature peaked, or null without hourly data */
  feelsAt: string | null;
  /** When it is above the guidance, e.g. "from 11am to 5pm" or "at 2pm", or null if never */
  hotWindow: string | null;
}

const maxBy = <T>(items: readonly T[], value: (item: T) => number): T =>
  items.reduce((best, item) => (value(item) > value(best) ? item : best));

/** "at 2pm" for a single hour, "from 11am to 5pm" for the envelope of several. */
function windowPhrase(hot: readonly HourlyWeather[]): string | null {
  if (hot.length === 0) return null;
  const first = clockHour(hot[0]!.time);
  const last = clockHour(hot.at(-1)!.time);
  return first === last ? `at ${first}` : `from ${first} to ${last}`;
}

function hourlyPeak(hours: readonly HourlyWeather[]): Peak {
  const feels = hours.map((h) => apparentTemperatureC(h.tempC, h.humidityPct, h.windSpeedMs));
  const airHour = maxBy(hours, (h) => h.tempC);
  const feelsIndex = feels.indexOf(Math.max(...feels));

  const over = hours
    .map((h, i) =>
      h.tempC > TRANSPORT_GUIDANCE_MAX_C || feels[i]! > TRANSPORT_GUIDANCE_MAX_C ? i : -1,
    )
    .filter((i) => i >= 0);

  return {
    airC: airHour.tempC,
    feelsC: Math.max(...feels),
    airAt: clockHour(airHour.time),
    feelsAt: clockHour(hours[feelsIndex]!.time),
    hotWindow: windowPhrase(over.map((i) => hours[i]!)),
  };
}

/**
 * Without hourly data: the day's maximum temperature with mean humidity. Wind is often missing
 * too, and still air gives the highest apparent temperature, so missing wind is treated as calm.
 */
function dailyPeak(day: DailyWeather): Peak {
  const feels = apparentTemperatureC(day.tempMaxC, day.humidityMeanPct, day.windSpeedMeanMs ?? 0);
  return { airC: day.tempMaxC, feelsC: feels, airAt: null, feelsAt: null, hotWindow: null };
}

export function peakFor(day: DailyWeather): Peak {
  return day.hours?.length ? hourlyPeak(day.hours) : dailyPeak(day);
}

const at = (hour: string | null) => (hour === null ? '' : ` around ${hour}`);
const round1 = (value: number) => value.toFixed(1);

/** Why a flock's fleece matters on a hot travel day, or null if it doesn't. */
function fleeceNote(date: string, ctx: RiskContext): string | null {
  if (ctx.group?.species !== 'sheep') return null;
  const shorn = ctx.group.lastShearingDate;
  if (!shorn) return 'no shearing date is recorded, so the flock may be in full fleece';
  const days = daysBetween(shorn, date);
  return days > TRANSPORT_FULL_FLEECE_DAYS
    ? `the flock was shorn ${days} days ago and may be in full fleece`
    : null;
}

function assessDay(day: DailyWeather, ctx: RiskContext): DailyRisk {
  const peak = peakFor(day);
  const watchFrom = TRANSPORT_GUIDANCE_MAX_C - TRANSPORT_MARGIN_C;

  let level: RiskLevel;
  let reason: string;

  if (peak.airC > TRANSPORT_GUIDANCE_MAX_C) {
    level = 'HIGH';
    reason =
      `Peak ${round1(peak.airC)}°C${at(peak.airAt)}: above the ${TRANSPORT_GUIDANCE_MAX_C}°C ` +
      'guidance for transporting animals without a temperature-controlled vehicle';
    if (peak.hotWindow) reason += `; over the limit ${peak.hotWindow}`;
  } else if (peak.feelsC > TRANSPORT_GUIDANCE_MAX_C) {
    level = 'MEDIUM';
    reason =
      `Peak ${round1(peak.airC)}°C${at(peak.airAt)}, but feels like ` +
      `${round1(peak.feelsC)}°C${at(peak.feelsAt)} once humidity is counted: at the ` +
      `${TRANSPORT_GUIDANCE_MAX_C}°C transport guidance`;
    // In this branch the air never passes the limit, so every hour in the window is one
    // that only the humidity pushes over.
    if (peak.hotWindow) reason += `; it feels over the limit ${peak.hotWindow}`;
  } else if (peak.airC >= watchFrom) {
    level = 'MEDIUM';
    reason =
      `Peak ${round1(peak.airC)}°C${at(peak.airAt)}: within ${TRANSPORT_MARGIN_C}°C of the ` +
      `${TRANSPORT_GUIDANCE_MAX_C}°C transport guidance`;
  } else {
    level = 'LOW';
    reason = `Peak ${round1(peak.airC)}°C${at(peak.airAt)}: no transport heat concern`;
  }

  if (level !== 'LOW') {
    const fleece = fleeceNote(day.date, ctx);
    if (fleece) {
      if (level === 'MEDIUM') level = raiseLevel(level);
      reason += `; ${fleece}`;
    }
  }

  return {
    date: day.date,
    level,
    score: clampScore(((peak.airC - SCORE_MIN_C) / (SCORE_MAX_C - SCORE_MIN_C)) * 100),
    reason,
  };
}

/** FR-5.1: general husbandry checks only. Never products, doses or withdrawal periods. */
const CHECKS: SuggestedChecks = {
  MEDIUM: [
    'Plan any journey for the early morning or overnight, not mid-morning to mid-afternoon',
    'Check the vehicle has working ventilation and water before loading',
  ],
  HIGH: [
    'Do not travel without a temperature-controlled vehicle; postpone to a cooler day if you can',
    `Reduce stocking density by at least ${TRANSPORT_DENSITY_CUT_PCT}% and increase headroom`,
    'Keep the vehicle moving, and park in shade at any stop',
  ],
};

/** The hottest the forecast gets, by the same reading the module scores. */
export function transportHeatApplies(days: readonly DailyWeather[]): boolean {
  const watchFrom = TRANSPORT_GUIDANCE_MAX_C - TRANSPORT_MARGIN_C;
  return days.some((day) => {
    const peak = peakFor(day);
    return peak.airC >= watchFrom || peak.feelsC > TRANSPORT_GUIDANCE_MAX_C;
  });
}

export const transportHeatRisk: RiskModule = {
  checks: CHECKS,
  id: 'transport-heat',
  name: 'Too hot to travel',
  category: 'farm',
  animals: ['cattle', 'sheep'],
  assess(days, ctx = {}) {
    return days.map((day) => assessDay(day, ctx));
  },
  // Most of the year nothing comes near the limit, so the module stays out of the way.
  appliesTo(_ctx, days) {
    return transportHeatApplies(days);
  },
};
