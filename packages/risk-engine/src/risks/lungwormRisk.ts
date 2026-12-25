import { addDays } from '../dates';
import { clampScore, LEVEL_SCORE } from '../levels';
import type { DailyRisk, DailyWeather, RiskLevel, RiskModule, SuggestedChecks } from '../types';

/*
 * Lungworm (husk) in cattle: how much larval load the weather has been putting on pasture.
 *
 * Dictyocaulus viviparus larvae develop in the dung pat and have to get out of it onto the
 * grass before they can be eaten. Two routes do that, and both are weather-driven: the
 * fungus Pilobolus, which grows on the pat and fires its spore capsules (carrying larvae)
 * onto the surrounding grass, and plain rain splash, which breaks the pat up.
 *
 * The parameters below come from a published model fitted to UK data:
 *   McCarthy, G. et al. (2022) "Predicting the unpredictable? A climate-based model of the
 *   timing of peak pasture infectivity for Dictyocaulus viviparus", Veterinary Parasitology
 *   309:109770. https://doi.org/10.1016/j.vetpar.2022.109770
 * It reports larval development above 1.4 °C, a minimum temperature for Pilobolus migration
 * of 8.8 °C (peaking at 20.0 °C, stopping by 30.7 °C), and that "2 mm total daily rainfall
 * is sufficient to disrupt the dung and allow rain splash dispersal of L3 larvae onto
 * pasture". That paper's point is the lag: it "predicted high levels of larval abundance on
 * pasture 46 days (38–52 days) before a rise in antibody levels and 22–26 days before the
 * onset of clinical signs". So this module is an early warning about pasture, not a report
 * of sick cattle — by the time animals cough, the loading happened weeks ago.
 *
 * The season and the at-risk groups follow COWS (Control of Worms Sustainably), "Control of
 * lungworm in cattle", September 2023: outbreaks run "generally from June until November,
 * but most commonly from July until September", and the disease is "more prevalent in
 * wetter, western areas of Britain", with "wet summers" listed as a high-risk condition
 * because "wet weather also promotes the release of larvae from the faecal pat", while
 * "high summer temperatures limit larvae development and survival on pasture".
 * https://www.cattleparasites.org.uk/media/29/download/lungworm-240823.pdf
 *
 * The window length and the two bands are OUR heuristics, not the paper's: the paper outputs
 * larval counts per hectare from a full population model, which needs inputs Bellwether does
 * not have (turnout date, stocking rate, how much the herd is shedding). See docs/decisions.md.
 */

/** Larval development stops below this. McCarthy et al. 2022: "development occurred above 1.4oC". */
export const LUNGWORM_DEVELOPMENT_MIN_C = 1.4;
/** Pilobolus migration: minimum, peak and maximum mean daily temperature (McCarthy et al. 2022). */
export const PILOBOLUS_MIN_C = 8.8;
export const PILOBOLUS_PEAK_C = 20.0;
export const PILOBOLUS_MAX_C = 30.7;
/** Rain splash needs at least this much rain in the day (McCarthy et al. 2022, Table 2). */
export const RAIN_SPLASH_MM = 2;
/**
 * How much of a day's dispersal rain splash alone accounts for, when it is too cold or too
 * hot for Pilobolus. Splash moves larvae a few centimetres; Pilobolus throws them much
 * further, so splash is given the smaller share. heuristic TODO(verify source)
 */
export const RAIN_SPLASH_WEIGHT = 0.5;
/**
 * Days of weather summed into the index. Covers the five to seven days larvae need to reach
 * L3 "under optimal conditions" (COWS) plus the weeks over which a pat keeps releasing them.
 * heuristic TODO(verify source)
 */
export const LUNGWORM_WINDOW_DAYS = 28;
/**
 * The fewest days of weather the window needs before a level above Low is given. A couple of
 * wet days is not four weeks of loading, and saying "unknown" beats overstating it.
 * heuristic TODO(verify source)
 */
