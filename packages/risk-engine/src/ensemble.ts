import { clampScore } from './levels';
import type { DailyRisk, DailyWeather, RiskContext, RiskLevel, RiskModule } from './types';

/**
 * One member of an ensemble forecast: a complete, self-consistent run of a weather model.
 *
 * A single deterministic forecast is one plausible future. An ensemble is many, each from
 * slightly different starting conditions, and the spread between them is the forecast's own
 * estimate of how little it knows. Day 2 members usually agree; day 12 members often don't.
 */
export interface EnsembleMember {
  /** The model's member number. 0 is usually the control run. */
  memberId: number;
  days: DailyWeather[];
}

/** The share of members landing on each level. The three values sum to 1. */
export type LevelProbabilities = Record<RiskLevel, number>;

/**
 * How much the members agree, as a label for the interface.
 * These cut-offs are a presentation choice, not a published threshold.
 */
export type Agreement = 'SINGLE_FORECAST' | 'UNANIMOUS' | 'STRONG' | 'SPLIT';

/** Members must agree this closely to count as STRONG rather than SPLIT. */
export const STRONG_AGREEMENT = 0.7;

export interface RiskConfidence {
  /** How many members supplied this date. Falls away past the shortest model's horizon. */
  memberCount: number;
  /** Share of members at each level. */
  probability: LevelProbabilities;
  /** Share of members at or above MEDIUM, and at or above HIGH. */
  atOrAbove: { MEDIUM: number; HIGH: number };
  /** Share of members that agree with the headline level, 0–1. */
  agreement: number;
  agreementLabel: Agreement;
}

export interface EnsembleDailyRisk extends DailyRisk {
  confidence: RiskConfidence;
}

export interface EnsembleOptions {
  /**
   * Skip dates that fewer than this many members cover. Longer-range members thin out,
   * and a probability from three of fifty-one members is noise dressed as a number.
   */
  minMembers?: number;
}

const LEVELS: readonly RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH'];

function agreementLabelFor(agreement: number, memberCount: number): Agreement {
  if (memberCount <= 1) return 'SINGLE_FORECAST';
  if (agreement >= 1) return 'UNANIMOUS';
  return agreement >= STRONG_AGREEMENT ? 'STRONG' : 'SPLIT';
}

/**
 * The headline level: the highest level that at least half the members reach.
 *
 * Close to the median of the members' levels, so it reads like the single deterministic
 * forecast a farmer is used to, but it rounds towards caution on an exact tie: with half the
 * members at HIGH and half at LOW the headline is HIGH, where a median would say MEDIUM.
 * `atOrAbove` then keeps the minority visible, because a one-in-four chance of HIGH is the
 * kind of thing a farmer wants to see rather than have averaged away.
 */
function headlineLevel(atOrAbove: LevelProbabilities): RiskLevel {
  for (let i = LEVELS.length - 1; i > 0; i -= 1) {
    const level = LEVELS[i]!;
    if (atOrAbove[level] >= 0.5) return level;
  }
  return 'LOW';
}

/**
 * The reason to show, chosen from the members that landed on the headline level, so the
 * words explain the level beside them. Ties break towards the reason given by the most
 * members and then alphabetically, so the same ensemble always reads the same way.
 *
 * At least one member always holds the headline level: it is the level half of them reach,
 * and LOW is only the fallback when more than half are LOW.
 */
function headlineReason(risks: readonly DailyRisk[], level: RiskLevel): string {
  const counts = new Map<string, number>();
  for (const risk of risks) {
    if (risk.level === level) counts.set(risk.reason, (counts.get(risk.reason) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort(
    ([reasonA, countA], [reasonB, countB]) => countB - countA || reasonA.localeCompare(reasonB),
  );
  return ranked[0]![0];
}

/**
 * Run a risk module over every member of an ensemble and report the spread for each day.
 *
 * Each member is assessed as a whole series, because modules look back over several days
 * (fluke, nematodirus), and mixing members mid-series would invent weather no model forecast.
 */
export function assessEnsemble(
  module: RiskModule,
  members: readonly EnsembleMember[],
  ctx: RiskContext = {},
  options: EnsembleOptions = {},
): EnsembleDailyRisk[] {
  const minMembers = Math.max(1, options.minMembers ?? 1);

  const byDate = new Map<string, DailyRisk[]>();
  for (const member of members) {
    for (const risk of module.assess(member.days, ctx)) {
      const bucket = byDate.get(risk.date) ?? [];
      bucket.push(risk);
      byDate.set(risk.date, bucket);
    }
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([, risks]) => risks.length >= minMembers)
    .map(([date, risks]) => {
      const total = risks.length;

      const probability = Object.fromEntries(
        LEVELS.map((level) => [level, risks.filter((r) => r.level === level).length / total]),
      ) as LevelProbabilities;

      const atOrAbove = Object.fromEntries(
        LEVELS.map((level, i) => [
          level,
          LEVELS.slice(i).reduce((sum, l) => sum + probability[l], 0),
        ]),
      ) as LevelProbabilities;

      const level = headlineLevel(atOrAbove);
      const agreement = probability[level];

      return {
        date,
        level,
        // The members' mean score, so the chart shows risk easing or building even on days
        // where the headline level does not change.
        score: clampScore(risks.reduce((sum, r) => sum + r.score, 0) / total),
        reason: headlineReason(risks, level),
        confidence: {
          memberCount: total,
          probability,
          atOrAbove: { MEDIUM: atOrAbove.MEDIUM, HIGH: atOrAbove.HIGH },
          agreement,
          agreementLabel: agreementLabelFor(agreement, total),
        },
      };
    });
}

/**
 * Wrap a single deterministic forecast as a one-member ensemble, so the rest of the app has
 * one shape to render whether or not the ensemble service answered. Everything then reads as
 * SINGLE_FORECAST: certain-looking numbers are not claimed for a forecast that has no spread.
 */
export function singleMemberEnsemble(days: DailyWeather[]): EnsembleMember[] {
  return [{ memberId: 0, days }];
}
