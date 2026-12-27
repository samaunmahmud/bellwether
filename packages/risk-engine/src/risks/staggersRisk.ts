import { addDays, daysBetween } from '../dates';
import { clampScore } from '../levels';
import type {
  DailyRisk,
  DailyWeather,
  RiskContext,
  RiskLevel,
  RiskModule,
  SuggestedChecks,
} from '../types';

/*
 * Hypomagnesaemia ("grass staggers") in grazing cattle and sheep.
 *
 * Magnesium is not stored in the body, so an animal depends on what it eats that day.
 * Two things the weather controls can cut that intake at the same time:
 *
 *   1. Lush, wet pasture. Fast-growing grass high in moisture and potassium holds little
 *      magnesium per kilo of dry matter, and potassium gets in the way of absorbing it.
 *      APHA linked its 29 April 2026 alert to "fast growing pastures that are high in
 *      moisture and potassium" after warm spring weather.
 *   2. Weather that stops them grazing. Cold, wet, windy days send stock into shelter
 *      instead of the sward, so they eat less of the grass that is there. Farm Health
 *      Online describes cases in cold, wet, windy weather with little sunshine and no
 *      shelter, rather than in severe prolonged cold.
 *
 * So the module looks for both: a lush wet sward over the past fortnight, and grazing
 * weather today. High risk needs the two together. Onset can be fast — sources describe
 * animals found dead — so nothing is carried over from one day to the next: each day is
 * judged on that day's weather and the fortnight behind it.
 *
 * Sources read 27 December 2026:
 *   - APHA EEDAS alert, "Hypomagnesaemia in cattle and sheep", 29 April 2026
 *     https://www.gov.uk/government/publications/alerts-for-vets-emerging-and-endemic-disease-alert-system-eedas/29-april-2026-hypomagnesaemia-in-cattle-and-sheep
 *   - Farm Health Online, "Magnesium Deficiency in Cattle"
 *     https://www.farmhealthonline.com/disease-management/cattle-diseases/magnesium-deficiency/
 *   - Scotland's Farm Advisory Service, "Magnesium Supplementation of Suckler Cows", 12 April 2021
 *     https://www.fas.scot/article/magnesium-supplementation-of-suckler-cows-are-you-covered/
 *
 * None of those sources gives weather thresholds as numbers: they describe the conditions
 * in words. Every number below is therefore our own reading of that description, not a
 * published figure, and each is marked TODO(verify source).
 *
 * History note: the archive request only returns daily fields, so past days have no soil
 * temperature and the growth count falls back to air temperature for them (said in the
 * reason). Past days have no wind either, but wind is only used for the day being judged.
 */

/** Soil (or air) temperature at or above which UK grass is taken to be growing, °C. */
export const GRASS_GROWTH_C = 6; // heuristic TODO(verify source)
/** How many days back the sward is judged over. */
export const FLUSH_WINDOW_DAYS = 14; // heuristic TODO(verify source)
/** Rain over that window for the sward to count as wet, mm. */
export const FLUSH_RAIN_MM = 30; // heuristic TODO(verify source)
/** Share of the window that must be growing days for the sward to count as lush. */
export const FLUSH_GROWTH_FRACTION = 0.7; // heuristic TODO(verify source)
/**
 * The fewest days of weather needed before the sward is judged at all. Without this, a
 * single wet day at the start of a forecast with no history behind it would read as a
 * lush fortnight.
 */
export const FLUSH_MIN_DAYS = 7; // heuristic TODO(verify source)
/**
 * How far behind the day being judged the newest reading in the window may be.
 *
 * The archive lags: the API asks for past weather only up to the last full week it has,
 * which can end 11 days before today (a five-day delay, then back to Sunday). A strict
 * fortnight would therefore be unjudgeable on the first forecast days, which is when it
 * matters most. So the window is the most recent FLUSH_WINDOW_DAYS days of weather on or
 * before the day, as long as the newest of them is within this reach, and the reason says
 * which day the sward was read up to. Grass growth and rainfall move over weeks, so a
 * window that ends a few days early still describes the sward the stock are grazing.
 */
export const SWARD_LAG_DAYS = 11;

