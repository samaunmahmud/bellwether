import { addDays, type RiskLevel } from '@bellwether/risk-engine';
import { multiCategoryScores, scoreAtThreshold } from './scores';
import type { ContingencyScores, ForecastPair, MultiCategoryScores } from './types';

export interface LeadSummary {
  leadDays: number;
  /** Pairs behind these numbers */
  total: number;
  /** Yes/no scores for "at or above MEDIUM", i.e. was the user warned at all */
  medium: ContingencyScores;
  /** Yes/no scores for "HIGH", i.e. was the strongest warning right */
  high: ContingencyScores;
  /** All three levels at once */
  overall: MultiCategoryScores;
}

export interface ModuleVerification {
  moduleId: string;
  leads: LeadSummary[];
}

const byLead = (a: LeadSummary, b: LeadSummary) => a.leadDays - b.leadDays;

export function summariseLead(leadDays: number, pairs: readonly ForecastPair[]): LeadSummary {
  return {
    leadDays,
    total: pairs.length,
    medium: scoreAtThreshold(pairs, 'MEDIUM'),
    high: scoreAtThreshold(pairs, 'HIGH'),
    overall: multiCategoryScores(pairs),
  };
}

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const existing = groups.get(k);
    if (existing) existing.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** One summary per lead time, for one module. */
export function verifyModule(moduleId: string, pairs: readonly ForecastPair[]): ModuleVerification {
  const own = pairs.filter((p) => p.moduleId === moduleId);
  const leads = [...groupBy(own, (p) => p.leadDays)]
    .map(([leadDays, leadPairs]) => summariseLead(leadDays, leadPairs))
    .sort(byLead);
  return { moduleId, leads };
}

/** One entry per module that appears in the pairs, in the order they first appear. */
export function verifyAll(pairs: readonly ForecastPair[]): ModuleVerification[] {
  return [...groupBy(pairs, (p) => p.moduleId).keys()].map((id) => verifyModule(id, pairs));
}

/**
 * The persistence baseline: "the risk on the day you look is the risk the day you care about".
 *
 * For each pair, the baseline's forecast is the level that actually came `leadDays` earlier at
 * the same place — what someone would have said by looking out of the window and assuming no
 * change. Pairs with no earlier day in the sample are dropped, so compare a baseline lead only
 * with `forecastPairsMatching`, which drops the same ones.
 */
export function persistenceBaseline(pairs: readonly ForecastPair[]): ForecastPair[] {
  const truthByKey = new Map<string, RiskLevel>();
  for (const p of pairs) truthByKey.set(`${p.moduleId}|${p.siteId}|${p.validDate}`, p.truth);

  const baseline: ForecastPair[] = [];
  for (const p of pairs) {
    const issuedDay = addDays(p.validDate, -p.leadDays);
    const levelThen = truthByKey.get(`${p.moduleId}|${p.siteId}|${issuedDay}`);
    if (levelThen !== undefined) baseline.push({ ...p, forecast: levelThen });
  }
  return baseline;
}

/** The pairs the persistence baseline could be built for, so the two are counted over the same days. */
export function forecastPairsMatching(
  pairs: readonly ForecastPair[],
  baseline: readonly ForecastPair[],
): ForecastPair[] {
  const keys = new Set(
    baseline.map((p) => `${p.moduleId}|${p.siteId}|${p.validDate}|${p.leadDays}`),
  );
  return pairs.filter((p) => keys.has(`${p.moduleId}|${p.siteId}|${p.validDate}|${p.leadDays}`));
}

export interface BaselineRow {
  leadDays: number;
  /** Days both the engine and the baseline cover */
  total: number;
  /** Share the engine got exactly right */
  engineCorrect: number | null;
  /** Share persistence got exactly right */
  persistenceCorrect: number | null;
  /** Mean steps wrong for the engine (0, 1 or 2 per day) */
  engineSteps: number | null;
  /** Mean steps wrong for persistence */
  persistenceSteps: number | null;
}

/**
 * The engine against persistence, lead time by lead time.
 *
 * Persistence is the forecast you make by looking out of the window and assuming nothing changes.
 * It is the bar worth clearing: a rule that cannot beat it at day 5 is not telling a farmer
 * anything they could not have told themselves. Each row counts only the days both cover.
 */
export function compareToPersistence(pairs: readonly ForecastPair[]): BaselineRow[] {
  const baseline = persistenceBaseline(pairs);
  const matched = forecastPairsMatching(pairs, baseline);
  const leads = [...new Set(baseline.map((p) => p.leadDays))].sort((a, b) => a - b);

  return leads.map((leadDays) => {
    const engine = summariseLead(
      leadDays,
      matched.filter((p) => p.leadDays === leadDays),
    ).overall;
    const persistence = summariseLead(
      leadDays,
      baseline.filter((p) => p.leadDays === leadDays),
    ).overall;
    return {
      leadDays,
      total: engine.total,
      engineCorrect: engine.proportionCorrect,
      persistenceCorrect: persistence.proportionCorrect,
      engineSteps: engine.meanLevelError,
      persistenceSteps: persistence.meanLevelError,
    };
  });
}