export const LUNGWORM_MIN_WINDOW_DAYS = 7;
/**
 * Bands on the mean daily dispersal across the window (0–1). Set so that a dry UK summer
 * month stays Low and a wet one reaches Medium or High, because rain days are what the
 * guidance keys on. heuristic TODO(verify source)
 */
export const LUNGWORM_MEDIUM = 0.2;
export const LUNGWORM_HIGH = 0.35;
/** Lag from peak pasture infectivity to clinical signs, in days (McCarthy et al. 2022). */
export const SIGNS_LAG_MIN_DAYS = 22;
export const SIGNS_LAG_MAX_DAYS = 26;
/**
 * How far past the first forecast day the season is still worth fetching history for. The app
 * asks for 14 days; a little more costs nothing and keeps this from depending on that exactly.
 */
export const SEASON_LOOKAHEAD_DAYS = 16;
/** The risk season, in months (1–12), from COWS: June until November. */
const SEASON_FIRST_MONTH = 6;
const SEASON_LAST_MONTH = 11;

/**
 * How suitable a day's mean temperature is for Pilobolus to carry larvae out of the pat:
 * 0 below 8.8 °C, rising to 1 at 20.0 °C, back to 0 at 30.7 °C.
 */
export function pilobolusFactor(tempC: number): number {
  if (tempC <= PILOBOLUS_MIN_C || tempC >= PILOBOLUS_MAX_C) return 0;
  if (tempC <= PILOBOLUS_PEAK_C) {
    return (tempC - PILOBOLUS_MIN_C) / (PILOBOLUS_PEAK_C - PILOBOLUS_MIN_C);
  }
  return (PILOBOLUS_MAX_C - tempC) / (PILOBOLUS_MAX_C - PILOBOLUS_PEAK_C);
}

/**
 * A day's larval dispersal onto grass, 0–1. Nothing moves without rain to break up or soften
 * the pat, and nothing develops below 1.4 °C; given both, Pilobolus carries more than splash.
 */
export function dailyDispersal(day: DailyWeather): number {
  if (day.tempMeanC < LUNGWORM_DEVELOPMENT_MIN_C) return 0;
  if (day.precipitationMm < RAIN_SPLASH_MM) return 0;
  return Math.max(RAIN_SPLASH_WEIGHT, pilobolusFactor(day.tempMeanC));
}

export function lungwormLevel(index: number): RiskLevel {
  if (index < LUNGWORM_MEDIUM) return 'LOW';
  return index < LUNGWORM_HIGH ? 'MEDIUM' : 'HIGH';
}

export function inLungwormSeason(date: string): boolean {
  const month = Number(date.slice(5, 7));
  return month >= SEASON_FIRST_MONTH && month <= SEASON_LAST_MONTH;
}

export interface DispersalWindow {
  /** Mean daily dispersal across the days found, 0–1 */
  index: number;
  /** Days of weather actually found in the window */
  daysFound: number;
  /** Days in the window with at least RAIN_SPLASH_MM of rain and warm enough to develop */
  dispersalDays: number;
  rainMm: number;
}

/**
 * Sums the dispersal of the LUNGWORM_WINDOW_DAYS up to and including `endDate`.
 * Divides by the days actually found, so a short history reads as a shorter window rather
 * than a quiet one; `daysFound` lets the caller say so.
 */
export function dispersalWindow(weather: DailyWeather[], endDate: string): DispersalWindow {
  const start = addDays(endDate, -(LUNGWORM_WINDOW_DAYS - 1));
  const window = weather.filter((d) => d.date >= start && d.date <= endDate);
  const total = window.reduce((sum, d) => sum + dailyDispersal(d), 0);
  return {
    index: window.length > 0 ? total / window.length : 0,
    daysFound: window.length,
    dispersalDays: window.filter((d) => dailyDispersal(d) > 0).length,
    rainMm: window.reduce((sum, d) => sum + d.precipitationMm, 0),
  };
}

