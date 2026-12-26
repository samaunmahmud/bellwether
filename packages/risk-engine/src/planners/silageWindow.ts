import { addDays } from '../dates';
import type { DailyWeather, HourlyWeather } from '../types';

/*
 * "When can we cut?" — finding a weather window to mow grass and wilt it to target dry matter.
 *
 * Cutting silage is a bet on the weather. Grass has to be mown, left to wilt down to a target
 * dry matter (DM), and picked up again before rain gets into the swath or the crop over-dries.
 * This planner reads the 14-day forecast and says, for each possible mowing day, when the crop
 * would be ready, when it would be too dry, and what could go wrong.
 *
 * What the sources say — these are the hard constraints:
 *
 * - Target DM: clamp 28–32%, baled 35–45%.
 *   AHDB, "Adapting silage making to dry weather"
 *   https://ahdb.org.uk/knowledge-library/adapting-silage-making-to-dry-weather
 *   AHDB BRP Manual 5, "Making grass silage for Better Returns" (2019)
 *   https://projectblue.blob.core.windows.net/media/Default/Beef%20&%20Lamb/MakingGrassBR_191002_WEB-1.pdf
 *   Farmers Weekly puts clamp higher, at 32–34%, and warns that past 45% baled silage loses
 *   quality and intake drops (26 Feb 2026)
 *   https://www.fwi.co.uk/livestock/grassland-management/6-tips-on-producing-grass-silage-at-optimal-dry-matter
 *   The sources disagree on the clamp band, so the bands are named constants and the page says
 *   which it used.
 *
 * - Wilt length: "Wilt as rapidly as possible for a maximum of 24 hours" (BRP); baled silage up
 *   to 48 hours (BRP, FWI). Longer wilts lose dry matter in the field — BRP puts field losses at
 *   2–12% — and energy: FWI reports upwards of 0.5 MJ/kg DM of ME lost, worse the slower the
 *   wilt, and says to start harvesting anyway if the clamp target is not met in 24 hours.
 *
 * - How fast grass can lose water: while the leaf pores stay open — "two hours after mowing" —
 *   cut grass loses "100 litres water/hour from every tonne of grass"; once they close, "water
 *   loss drops to 20 litres/hour" (FWI). That ceiling is set by the plant, not the weather.
 *
 * How the planner works. Water is tracked in millimetres per square metre (1 kg/m² of water =
 * 1 mm), which is the unit rainfall and evapotranspiration already come in. The water that has
 * to leave the crop is exact arithmetic, not a heuristic:
 *
 *   water to remove (mm) = fresh yield (kg/m²) × (1 − DM_start / DM_target)
 *
 * which falls out of holding the dry matter constant while the water goes: a square metre
 * carrying D kg of dry matter at DM_start sits in D / DM_start kg of crop, and at DM_target in
 * D / DM_target kg. (Checked against an independent implementation — see the CI reference job.)
 *
 * What the crop can lose each hour is the lower of two independent ceilings:
 *
 *   1. The weather's drying demand. Open-Meteo supplies FAO-56 reference evapotranspiration
 *      (ET0) in mm/day: what a reference grass surface would lose. A mown swath is not a
 *      reference crop, so only a share of it is credited (SWATH_FACTOR).
 *   2. The plant's own ceiling, from FWI's litres per tonne per hour above.
 *
 * Rain is the part the sources put no number on. None of the three gives millimetres of rain
 * that spoil a swath, so the rain constants below are heuristics and labelled as such. FWI is
 * clear on the shape of it: a tight row "soak[s] up rain like a sponge", while on a spread
 * swath "the water will fall through it more quickly". So rain on the swath is counted back
 * against the drying, more of it for a row than for a spread swath, and heavy rain rules the
 * window out outright.
 *
 * Deliberately not modelled: growth stage — BRP says it "will have more influence on the
 * eventual feeding value ... than any other factor under the farmer's control", and a weather
 * forecast cannot see it — sugar content, ground-bearing capacity beyond recent rainfall, and
 * whether a contractor is free. The planner reads the weather; the farmer decides. It gives no
 * advice on additives, products or doses. See docs/decisions.md.
 */

