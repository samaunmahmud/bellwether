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
 * Calf cold stress: when it is cold enough that a young calf has to burn feed to stay warm.
 *
 * Below its lower critical temperature (LCT) a calf can no longer hold its body temperature
 * by ordinary means, so energy that would have gone into growth goes into keeping warm, and
 * a cold, draughty, damp calf is the one that gets pneumonia.
 *
 * The LCT is not one number. AHDB's "Managing calves in cold weather" (produced with the
 * Royal Veterinary College) gives it by age and by air speed at calf height, citing
 * Webster (1981):
 *
 *            air speed 0.2 m/s   air speed 2.0 m/s
 *   newborn (35 kg)      9 °C              17 °C
 *   1 month  (50 kg)     0 °C               9 °C
 *
 * We read that table as a plane and interpolate across it: linear in age between day 0 and
 * day 28, linear in air speed between 0.2 and 2.0 m/s, and flat outside those ranges. The
 * table has four corners and no more, so anything between them is our reading of it, not a
 * figure AHDB published.
 *
 * AHDB also gives rules of thumb that do not agree with its own table: "less than 3 weeks of
 * age is between 10-15 °C", and over 3 weeks "between 6-10 °C" in the 2015 PDF but "5-10 °C"
 * on the current web page. Those ranges fold a typical air speed into one figure. We follow
 * the table because it says what air speed it assumes; see docs/thresholds.md.
 *
 * Air speed is the weak point. The table measures air speed at calf height inside a shed,
 * and the forecast gives wind at 10 m in open air, which is a different thing. What we do
 * with that is set out in `airSpeedForGroup` below.
 */

/** The four corners of AHDB's Table 1, in °C. */
export const LCT_TABLE = {
  newbornStill: 9,
  newbornWindy: 17,
  monthOldStill: 0,
  monthOldWindy: 9,
} as const;

/** The two air speeds AHDB's table is measured at, in m/s. */
export const LCT_STILL_MS = 0.2;
export const LCT_WINDY_MS = 2.0;

/** The two ages AHDB's table is measured at, in days. "1 month" is read as 28 days. */
export const LCT_NEWBORN_DAYS = 0;
export const LCT_MONTH_OLD_DAYS = 28;

/**
 * Air speed we assume inside a shed when nobody has measured it. AHDB calls 0.2 m/s
 * "draught-free" and 0.3 m/s "draught on calf - calf will become chilled". We take the
 * draught-free figure, which is the kindest reading, and say so in the reason.
 */
export const HOUSED_AIR_SPEED_MS = LCT_STILL_MS;

/** How far below its LCT a calf has to be before we call it more than a MEDIUM. */
export const COLD_DEFICIT_HIGH_C = 5; // ours: AHDB steps its feeding advice in 5 °C, so we band in 5 °C

/** Calves stop being this module's concern after this. AHDB's table stops at a month. */
export const CALF_MAX_AGE_DAYS = 28;

/* The published feeding rule, which is the one genuinely actionable number here.
 *
 * AHDB: "Feed an extra 50 g of milk replacer or 0.33 l of whole milk per day for each 5 °C
 * drop below 15 °C" for calves under 3 weeks, and below 10 °C for calves over 3 weeks.
 * `extraMilk` below reproduces every value in AHDB's own table from that rule; the test
 * `calfColdStressRisk.test.ts` checks it against the published table rather than against us.
 */
export const FEED_BASE_UNDER_3_WEEKS_C = 15;
export const FEED_BASE_OVER_3_WEEKS_C = 10;
export const FEED_STEP_C = 5;
export const FEED_STEP_REPLACER_G = 50;
export const FEED_STEP_WHOLE_MILK_L = 1 / 3;
/** AHDB's "under 3 weeks" band. */
export const THREE_WEEKS_DAYS = 21;

/** Range the 0-100 chart score is drawn over: at its LCT, and 10 °C below it. */
const SCORE_MIN_DEFICIT = 0;
const SCORE_MAX_DEFICIT = 10;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

/**
 * Lower critical temperature in °C for a calf of this age at this air speed, read off
 * AHDB's Table 1 and interpolated between its four corners.
 */
export function lowerCriticalTemp(ageDays: number, airSpeedMs: number): number {
  const byAge = (still: number, windy: number): number =>
    lerp(still, windy, (airSpeedMs - LCT_STILL_MS) / (LCT_WINDY_MS - LCT_STILL_MS));
  const newborn = byAge(LCT_TABLE.newbornStill, LCT_TABLE.newbornWindy);
  const monthOld = byAge(LCT_TABLE.monthOldStill, LCT_TABLE.monthOldWindy);
  return lerp(
    newborn,
    monthOld,
    (ageDays - LCT_NEWBORN_DAYS) / (LCT_MONTH_OLD_DAYS - LCT_NEWBORN_DAYS),
  );
}

export interface ExtraMilk {
  /** Extra milk replacer, grams per calf per day. */
  replacerG: number;
  /** Extra whole milk, litres per calf per day. */
  wholeMilkL: number;
}

/**
 * Extra milk AHDB says a calf needs at this environmental temperature, to keep growing at
 * 0.75 kg/day. Zero at or above the base temperature for the calf's age.
 */
export function extraMilk(ageDays: number, tempC: number): ExtraMilk {
  const base = ageDays < THREE_WEEKS_DAYS ? FEED_BASE_UNDER_3_WEEKS_C : FEED_BASE_OVER_3_WEEKS_C;
  const steps = Math.max(0, (base - tempC) / FEED_STEP_C);
  return {
    replacerG: steps * FEED_STEP_REPLACER_G,
    wholeMilkL: steps * FEED_STEP_WHOLE_MILK_L,
  };
}