const OUTCOME: Record<RiskLevel, string> = {
  LOW: 'little larval movement onto the grass',
  MEDIUM: 'larvae are moving onto the grass',
  HIGH: 'heavy larval movement onto the grass',
};

function describe(window: DispersalWindow, date: string): { level: RiskLevel; reason: string } {
  const level = lungwormLevel(window.index);
  const span = window.daysFound < LUNGWORM_WINDOW_DAYS ? `${window.daysFound} days` : '4 weeks';
  let reason =
    `${window.dispersalDays} of the last ${span} moved larvae onto pasture ` +
    `(${Math.round(window.rainMm)} mm rain): ${OUTCOME[level]}`;

  if (level !== 'LOW') {
    const from = addDays(date, SIGNS_LAG_MIN_DAYS);
    const to = addDays(date, SIGNS_LAG_MAX_DAYS);
    reason += `. Coughing would follow around ${from} to ${to}, so act now, not then`;
  }
  return { level, reason };
}

/** FR-5.1: general husbandry checks only. Never products, doses or withdrawal periods. */
const CHECKS: SuggestedChecks = {
  MEDIUM: [
    'Listen to grazing cattle at rest for coughing, especially first-season grazers',
    'Ask your vet about vaccination now: a course needs about six weeks before cattle meet challenge',
  ],
  HIGH: [
    'Speak to your vet about lungworm now, not when cattle start coughing',
    'Listen to the group at rest and after moving them, and watch for raised breathing',
    'Consider moving first-season grazers to pasture that has not carried cattle this season',
    'Bought-in and adult cattle can get husk too if they missed early exposure',
  ],
};

export const lungwormRisk: RiskModule = {
  checks: CHECKS,
  id: 'lungworm',
  name: 'Lungworm pasture loading (cattle)',
  category: 'farm',
  animals: ['cattle'],
  assess(days, ctx = {}) {
    const weather = [...(ctx.history ?? []), ...days];

    return days.map((day): DailyRisk => {
      if (!inLungwormSeason(day.date)) {
        return {
          date: day.date,
          level: 'LOW',
          score: LEVEL_SCORE.LOW,
          reason: 'Outside the lungworm season (June–November)',
        };
      }

      const window = dispersalWindow(weather, day.date);
      if (window.daysFound < LUNGWORM_MIN_WINDOW_DAYS) {
        const found = window.daysFound === 0 ? 'No weather' : `Only ${window.daysFound} days`;
        return {
          date: day.date,
          level: 'LOW',
          score: 0,
          reason:
            `${found} for the four weeks before this day, ` +
            'so how loaded the pasture is cannot be said',
        };
      }

      const { level, reason } = describe(window, day.date);
      const score = clampScore((window.index / LUNGWORM_HIGH) * LEVEL_SCORE.HIGH);
      return {
        date: day.date,
        level,
        score,
        reason: ctx.group?.housed ? `${reason} (housed: these cattle are not grazing)` : reason,
      };
    });
  },
  /** Cattle at grass, when the forecast touches the season. Housed cattle are not grazing. */
  appliesTo(ctx, days) {
    const g = ctx.group;
    if (g?.species !== 'cattle' || g.housed) return false;
    return days.some((d) => inLungwormSeason(d.date));
  },
  /**
   * The four weeks before the forecast, so the first forecast day has a full window.
   * Nothing when the season is out of reach of the forecast: the caller works the range out
   * before it knows whether a module applies, so without this the app would ask the weather
   * archive for four extra weeks all winter and never use them.
   */
  historyRange(firstForecastDay) {
    const inReach =
      inLungwormSeason(firstForecastDay) ||
      inLungwormSeason(addDays(firstForecastDay, SEASON_LOOKAHEAD_DAYS));
    if (!inReach) return null;
    return {
      start: addDays(firstForecastDay, -LUNGWORM_WINDOW_DAYS),
      end: addDays(firstForecastDay, -1),
    };
  },
};