export type SilageCrop = 'CLAMP' | 'BALE';
/** How the cut grass is left: spread wide across the field, or raked into a tight row. */
export type SwathTreatment = 'SPREAD' | 'ROW';
export type WindowVerdict = 'GOOD' | 'MARGINAL' | 'POOR';

/** Target dry matter, % of fresh weight. Sourced: AHDB and BRP Manual 5. */
export const DM_TARGET: Record<SilageCrop, { min: number; max: number }> = {
  CLAMP: { min: 28, max: 32 },
  BALE: { min: 35, max: 45 },
};

/** Longest acceptable wilt, in hours. Sourced: BRP Manual 5 and FWI. */
export const MAX_WILT_HOURS: Record<SilageCrop, number> = { CLAMP: 24, BALE: 48 };

/**
 * Water a tonne of fresh grass can lose per hour, in litres, while the leaf pores are open and
 * after they close, and how long they stay open. Sourced: FWI (26 February 2026).
 */
export const PORES_OPEN_HOURS = 2;
export const LOSS_PORES_OPEN_L_PER_TONNE_HOUR = 100;
export const LOSS_PORES_CLOSED_L_PER_TONNE_HOUR = 20;

/**
 * The share of reference evapotranspiration a lying swath is credited with. A spread swath
 * covers most of the field and sees most of the radiation; a tight row covers a fraction of it.
 * heuristic TODO(verify source)
 */
export const SWATH_FACTOR: Record<SwathTreatment, number> = { SPREAD: 0.9, ROW: 0.5 };

/**
 * The share of rain landing on the swath that has to be dried off again. A row holds what lands
 * on it; on a spread swath more of it falls through to the ground (FWI).
 * heuristic TODO(verify source)
 */
export const RAIN_RETENTION: Record<SwathTreatment, number> = { SPREAD: 0.5, ROW: 1 };

/**
 * Rain on the swath, in mm, that makes a window merely workable and that rules it out — soil
 * contamination and a poor fermentation, not just water to dry off again.
 * heuristic TODO(verify source)
 */
export const RAIN_MARGINAL_MM = 1;
export const RAIN_SPOILED_MM = 5;

/** Daylight hours the day's ET0 is spread evenly across, local time. heuristic TODO(verify source) */
export const DRYING_START_HOUR = 7;
export const DRYING_END_HOUR = 19;

/** The hour mowing starts, local time: "Mow after the dew has dried off" (BRP). */
export const DEFAULT_MOW_HOUR = 10;

/**
 * Slack allowed when asking whether the crop has reached a target, in mm. Both sides of that
 * comparison are sums of floating-point numbers, and the two can land on the same figure a few
 * parts in 10^16 apart — enough, without this, to move the pick-up by a whole hour.
 */
export const REACHED_TOLERANCE_MM = 1e-9;

/** Rain in the days before mowing, mm, past which the ground may not carry machinery. */
export const WET_GROUND_RAIN_MM = 25; // heuristic TODO(verify source)
export const WET_GROUND_LOOKBACK_DAYS = 3; // heuristic TODO(verify source)

export interface SilageCutOptions {
  crop: SilageCrop;
  swath: SwathTreatment;
  /** Dry matter of the standing crop, % of fresh weight. FWI: 15% wet, 28–30% after a dry spell. */
  startingDryMatterPct: number;
  /** Fresh weight standing in the field, tonnes per hectare. */
  freshYieldTPerHa: number;
  /** Hour of the day mowing starts, local time. Defaults to DEFAULT_MOW_HOUR. */
  mowHour?: number;
}

export interface SilageWindow {
  /** The day mowing starts (ISO date) and the hour it starts, local time. */
  mowDate: string;
  mowHour: number;
  verdict: WindowVerdict;
  /** Hours from mowing until the target band is reached, or null if it is not reached in time. */
  readyAfterHours: number | null;
  /** When the crop would be picked up (local ISO date-time), or null if it never gets there. */
  readyAt: string | null;
  /** Hours until the crop passes the top of the band and is getting too dry, if it does. */
  tooDryAfterHours: number | null;
  /** The longest wilt this crop allows, in hours. */
  maxWiltHours: number;
  /** Millimetres of water that must leave the crop to reach the bottom of the band. */
  waterToRemoveMm: number;
  /** Millimetres the weather and the plant together allow over the whole permitted wilt. */
  dryingAvailableMm: number;
  /** Which of the two ceilings bound the drying over the permitted wilt. */
  limitedBy: 'WEATHER' | 'PLANT';
  /** Rain forecast onto the cut swath, mm: to pick-up if it gets there, else over the whole wilt. */
  rainOnSwathMm: number;
  /** Rain in the days before mowing, mm — whether the ground will carry the machinery. */
  rainBeforeMowMm: number;
  /** Dry matter at pick-up, or at the end of the permitted wilt if the target is never reached. */
  projectedDryMatterPct: number;
  /** Plain-English explanation, the way the risk modules give one. */
  reason: string;
}

