import { daysBetween } from '../dates';
import { clampScore, LEVEL_SCORE } from '../levels';
import type {
  DailyRisk,
  DailyWeather,
  RiskContext,
  RiskLevel,
  RiskModule,
  SuggestedChecks,
} from '../types';

/*
 * Nematodirus battus in lambs: spring hatch risk from soil temperature.
 *
 * Eggs left on pasture by last year's lambs overwinter and hatch together once the soil
 * warms after the cold, putting young lambs grazing that pasture at risk.
 *
 * SCOPS: hatching follows "a period of chill followed by a mean day/night temperature of more
 * than 10 °C, but below 17 °C" (Internal Parasites technical manual, §2.3.1), which is the rule
 * behind the SCOPS Nematodirus Forecast. Above the upper figure the synchronising stimulus is
 * gone, so a warm spell late in the season no longer starts a mass hatch; larvae from a hatch
 * that has already happened are still counted, by the carry-over below.
 *
 * Van Dijk & Morgan (Parasites & Vectors, 2020) found eggs from 90 UK farms varying from 0 to
 * 87% hatching with no chill at all, so the chill is treated as usual rather than required: the
 * module looks only at the warming, which is the part a forecast can see.
 *
 * We use Open-Meteo's 6 cm soil temperature (daily mean of the hourly values), or the mean
 * air temperature when there is no soil reading. Only the forecast days are looked at, so a
 * hatch that started before the forecast isn't seen (docs/decisions.md).
 */
/** Warming towards the trigger: ours, to give a day's warning before the hatch figure. */
export const NEMATODIRUS_WARMING_C = 8;
/** SCOPS: a mean day/night temperature above this hatches the overwintered eggs. */
export const NEMATODIRUS_HATCH_C = 10;
/** SCOPS: and below this. Warmer than this, and the hatch is no longer synchronised. */
export const NEMATODIRUS_MAX_HATCH_C = 17;
/** Days after a likely hatch that larvae are treated as still on pasture. heuristic TODO(verify source) */
export const HATCH_CARRY_OVER_DAYS = 14;
// The usual spring hatch period, in months (1–12). heuristic TODO(verify source)
const SEASON_FIRST_MONTH = 3; // March
const SEASON_LAST_MONTH = 6; // June

// Range used to map the temperature onto the 0–100 chart score.
const SCORE_MIN_C = 5;
const SCORE_MAX_C = 12;

export function hatchLevel(tempC: number): RiskLevel {
  if (tempC < NEMATODIRUS_WARMING_C) return 'LOW';
  if (tempC < NEMATODIRUS_HATCH_C) return 'MEDIUM';
  // Above the ceiling the eggs are not hatching together any more, so the day on its own is not
  // a mass-hatch day. A hatch earlier in the forecast still carries over.
  return tempC <= NEMATODIRUS_MAX_HATCH_C ? 'HIGH' : 'MEDIUM';
}

export function inHatchSeason(date: string): boolean {
  const month = Number(date.slice(5, 7));
  return month >= SEASON_FIRST_MONTH && month <= SEASON_LAST_MONTH;
}

const OUTCOME: Record<RiskLevel, string> = {
  LOW: 'too cold for a mass hatch',
  MEDIUM: `warming towards the ${NEMATODIRUS_HATCH_C}°C hatch trigger`,
  HIGH: `at or above the ${NEMATODIRUS_HATCH_C}°C hatch trigger: mass hatch likely`,
};

/** Said instead when the day is past the ceiling the hatch needs. */
const TOO_WARM = `above ${NEMATODIRUS_MAX_HATCH_C}°C: too warm for eggs to hatch together`;

function temperature(day: DailyWeather): { tempC: number; label: string } {
  if (day.soilTempMeanC !== undefined) {
    return { tempC: day.soilTempMeanC, label: `Soil ${day.soilTempMeanC.toFixed(1)}°C` };
  }
  return { tempC: day.tempMeanC, label: `Air ${day.tempMeanC.toFixed(1)}°C (no soil reading)` };
}

function assessDays(days: DailyWeather[], ctx: RiskContext): DailyRisk[] {
  let hatchDate: string | null = null;

  return days.map((day): DailyRisk => {
    if (!inHatchSeason(day.date)) {
      return {
        date: day.date,
        level: 'LOW',
        score: LEVEL_SCORE.LOW,
        reason: 'Outside the spring hatch period (March–June)',
      };
    }

    const { tempC, label } = temperature(day);
    let level = hatchLevel(tempC);
    let score = clampScore(((tempC - SCORE_MIN_C) / (SCORE_MAX_C - SCORE_MIN_C)) * 100);
    let reason: string;

    if (hatchDate && daysBetween(hatchDate, day.date) > HATCH_CARRY_OVER_DAYS) hatchDate = null;
    if (level === 'HIGH') {
      hatchDate ??= day.date;
      reason = `${label}, ${OUTCOME.HIGH}`;
    } else if (hatchDate) {
      level = 'HIGH';
      score = Math.max(score, LEVEL_SCORE.HIGH);
      reason = `${label}, but a hatch was likely from ${hatchDate}: larvae may still be on pasture`;
    } else if (level === 'MEDIUM' && tempC > NEMATODIRUS_MAX_HATCH_C) {
      reason = `${label}, ${TOO_WARM}`;
    } else {
      reason = `${label}: ${OUTCOME[level]}`;
    }

    if (ctx.group?.housed) reason += " (housed: lambs indoors aren't grazing)";
    return { date: day.date, level, score, reason };
  });
}

/** FR-5.1: general husbandry checks only. Never products, doses or withdrawal periods. */
const CHECKS: SuggestedChecks = {
  MEDIUM: [
    'Plan to keep young lambs off pasture grazed by lambs last spring',
    'Watch young lambs for scouring or dullness',
  ],
  HIGH: [
    'Speak to your vet or adviser about nematodirus risk for your lambs',
    'Move young lambs off pasture grazed by lambs last spring where possible',
    'Check lambs often for sudden scouring, dullness or thirst',
  ],
};

export const nematodirusRisk: RiskModule = {
  checks: CHECKS,
  id: 'nematodirus',
  name: 'Nematodirus hatch (lambs)',
  category: 'farm',
  animals: ['sheep'],
  assess(days, ctx = {}) {
    return assessDays(days, ctx);
  },
  /** Only for sheep groups with lambs at grass, when the forecast touches the hatch period. */
  appliesTo(ctx, days) {
    const g = ctx.group;
    if (g?.species !== 'sheep') return false;
    if (!g.lambsAtGrassThisSpring && g.livestockClass !== 'LAMBS') return false;
    return days.some((d) => inHatchSeason(d.date));
  },
};
