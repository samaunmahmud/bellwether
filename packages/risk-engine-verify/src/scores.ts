import type { RiskLevel } from '@bellwether/risk-engine';
import {
  LEVELS,
  type ContingencyScores,
  type ContingencyTable,
  type ForecastPair,
  type MultiCategoryScores,
} from './types';

/**
 * Formulas follow the NWS "Glossary of Forecast Verification Metrics", which writes the 2x2
 * table as a = hits, b = false alarms, c = misses, d = true negatives:
 *   POD  = a / (a + c)
 *   FAR  = b / (a + b)
 *   POFD = b / (b + d)
 *   Bias = (a + b) / (a + c)
 * https://www.weather.gov/media/owp/oh/rfcdev/docs/Glossary_Forecast_Verification_Metrics.pdf
 *
 * Proportion correct, the critical success index and the Heidke skill score are standard and
 * are written out in docs/verification.md with their sources.
 */

/** A ratio, or null when nothing was counted. Never NaN: a missing answer must look missing. */
function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

const rank = (level: RiskLevel): number => LEVELS.indexOf(level);

/** True when a level is at or above the threshold, e.g. MEDIUM is "at or above MEDIUM". */
export function atOrAbove(level: RiskLevel, threshold: RiskLevel): boolean {
  return rank(level) >= rank(threshold);
}

/**
 * Collapse pairs to yes/no at one threshold and count the four outcomes.
 * "Yes" means the level reached the threshold; MEDIUM and HIGH both count as "at or above MEDIUM".
 */
export function contingencyTable(
  pairs: readonly ForecastPair[],
  threshold: RiskLevel,
): ContingencyTable {
  const table: ContingencyTable = { hits: 0, falseAlarms: 0, misses: 0, trueNegatives: 0 };
  for (const pair of pairs) {
    const forecastYes = atOrAbove(pair.forecast, threshold);
    const truthYes = atOrAbove(pair.truth, threshold);
    if (forecastYes && truthYes) table.hits += 1;
    else if (forecastYes) table.falseAlarms += 1;
    else if (truthYes) table.misses += 1;
    else table.trueNegatives += 1;
  }
  return table;
}

export function scoreTable(table: ContingencyTable): ContingencyScores {
  const { hits: a, falseAlarms: b, misses: c, trueNegatives: d } = table;
  const total = a + b + c + d;
  return {
    table,
    total,
    baseRate: ratio(a + c, total),
    pod: ratio(a, a + c),
    far: ratio(b, a + b),
    pofd: ratio(b, b + d),
    frequencyBias: ratio(a + b, a + c),
    proportionCorrect: ratio(a + d, total),
    criticalSuccessIndex: ratio(a, a + b + c),
  };
}

export function scoreAtThreshold(
  pairs: readonly ForecastPair[],
  threshold: RiskLevel,
): ContingencyScores {
  return scoreTable(contingencyTable(pairs, threshold));
}

/** 3x3 counts: rows are the level forecast, columns the level that came. */
export function confusionMatrix(pairs: readonly ForecastPair[]): number[][] {
  const matrix = LEVELS.map(() => LEVELS.map(() => 0));
  for (const pair of pairs) {
    const row = matrix[rank(pair.forecast)];
    if (row) row[rank(pair.truth)] = (row[rank(pair.truth)] ?? 0) + 1;
  }
  return matrix;
}

/**
 * Heidke skill score over all three levels: (PC - PC_chance) / (1 - PC_chance), where PC_chance
 * is what a forecast with the same level frequencies would get by luck alone,
 * sum over levels of (forecasts at that level / N) * (days that came at that level / N).
 *
 * Null when nothing was counted, and also when PC_chance is exactly 1 — that happens only when
 * every day sat in one level, where "better than chance" has no meaning.
 */
export function heidkeSkillScore(matrix: readonly (readonly number[])[]): number | null {
  const total = matrix.reduce((sum, row) => sum + row.reduce((s, n) => s + n, 0), 0);
  if (total === 0) return null;

  let correct = 0;
  let chance = 0;
  for (let i = 0; i < LEVELS.length; i += 1) {
    correct += matrix[i]?.[i] ?? 0;
    const forecastAtI = (matrix[i] ?? []).reduce((s, n) => s + n, 0);
    const cameAtI = matrix.reduce((s, row) => s + (row[i] ?? 0), 0);
    chance += (forecastAtI / total) * (cameAtI / total);
  }
  if (chance === 1) return null;
  return (correct / total - chance) / (1 - chance);
}

export function multiCategoryScores(pairs: readonly ForecastPair[]): MultiCategoryScores {
  const matrix = confusionMatrix(pairs);
  const total = pairs.length;
  const correct = pairs.filter((p) => p.forecast === p.truth).length;
  const steps = pairs.reduce((sum, p) => sum + Math.abs(rank(p.forecast) - rank(p.truth)), 0);
  return {
    total,
    proportionCorrect: ratio(correct, total),
    heidkeSkillScore: heidkeSkillScore(matrix),
    meanLevelError: ratio(steps, total),
    matrix,
  };
}
