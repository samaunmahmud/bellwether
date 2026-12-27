import type { RiskLevel } from '@bellwether/risk-engine';

/** The three risk levels in order, so a miss can be measured in steps. */
export const LEVELS: readonly RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH'];

/**
 * One thing the engine said, next to what it says now that the day has arrived.
 *
 * `truth` is not an observation from a gauge. It is the level the same rules give when fed the
 * most recent estimate of that day's weather (lead 0). So these numbers measure how much the
 * forecast *changed* as the day approached, which is the engine's own consistency, not its
 * agreement with reality. See docs/verification.md.
 */
export interface ForecastPair {
  /** Risk module id, e.g. 'cattle-heat-stress' */
  moduleId: string;
  /** Which place the forecast was for, e.g. 'wasdale' */
  siteId: string;
  /** The day being forecast (ISO date) */
  validDate: string;
  /** Days between the forecast being issued and the day it describes (1–7) */
  leadDays: number;
  /** What the engine said at that lead time */
  forecast: RiskLevel;
  /** What the engine says at lead 0, for the same day */
  truth: RiskLevel;
}

/** Forecast yes/no against observed yes/no, in the usual a/b/c/d layout. */
export interface ContingencyTable {
  /** a: forecast yes, observed yes */
  hits: number;
  /** b: forecast yes, observed no */
  falseAlarms: number;
  /** c: forecast no, observed yes */
  misses: number;
  /** d: forecast no, observed no */
  trueNegatives: number;
}

/**
 * Scores for one 2x2 table. Every score is `null` rather than NaN when its denominator is zero,
 * because "no events happened, so we cannot say" is a real answer and 0 would be a lie.
 */
export interface ContingencyScores {
  table: ContingencyTable;
  /** Total pairs counted */
  total: number;
  /** Share of the counted days on which the event was observed */
  baseRate: number | null;
  /** Of the days the event happened, the share the forecast caught. Perfect 1. */
  pod: number | null;
  /** Of the days the forecast called it, the share that did not happen. Perfect 0. */
  far: number | null;
  /** Of the days it did not happen, the share the forecast called anyway. Perfect 0. */
  pofd: number | null;
  /** Days forecast divided by days observed. Over 1 over-warns, under 1 under-warns. Perfect 1. */
  frequencyBias: number | null;
  /** Share of all days the yes/no call was right. Perfect 1. */
  proportionCorrect: number | null;
  /** Hits over everything either forecast or observed, ignoring the quiet days. Perfect 1. */
  criticalSuccessIndex: number | null;
}

/** Scores that use all three levels at once rather than a yes/no split. */
export interface MultiCategoryScores {
  total: number;
  /** Share of days given exactly the right level. Perfect 1. */
  proportionCorrect: number | null;
  /**
   * Proportion correct, with the share a random forecast of the same frequencies would get
   * taken off the top. 0 is no better than chance, 1 is perfect, negative is worse than chance.
   */
  heidkeSkillScore: number | null;
  /** Mean number of steps between the level forecast and the level that came (0, 1 or 2). */
  meanLevelError: number | null;
  /** 3x3 counts, rows = forecast level, columns = the level that came. */
  matrix: number[][];
}
