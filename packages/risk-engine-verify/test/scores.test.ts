import type { RiskLevel } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import {
  atOrAbove,
  confusionMatrix,
  contingencyTable,
  heidkeSkillScore,
  multiCategoryScores,
  scoreAtThreshold,
  scoreTable,
} from '../src/scores';
import type { ForecastPair } from '../src/types';

const pair = (forecast: RiskLevel, truth: RiskLevel, i: number): ForecastPair => ({
  moduleId: 'tick',
  siteId: 'wasdale',
  validDate: `2026-06-${String(i + 1).padStart(2, '0')}`,
  leadDays: 1,
  forecast,
  truth,
});

/**
 * Five days, worked out by hand in the test below:
 *   at or above MEDIUM -> a=2 b=1 c=1 d=1
 *   HIGH only          -> a=1 b=0 c=1 d=3
 */
const FIVE: ForecastPair[] = [
  ['HIGH', 'HIGH'],
  ['MEDIUM', 'LOW'],
  ['LOW', 'MEDIUM'],
  ['LOW', 'LOW'],
  ['MEDIUM', 'HIGH'],
].map(([f, t], i) => pair(f as RiskLevel, t as RiskLevel, i));

describe('atOrAbove', () => {
  it('treats High as reaching the Medium threshold, and Low as reaching neither', () => {
    expect(atOrAbove('HIGH', 'MEDIUM')).toBe(true);
    expect(atOrAbove('MEDIUM', 'MEDIUM')).toBe(true);
    expect(atOrAbove('LOW', 'MEDIUM')).toBe(false);
    expect(atOrAbove('MEDIUM', 'HIGH')).toBe(false);
    expect(atOrAbove('LOW', 'LOW')).toBe(true);
  });
});

describe('contingency table', () => {
  it('counts the four outcomes at the Medium threshold', () => {
    expect(contingencyTable(FIVE, 'MEDIUM')).toEqual({
      hits: 2,
      falseAlarms: 1,
      misses: 1,
      trueNegatives: 1,
    });
  });

  it('counts them again at the High threshold, where a Medium forecast is a "no"', () => {
    expect(contingencyTable(FIVE, 'HIGH')).toEqual({
      hits: 1,
      falseAlarms: 0,
      misses: 1,
      trueNegatives: 3,
    });
  });

  it('is empty for no pairs', () => {
    expect(contingencyTable([], 'MEDIUM')).toEqual({
      hits: 0,
      falseAlarms: 0,
      misses: 0,
      trueNegatives: 0,
    });
  });
});

describe('contingency scores', () => {
  it('matches the figures worked out by hand for a=2 b=1 c=1 d=1', () => {
    const s = scoreAtThreshold(FIVE, 'MEDIUM');
    expect(s.total).toBe(5);
    expect(s.baseRate).toBeCloseTo(0.6, 10);
    expect(s.pod).toBeCloseTo(2 / 3, 10);
    expect(s.far).toBeCloseTo(1 / 3, 10);
    expect(s.pofd).toBeCloseTo(0.5, 10);
    expect(s.frequencyBias).toBeCloseTo(1, 10);
    expect(s.proportionCorrect).toBeCloseTo(0.6, 10);
    expect(s.criticalSuccessIndex).toBeCloseTo(0.5, 10);
  });

  it('matches the figures worked out by hand for a=1 b=0 c=1 d=3', () => {
    const s = scoreAtThreshold(FIVE, 'HIGH');
    expect(s.pod).toBeCloseTo(0.5, 10);
    expect(s.far).toBeCloseTo(0, 10);
    expect(s.pofd).toBeCloseTo(0, 10);
    expect(s.frequencyBias).toBeCloseTo(0.5, 10);
    expect(s.proportionCorrect).toBeCloseTo(0.8, 10);
    expect(s.criticalSuccessIndex).toBeCloseTo(0.5, 10);
  });

  it('scores a perfect forecast 1 for POD and 0 for FAR', () => {
    const s = scoreTable({ hits: 7, falseAlarms: 0, misses: 0, trueNegatives: 3 });
    expect(s.pod).toBe(1);
    expect(s.far).toBe(0);
    expect(s.criticalSuccessIndex).toBe(1);
    expect(s.proportionCorrect).toBe(1);
  });

  it('says nothing rather than zero when a score has no days to divide by', () => {
    // Nothing happened and nothing was warned: POD, FAR, bias and CSI are all unanswerable.
    const quiet = scoreTable({ hits: 0, falseAlarms: 0, misses: 0, trueNegatives: 9 });
    expect(quiet.pod).toBeNull();
    expect(quiet.far).toBeNull();
    expect(quiet.frequencyBias).toBeNull();
    expect(quiet.criticalSuccessIndex).toBeNull();
    expect(quiet.pofd).toBe(0);
    expect(quiet.baseRate).toBe(0);
    expect(quiet.proportionCorrect).toBe(1);

    const nothing = scoreTable({ hits: 0, falseAlarms: 0, misses: 0, trueNegatives: 0 });
    expect(nothing.total).toBe(0);
    expect(nothing.baseRate).toBeNull();
    expect(nothing.proportionCorrect).toBeNull();
    expect(nothing.pofd).toBeNull();
  });
});

describe('all three levels at once', () => {
  it('builds a 3x3 matrix with forecasts down the rows', () => {
    expect(confusionMatrix(FIVE)).toEqual([
      [1, 1, 0],
      [1, 0, 1],
      [0, 0, 1],
    ]);
  });

  it('matches the proportion correct, HSS and mean steps worked out by hand', () => {
    const s = multiCategoryScores(FIVE);
    expect(s.total).toBe(5);
    expect(s.proportionCorrect).toBeCloseTo(0.4, 10);
    // chance = (2/5)(2/5) + (2/5)(1/5) + (1/5)(2/5) = 0.32; (0.4 - 0.32) / (1 - 0.32)
    expect(s.heidkeSkillScore).toBeCloseTo(0.08 / 0.68, 10);
    // steps wrong: 0 + 1 + 1 + 0 + 1 = 3 over 5 days
    expect(s.meanLevelError).toBeCloseTo(0.6, 10);
  });

  it('gives a perfect forecast an HSS of 1, and chance-level agreement an HSS of 0', () => {
    expect(
      heidkeSkillScore([
        [3, 0, 0],
        [0, 3, 0],
        [0, 0, 3],
      ]),
    ).toBeCloseTo(1, 10);
    // Independent rows and columns: every cell is its row total times its column total over N.
    expect(
      heidkeSkillScore([
        [1, 1, 2],
        [1, 1, 2],
        [2, 2, 4],
      ]),
    ).toBeCloseTo(0, 10);
  });

  it('goes negative when the forecast is worse than chance', () => {
    const hss = heidkeSkillScore(
      [
        [0, 4],
        [4, 0],
      ].map((row) => [...row, 0]),
    );
    expect(hss).not.toBeNull();
    expect(hss!).toBeLessThan(0);
  });

  it('says nothing when there is nothing to score, or when every day sat in one level', () => {
    expect(heidkeSkillScore([])).toBeNull();
    expect(multiCategoryScores([]).proportionCorrect).toBeNull();
    // Every day Low, forecast and truth: chance agreement is already 1, so "better than chance"
    // has nothing to measure.
    const allLow = [0, 1, 2, 3].map((i) => pair('LOW', 'LOW', i));
    expect(multiCategoryScores(allLow).proportionCorrect).toBe(1);
    expect(multiCategoryScores(allLow).heidkeSkillScore).toBeNull();
  });
});