/** Mean temperature below which stock are taken to shelter rather than graze, °C. */
export const GRAZING_COLD_C = 10; // heuristic TODO(verify source)
/** Rain on the day that counts as wet, mm. */
export const GRAZING_WET_MM = 5; // heuristic TODO(verify source)
/** Mean wind speed on the day that counts as windy, m/s. */
export const GRAZING_WINDY_MS = 7; // heuristic TODO(verify source)
/** How many of cold / wet / windy make a day one that keeps stock off the grass. */
export const GRAZING_FACTORS_FOR_SUPPRESSION = 2; // heuristic TODO(verify source)

/** The livestock classes the sources name: grazing adults, above all those in milk. */
const CLASSES_AT_RISK = ['EWES', 'DAIRY_COWS', 'BEEF_CATTLE'] as const;

/** Score bands, so the chart never shows a Medium day above a High one. */
const BAND: Record<RiskLevel, { min: number; max: number }> = {
  LOW: { min: 0, max: 33 },
  MEDIUM: { min: 34, max: 66 },
  HIGH: { min: 67, max: 100 },
};

export interface SwardWindow {
  /** Days in the window with a temperature reading at or above GRASS_GROWTH_C. */
  growingDays: number;
  /** Days in the window that had any reading at all. */
  daysSeen: number;
  /** Total rainfall over the window, mm. */
  rainMm: number;
  /** True when no soil reading was available for any day in the window. */
  airOnly: boolean;
}

/**
 * The growing-day count and rainfall over the most recent FLUSH_WINDOW_DAYS of weather on
 * or before `date`, reaching back up to SWARD_LAG_DAYS further when recent days are missing.
 */