/** For the sentence only. The window's own figures keep full precision; callers format them. */
const round1 = (n: number) => Math.round(n * 10) / 10;
const hours = (n: number) => `${n} hour${n === 1 ? '' : 's'}`;

/**
 * Millimetres of water that must leave each square metre to lift the crop from `fromPct` to
 * `toPct` dry matter. Exact arithmetic; checked by the CI reference job.
 */
export function waterToRemoveMm(freshYieldTPerHa: number, fromPct: number, toPct: number): number {
  if (fromPct <= 0 || toPct <= 0 || toPct > 100) throw new RangeError('dry matter must be 0–100%');
  if (toPct <= fromPct) return 0;
  // t/ha → kg/m²: 1 t/ha = 1000 kg ÷ 10 000 m² = 0.1 kg/m²
  return freshYieldTPerHa * 0.1 * (1 - fromPct / toPct);
}

/** The dry matter reached once `removedMm` of water has left the crop: the inverse of the above. */
export function dryMatterAfterLoss(
  freshYieldTPerHa: number,
  fromPct: number,
  removedMm: number,
): number {
  const freshKgPerM2 = freshYieldTPerHa * 0.1;
  const remaining = freshKgPerM2 - Math.max(removedMm, 0);
  if (remaining <= 0) return 100;
  return Math.min(((freshKgPerM2 * fromPct) / 100 / remaining) * 100, 100);
}

/**
 * The most water the plant itself will give up in `hours` from mowing, in mm.
 * Sourced: FWI's litres per tonne per hour.
 */
export function plantCeilingMm(freshYieldTPerHa: number, hours: number): number {
  const open = Math.min(Math.max(hours, 0), PORES_OPEN_HOURS);
  const closed = Math.max(hours - PORES_OPEN_HOURS, 0);
  const litresPerTonne =
    open * LOSS_PORES_OPEN_L_PER_TONNE_HOUR + closed * LOSS_PORES_CLOSED_L_PER_TONNE_HOUR;
  // yield t/ha × litres/t = litres/ha; ÷ 10 000 m²/ha = litres/m² = mm
  return (freshYieldTPerHa * litresPerTonne) / 10_000;
}

/** The share of a day's ET0 falling in the hour starting at `hour`. */
export function et0ShareOfHour(hour: number): number {
  if (hour < DRYING_START_HOUR || hour >= DRYING_END_HOUR) return 0;
  return 1 / (DRYING_END_HOUR - DRYING_START_HOUR);
}

export interface HourSlot {
  date: string;
  hour: number;
  et0Mm: number;
  rainMm: number;
}

/** One slot per hour of the forecast, oldest first, from daily totals and hourly detail. */
export function hourlySlots(days: DailyWeather[]): HourSlot[] {
  const slots: HourSlot[] = [];
  for (const day of days) {
    const byHour = new Map<number, HourlyWeather>();
    for (const h of day.hours ?? []) byHour.set(Number(h.time.slice(11, 13)), h);
    for (let hour = 0; hour < 24; hour += 1) {
      const hourly = byHour.get(hour);
      slots.push({
        date: day.date,
        hour,
        et0Mm: (day.et0Mm ?? 0) * et0ShareOfHour(hour),
        // No hourly detail: spread the day's rain evenly rather than guess when it falls.
        rainMm: hourly ? hourly.precipitationMm : day.precipitationMm / 24,
      });
    }
  }
  return slots;
}

/** The local ISO date-time at the end of the slot at `index`, for a pick-up time. */
function slotEnd(slots: HourSlot[], index: number): string {
  const slot = slots[index]!;
  const hour = (slot.hour + 1) % 24;
  const date = hour === 0 ? addDays(slot.date, 1) : slot.date;
  return `${date}T${String(hour).padStart(2, '0')}:00`;
}