export function coldLevel(deficitC: number): RiskLevel {
  if (deficitC <= 0) return 'LOW';
  return deficitC < COLD_DEFICIT_HIGH_C ? 'MEDIUM' : 'HIGH';
}

/**
 * The age in days of the youngest calf in the group on `date`, or null if the group has no
 * calving dates. While calving is still going on there is a newborn every day, so the answer
 * is 0. Afterwards it is the time since the last calf was born. We judge the group by its
 * youngest calf because that is the one the cold reaches first.
 */
export function youngestCalfAgeDays(ctx: RiskContext, date: string): number | null {
  const g = ctx.group;
  if (!g?.calvingStart || !g.calvingEnd) return null;
  if (date < g.calvingStart) return null;
  return Math.max(0, daysBetween(g.calvingEnd, date));
}

/**
 * Air speed in m/s to read the LCT table at.
 *
 * Housed: we have no measurement from inside the shed, so we assume draught-free and say so.
 * This is the kindest assumption, and a real draught at calf height makes the LCT much higher
 * (AHDB's own table: +8 °C for a newborn between 0.2 and 2.0 m/s).
 *
 * Outdoors: the forecast's 10 m wind is not air speed at calf height, and in a field with a
 * hedge or a shelter the calf feels far less than the mast does. We clamp it to the top of
 * AHDB's table rather than extrapolate past the published figures.
 * TODO(verify source): find a published way to get from 10 m wind to calf-height air speed.
 */
export function airSpeedForGroup(ctx: RiskContext, day: DailyWeather): number {
  if (ctx.group?.housed) return HOUSED_AIR_SPEED_MS;
  const wind = day.windSpeedMeanMs;
  if (wind === undefined) return HOUSED_AIR_SPEED_MS;
  return Math.max(LCT_STILL_MS, Math.min(LCT_WINDY_MS, wind));
}

const OUTCOME: Record<RiskLevel, string> = {
  LOW: 'warm enough for the youngest calves',
  MEDIUM: 'the youngest calves will be burning feed to keep warm',
  HIGH: 'the youngest calves are well below the temperature they can keep warm at',
};

function describeFeed(extra: ExtraMilk): string {
  if (extra.replacerG <= 0) return '';
  const grams = Math.round(extra.replacerG);
  const litres = extra.wholeMilkL.toFixed(2);
  return ` AHDB's feeding guide works out at about ${grams} g more milk replacer a day, or ${litres} l of whole milk, to keep growth up.`;
}

function assessDay(day: DailyWeather, ctx: RiskContext): DailyRisk {
  const age = youngestCalfAgeDays(ctx, day.date);
  if (age === null || age > CALF_MAX_AGE_DAYS) {
    return {
      date: day.date,
      level: 'LOW',
      score: 0,
      reason:
        age === null
          ? 'No calving dates for this group'
          : 'The youngest calves are over a month old',
    };
  }

  const airSpeed = airSpeedForGroup(ctx, day);
  const lct = lowerCriticalTemp(age, airSpeed);
  // The coldest part of the day is what chills a calf, and that is usually overnight.
  const coldest = day.tempMinC;
  const deficit = lct - coldest;
  const level = coldLevel(deficit);

  const ageWords = age === 0 ? 'newborn calves' : `calves ${age} day${age === 1 ? '' : 's'} old`;
  const where = ctx.group?.housed
    ? 'housed, assuming a draught-free shed'
    : `outdoors, air speed taken as ${airSpeed.toFixed(1)} m/s`;

  let reason =
    `Coldest ${coldest.toFixed(1)}°C against a lower critical temperature of ` +
    `${lct.toFixed(1)}°C for ${ageWords} (${where}): ${OUTCOME[level]}.`;
  if (level !== 'LOW') reason += describeFeed(extraMilk(age, day.tempMeanC));

  const score = clampScore(
    ((deficit - SCORE_MIN_DEFICIT) / (SCORE_MAX_DEFICIT - SCORE_MIN_DEFICIT)) * 100,
  );
  return { date: day.date, level, score, reason };
}

/** FR-5.1: general husbandry checks only. Never products, doses or withdrawal periods. */
const CHECKS: SuggestedChecks = {
  MEDIUM: [
    'Check calves have deep, dry bedding they can nest down into',
    'Feel for draughts at calf height, not at head height',
    'Consider jackets for dry calves under three weeks old',
  ],
  HIGH: [
    'Make sure every calf has deep, dry bedding and can nest out of the draught',
    'Dry newborn calves off thoroughly before they settle',
    'Consider extra milk feeds, and talk to your vet about how much',
    'Check calves at least twice a day for signs they are cold or starting to cough',
  ],
};

export const calfColdStressRisk: RiskModule = {
  checks: CHECKS,
  id: 'calf-cold-stress',
  name: 'Calf cold stress',
  category: 'farm',
  animals: ['cattle'],
  assess(days, ctx = {}) {
    return days.map((day) => assessDay(day, ctx));
  },
  /** Only for cattle whose calving, plus the month the table covers, overlaps the forecast. */
  appliesTo(ctx, days) {
    const g = ctx.group;
    const first = days[0]?.date;
    const last = days.at(-1)?.date;
    if (g?.species !== 'cattle' || !g.calvingStart || !g.calvingEnd || !first || !last)
      return false;
    return g.calvingStart <= last && addDays(g.calvingEnd, CALF_MAX_AGE_DAYS) >= first;
  },
};
