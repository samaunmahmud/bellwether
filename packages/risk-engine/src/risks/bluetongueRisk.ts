import { addDays } from '../dates';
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
 * Bluetongue: whether the weather lets midges spread it.
 *
 * A midge that bites an infected animal can only pass the virus on once it has multiplied
 * inside the midge, and that depends on temperature. Carpenter et al. 2011 (PLoS ONE,
 * PMC3220716) measured about 0.017–0.021 of that development per degree-day above a minimum
 * of 11–13 °C. We use the middle of both, and The Pirbright Institute also quotes about 12 °C
 * as the daily mean needed. So the average warmth of the last four weeks gives the number of
 * days the virus needs, which is what the level is based on.
 *
 * When it turns too cool for that, midges infected earlier can still spread it for as long as
 * they live: Pirbright warned in October 2026 that this can last until early January.
 *
 * This is weather only. It doesn't know whether there is bluetongue nearby.
 */
export const BTV_MIN_C = 12;
export const BTV_RATE_PER_DEGREE_DAY = 0.019;
/** Days of past weather averaged, about as long as a midge is likely to live. */
export const BTV_WINDOW_DAYS = 28; // heuristic TODO(verify source)
export const BTV_HIGH_DAYS = 14; // heuristic TODO(verify source)
/** How long after the last warm spell infected midges may still be about (October to January). */
export const BTV_CARRY_OVER_DAYS = 90; // heuristic TODO(verify source)
/** Farmers Weekly, quoting a vet: midges are only active above this. */
export const MIDGE_ACTIVE_C = 4; // heuristic TODO(verify source)
/** The archive runs a week or so behind, so the window is judged on the days we have, if enough. */
const MIN_KNOWN_DAYS = 14;

/** Virus development per day at a daily mean temperature: 1 means finished in a day. */
export function developmentPerDay(tempMeanC: number): number {
  return Math.max(0, tempMeanC - BTV_MIN_C) * BTV_RATE_PER_DEGREE_DAY;
}

/** Days the virus needs in a midge at the average warmth of the window ending on `date`; null if unknown. */
export function daysToDevelop(temps: ReadonlyMap<string, number>, date: string): number | null {
  let known = 0;
  let total = 0;
  for (let back = 0; back < BTV_WINDOW_DAYS; back++) {
    const temp = temps.get(addDays(date, -back));
    if (temp === undefined) continue;
    known++;
    total += developmentPerDay(temp);
  }
  if (known < MIN_KNOWN_DAYS) return null;
  return total === 0 ? Infinity : known / total;
}

export function spreadLevel(days: number): RiskLevel {
  if (days <= BTV_HIGH_DAYS) return 'HIGH';
  return days <= BTV_WINDOW_DAYS ? 'MEDIUM' : 'LOW';
}

function temperatures(days: DailyWeather[], ctx: RiskContext): Map<string, number> {
  return new Map([...(ctx.history ?? []), ...days].map((d) => [d.date, d.tempMeanC]));
}

/** The latest date before `date`, within the carry-over, when midges could still pick the virus up and pass it on. */
function lastWarmDate(temps: ReadonlyMap<string, number>, date: string): string | null {
  for (let back = 1; back <= BTV_CARRY_OVER_DAYS; back++) {
    const earlier = addDays(date, -back);
    if (spreadLevel(daysToDevelop(temps, earlier) ?? Infinity) !== 'LOW') return earlier;
  }
  return null;
}

function assessDay(day: DailyWeather, temps: ReadonlyMap<string, number>): Omit<DailyRisk, 'date'> {
  const needed = daysToDevelop(temps, day.date);
  if (needed === null) {
    return { level: 'LOW', score: 0, reason: 'Not enough past weather to judge bluetongue spread' };
  }

  const score = clampScore((BTV_HIGH_DAYS / needed) * 70); // 70 at the start of High, 35 at Medium
  const level = spreadLevel(needed);
  if (level !== 'LOW') {
    const speed =
      level === 'HIGH' ? 'warm enough to spread quickly' : 'warm enough to spread slowly';
    return {
      level,
      score,
      reason: `At the last four weeks' temperatures the virus needs about ${Math.round(needed)} days to develop in a midge: ${speed}`,
    };
  }

  const warmUntil = lastWarmDate(temps, day.date);
  if (!warmUntil) {
    return { level, score, reason: 'Too cool for the virus to develop in midges' };
  }
  if (day.tempMeanC < MIDGE_ACTIVE_C) {
    return {
      level,
      score,
      reason: `Mean ${day.tempMeanC.toFixed(1)}°C: too cold for midges to be active`,
    };
  }
  return {
    level: 'MEDIUM',
    score: Math.max(score, 35),
    reason: `Now too cool for new spread, but midges infected before ${warmUntil} may still be biting`,
  };
}

/** FR-5.1: general husbandry checks only. Never products, doses or withdrawal periods. */
const CHECKS: SuggestedChecks = {
  MEDIUM: [
    'Look for fever, drooling, mouth sores, a swollen face or lameness',
    'Ask your vet whether vaccination suits your stock',
    'Check GOV.UK for bluetongue cases and movement rules before moving animals',
  ],
  HIGH: [
    'Check animals every day for fever, drooling, mouth sores, a swollen face or lameness',
    'Report any suspicion to APHA straight away: bluetongue is notifiable by law',
    'Ask your vet whether vaccination suits your stock',
    'Check GOV.UK for bluetongue cases and movement rules before moving animals',
  ],
};

export const bluetongueRisk: RiskModule = {
  checks: CHECKS,
  id: 'bluetongue',
  name: 'Bluetongue (midge weather)',
  category: 'farm',
  animals: ['sheep', 'cattle'],
  assess(days, ctx = {}) {
    const temps = temperatures(days, ctx);
    const housed = ctx.group?.housed ? ' (housed: fewer bites, but midges do come indoors)' : '';
    return days.map((day): DailyRisk => {
      const result = assessDay(day, temps);
      return { date: day.date, ...result, reason: result.reason + housed };
    });
  },
  /** Needs a livestock group and enough past weather. */
  appliesTo(ctx, days) {
    const first = days[0];
    if (!first || !ctx.group) return false;
    return daysToDevelop(temperatures(days, ctx), first.date) !== null;
  },
  historyRange(firstForecastDay) {
    return {
      start: addDays(firstForecastDay, -(BTV_CARRY_OVER_DAYS + BTV_WINDOW_DAYS)),
      end: addDays(firstForecastDay, -1),
    };
  },
};