interface Walk {
  readyAfterHours: number | null;
  readyAt: string | null;
  tooDryAfterHours: number | null;
  rainToPickUpMm: number;
  rainOverWiltMm: number;
  removedAtPickUpMm: number;
  removedOverWiltMm: number;
  weatherMm: number;
  plantMm: number;
}

/**
 * Walks the wilt hour by hour from `start`, netting rain off the drying, and notes when the
 * crop passes the bottom and the top of the target band.
 */
function walkWilt(
  slots: HourSlot[],
  start: number,
  hours: number,
  options: SilageCutOptions,
  need: { min: number; max: number },
): Walk {
  const swathFactor = SWATH_FACTOR[options.swath];
  const retention = RAIN_RETENTION[options.swath];
  const yieldT = options.freshYieldTPerHa;

  let weather = 0;
  let rain = 0;
  let removed = 0;
  const walk: Walk = {
    readyAfterHours: null,
    readyAt: null,
    tooDryAfterHours: null,
    rainToPickUpMm: 0,
    rainOverWiltMm: 0,
    removedAtPickUpMm: 0,
    removedOverWiltMm: 0,
    weatherMm: 0,
    plantMm: plantCeilingMm(yieldT, hours),
  };

  for (let h = 1; h <= hours; h += 1) {
    const slot = slots[start + h - 1]!;
    weather += slot.et0Mm * swathFactor;
    rain += slot.rainMm;
    // Neither ceiling can be exceeded, and rain has to be dried off again.
    removed = Math.min(weather, plantCeilingMm(yieldT, h)) - retention * rain;

    if (walk.readyAfterHours === null && removed >= need.min - REACHED_TOLERANCE_MM) {
      walk.readyAfterHours = h;
      walk.readyAt = slotEnd(slots, start + h - 1);
      walk.rainToPickUpMm = rain;
      walk.removedAtPickUpMm = removed;
    }
    if (walk.tooDryAfterHours === null && removed >= need.max - REACHED_TOLERANCE_MM) {
      walk.tooDryAfterHours = h;
    }
  }

  walk.weatherMm = weather;
  walk.rainOverWiltMm = rain;
  walk.removedOverWiltMm = removed;
  if (walk.readyAfterHours === null) {
    walk.rainToPickUpMm = rain;
    walk.removedAtPickUpMm = removed;
  }
  return walk;
}

function verdictFor(walk: Walk, groundWet: boolean, rainOnSwathMm: number): WindowVerdict {
  if (groundWet || walk.readyAfterHours === null || rainOnSwathMm >= RAIN_SPOILED_MM) return 'POOR';
  return rainOnSwathMm > RAIN_MARGINAL_MM ? 'MARGINAL' : 'GOOD';
}

function reasonFor(w: Omit<SilageWindow, 'reason'>, o: SilageCutOptions): string {
  const band = DM_TARGET[o.crop];
  const crop = o.crop === 'CLAMP' ? 'the clamp' : 'bales';
  const parts: string[] = [];

  if (w.rainBeforeMowMm >= WET_GROUND_RAIN_MM) {
    parts.push(
      `${round1(w.rainBeforeMowMm)} mm of rain in the ${WET_GROUND_LOOKBACK_DAYS} days before ` +
        'mowing, so the ground may not carry the machinery',
    );
  }

  if (w.readyAfterHours === null) {
    const why =
      w.rainOnSwathMm >= RAIN_MARGINAL_MM
        ? `${round1(w.rainOnSwathMm)} mm of rain onto the swath`
        : w.limitedBy === 'WEATHER'
          ? 'too little drying weather'
          : 'the crop cannot lose water fast enough';
    parts.push(
      `only reaches ${round1(w.projectedDryMatterPct)}% dry matter in ${hours(w.maxWiltHours)} ` +
        `(${why}), short of the ${band.min}% needed for ${crop}`,
    );
  } else {
    parts.push(
      `ready at about ${round1(w.projectedDryMatterPct)}% dry matter ${hours(w.readyAfterHours)} ` +
        `after mowing, inside the ${band.min}–${band.max}% band for ${crop}`,
    );
    if (w.rainOnSwathMm >= RAIN_SPOILED_MM) {
      parts.push(`but ${round1(w.rainOnSwathMm)} mm of rain is forecast onto the cut swath`);
    } else if (w.rainOnSwathMm > RAIN_MARGINAL_MM) {
      parts.push(`with ${round1(w.rainOnSwathMm)} mm of rain forecast onto the swath`);
    }
    if (w.tooDryAfterHours !== null) {
      parts.push(`past ${band.max}% after ${hours(w.tooDryAfterHours)}, so do not leave it longer`);
    }
  }

  const [lead = '', ...rest] = parts;
  return [lead.charAt(0).toUpperCase() + lead.slice(1), ...rest].join('; ');
}