export function swardWindow(date: string, days: readonly DailyWeather[]): SwardWindow {
  const reach = FLUSH_WINDOW_DAYS + SWARD_LAG_DAYS;
  const window = days
    .filter((d) => {
      const back = daysBetween(d.date, date);
      return back >= 0 && back < reach;
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, FLUSH_WINDOW_DAYS);

  let growingDays = 0;
  let rainMm = 0;
  let anySoil = false;
  for (const day of window) {
    const temp = day.soilTempMeanC ?? day.tempMeanC;
    if (day.soilTempMeanC !== undefined) anySoil = true;
    if (temp >= GRASS_GROWTH_C) growingDays += 1;
    rainMm += Math.max(0, day.precipitationMm);
  }
  return { growingDays, daysSeen: window.length, rainMm, airOnly: !anySoil };
}

/** 0–1: how far the window is towards a lush, wet sward. Needs both growth and moisture. */
export function flushScore(window: SwardWindow): number {
  if (window.daysSeen < FLUSH_MIN_DAYS) return 0;
  const growth = window.growingDays / window.daysSeen;
  const wet = Math.min(1, window.rainMm / FLUSH_RAIN_MM);
  return growth * wet;
}

export function isFlush(window: SwardWindow): boolean {
  if (window.daysSeen < FLUSH_MIN_DAYS) return false;
  return (
    window.growingDays / window.daysSeen >= FLUSH_GROWTH_FRACTION && window.rainMm >= FLUSH_RAIN_MM
  );
}

export interface GrazingWeather {
  cold: boolean;
  wet: boolean;
  windy: boolean;
  /** True when the day has no wind reading, so `windy` could not be judged. */
  windUnknown: boolean;
}

export function grazingWeather(day: DailyWeather): GrazingWeather {
  const wind = day.windSpeedMeanMs;
  return {
    cold: day.tempMeanC < GRAZING_COLD_C,
    wet: day.precipitationMm >= GRAZING_WET_MM,
    windy: wind !== undefined && wind >= GRAZING_WINDY_MS,
    windUnknown: wind === undefined,
  };
}

export function suppressionCount(w: GrazingWeather): number {
  return Number(w.cold) + Number(w.wet) + Number(w.windy);
}

export function isSuppressed(w: GrazingWeather): boolean {
  return suppressionCount(w) >= GRAZING_FACTORS_FOR_SUPPRESSION;
}

export function staggersLevel(flush: boolean, suppressed: boolean): RiskLevel {
  if (flush && suppressed) return 'HIGH';
  return flush || suppressed ? 'MEDIUM' : 'LOW';
}

const OUTCOME: Record<RiskLevel, string> = {
  LOW: 'low staggers risk',
  MEDIUM: 'some staggers risk',
  HIGH: 'high staggers risk: grazing stock may not be taking in enough magnesium',
};

function swardPhrase(window: SwardWindow, flush: boolean): string {
  if (window.daysSeen < FLUSH_MIN_DAYS) {
    const days = window.daysSeen === 1 ? '1 day' : `${window.daysSeen} days`;
    return `Sward unknown: only ${days} of weather behind this day`;
  }
  const source = window.airOnly ? 'air' : 'soil';
  // The day count says how much weather was behind this day, which the archive's lag changes.
  const counts =
    `${window.growingDays} of ${window.daysSeen} days above ${GRASS_GROWTH_C}°C ` +
    `(${source}), ${window.rainMm.toFixed(0)} mm rain`;
  return flush ? `Sward lush and wet: ${counts}` : `Sward not in flush: ${counts}`;
}

function todayPhrase(day: DailyWeather, w: GrazingWeather): string {
  const wind = w.windUnknown ? 'no wind data' : `wind ${day.windSpeedMeanMs!.toFixed(1)} m/s`;
  const readings = `${day.tempMeanC.toFixed(1)}°C, ${day.precipitationMm.toFixed(1)} mm rain, ${wind}`;
  const parts = [w.cold && 'cold', w.wet && 'wet', w.windy && 'windy'].filter(Boolean);
  const words = parts.length === 0 ? 'fair for grazing' : parts.join(' and ');
  return `${words} today (${readings})`;
}

/** Put the index inside the level's band, so chart heights follow the levels. */
function bandedScore(index: number, level: RiskLevel): number {
  const { min, max } = BAND[level];
  return clampScore(Math.min(max, Math.max(min, index)));
}

function assessDays(days: DailyWeather[], ctx: RiskContext): DailyRisk[] {
  // The sward window may reach back before the forecast, so judge against history too.
  const timeline = [...(ctx.history ?? []), ...days];

  return days.map((day): DailyRisk => {
    const window = swardWindow(day.date, timeline);
    const weather = grazingWeather(day);
    const flush = isFlush(window);
    const suppressed = isSuppressed(weather);
    const level = staggersLevel(flush, suppressed);

    const index = 50 * flushScore(window) + 50 * (suppressionCount(weather) / 3);
    let reason =
      `${swardPhrase(window, flush)}; ` + `${todayPhrase(day, weather)}: ${OUTCOME[level]}`;
    if (ctx.group?.housed) reason += ' (housed: stock indoors are not grazing this sward)';

    return { date: day.date, level, score: bandedScore(index, level), reason };
  });
}

/** FR-5.1: general husbandry checks only. Never products, doses or withdrawal periods. */
const CHECKS: SuggestedChecks = {
  MEDIUM: [
    'Check that magnesium supplementation is in place before and after turnout',
    'Make sure fields have shelter, and that stock are still grazing in bad weather',
  ],
  HIGH: [
    'Speak to your vet or adviser about magnesium cover for these groups',
    'Check grazing stock often, especially cows and ewes in milk',
    'Watch for twitching, a high head, staggering or an animal apart from the group',
    'Avoid moving or holding stock off feed on these days',
  ],
};

export const staggersRisk: RiskModule = {
  checks: CHECKS,
  id: 'staggers',
  name: 'Grass staggers (low magnesium)',
  category: 'farm',
  animals: ['cattle', 'sheep'],
  assess(days, ctx = {}) {
    return assessDays(days, ctx);
  },
  /** Grazing adult groups only: the classes the sources name. */
  appliesTo(ctx) {
    const g = ctx.group;
    if (!g) return false;
    if (g.species !== 'cattle' && g.species !== 'sheep') return false;
    return CLASSES_AT_RISK.includes(g.livestockClass as (typeof CLASSES_AT_RISK)[number]);
  },
  /**
   * The days before the forecast the first forecast day's sward window may need, including
   * the reach that covers a lagging archive.
   */
  historyRange(firstForecastDay) {
    return {
      start: addDays(firstForecastDay, -(FLUSH_WINDOW_DAYS - 1 + SWARD_LAG_DAYS)),
      end: addDays(firstForecastDay, -1),
    };
  },
};