/**
 * Every mowing day in the forecast, scored. Days whose wilt would run past the end of the
 * forecast are left out: the planner will not guess at weather it has not been given.
 */
export function silageWindows(days: DailyWeather[], options: SilageCutOptions): SilageWindow[] {
  const { crop, swath, startingDryMatterPct: dm0, freshYieldTPerHa: yieldT } = options;
  if (dm0 <= 0 || dm0 >= 100)
    throw new RangeError('startingDryMatterPct must be between 0 and 100');
  if (yieldT <= 0) throw new RangeError('freshYieldTPerHa must be above 0');
  const mowHour = options.mowHour ?? DEFAULT_MOW_HOUR;
  if (!Number.isInteger(mowHour) || mowHour < 0 || mowHour > 23) {
    throw new RangeError('mowHour must be an hour of the day');
  }
  if (!(crop in DM_TARGET)) throw new RangeError(`unknown crop ${crop}`);
  if (!(swath in SWATH_FACTOR)) throw new RangeError(`unknown swath treatment ${swath}`);

  const maxWiltHours = MAX_WILT_HOURS[crop];
  const band = DM_TARGET[crop];
  const need = {
    min: waterToRemoveMm(yieldT, dm0, band.min),
    max: waterToRemoveMm(yieldT, dm0, band.max),
  };
  const slots = hourlySlots(days);
  const indexOf = new Map(slots.map((s, i) => [`${s.date}T${s.hour}`, i]));
  const rainByDate = new Map(days.map((d) => [d.date, d.precipitationMm]));

  const windows: SilageWindow[] = [];
  for (const day of days) {
    const start = indexOf.get(`${day.date}T${mowHour}`);
    if (start === undefined || start + maxWiltHours > slots.length) continue;

    const walk = walkWilt(slots, start, maxWiltHours, options, need);
    const rainOnSwathMm = walk.readyAfterHours === null ? walk.rainOverWiltMm : walk.rainToPickUpMm;

    let rainBeforeMowMm = 0;
    for (let back = 1; back <= WET_GROUND_LOOKBACK_DAYS; back += 1) {
      rainBeforeMowMm += rainByDate.get(addDays(day.date, -back)) ?? 0;
    }

    const base: Omit<SilageWindow, 'reason'> = {
      mowDate: day.date,
      mowHour,
      verdict: verdictFor(walk, rainBeforeMowMm >= WET_GROUND_RAIN_MM, rainOnSwathMm),
      readyAfterHours: walk.readyAfterHours,
      readyAt: walk.readyAt,
      tooDryAfterHours: walk.tooDryAfterHours,
      maxWiltHours,
      waterToRemoveMm: need.min,
      dryingAvailableMm: Math.min(walk.weatherMm, walk.plantMm),
      limitedBy: walk.weatherMm <= walk.plantMm ? 'WEATHER' : 'PLANT',
      rainOnSwathMm,
      rainBeforeMowMm,
      projectedDryMatterPct: dryMatterAfterLoss(yieldT, dm0, walk.removedAtPickUpMm),
    };
    windows.push({ ...base, reason: reasonFor(base, options) });
  }
  return windows;
}

/** The pick of the windows: the best verdict, and the earliest of those. */
export function bestSilageWindow(windows: readonly SilageWindow[]): SilageWindow | null {
  const rank: Record<WindowVerdict, number> = { GOOD: 0, MARGINAL: 1, POOR: 2 };
  return (
    [...windows].sort(
      (a, b) => rank[a.verdict] - rank[b.verdict] || a.mowDate.localeCompare(b.mowDate),
    )[0] ?? null
  );
}
