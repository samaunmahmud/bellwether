import type { RiskLevel } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/metrics-cases.json';
import { multiCategoryScores, scoreAtThreshold } from '../src/scores';
import { LEVELS, type ForecastPair } from '../src/types';

/**
 * check/metrics_check.py reads this same file and recomputes every score with scikit-learn, so
 * the numbers in it are what ties the two together. This test keeps the file honest: if someone
 * changes src/scores.ts without running `npm run export:fixture`, the committed fixture would
 * still carry the old numbers and the Python check would be verifying code that no longer runs.
 */
const BY_CODE: Record<string, RiskLevel> = { L: 'LOW', M: 'MEDIUM', H: 'HIGH' };

/** "H>L M>M" back into pairs. The exporter writes this form; the Python check reads it too. */
function decodePairs(encoded: string): ForecastPair[] {
  if (encoded.trim() === '') return [];
  return encoded.split(' ').map((code, i) => {
    const [forecast, truth] = code.split('>');
    const f = BY_CODE[forecast ?? ''];
    const t = BY_CODE[truth ?? ''];
    if (!f || !t) throw new Error(`Cannot read pair "${code}"`);
    return {
      moduleId: 'fixture',
      siteId: 'fixture',
      validDate: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      leadDays: 1,
      forecast: f,
      truth: t,
    };
  });
}

describe('the committed fixture', () => {
  it('still matches what src/scores.ts gives for the same pairs', () => {
    for (const testCase of fixture.cases) {
      const pairs = decodePairs(testCase.pairs);
      expect(scoreAtThreshold(pairs, 'MEDIUM'), `${testCase.name} medium`).toEqual(
        testCase.expected.medium,
      );
      expect(scoreAtThreshold(pairs, 'HIGH'), `${testCase.name} high`).toEqual(
        testCase.expected.high,
      );
      expect(multiCategoryScores(pairs), `${testCase.name} overall`).toEqual(
        testCase.expected.overall,
      );
    }
  });

  it('was written with the level order the Python check assumes', () => {
    expect(fixture.levels).toEqual([...LEVELS]);
  });

  it('spans the awkward cases, not just the comfortable middle', () => {
    const names = fixture.cases.map((c) => c.name);
    for (const required of [
      'perfect',
      'always-wrong',
      'never-warns',
      'always-warns',
      'all-low',
      'empty',
    ]) {
      expect(names).toContain(required);
    }
    // Enough pairs that a rounding slip in one score shows up somewhere.
    const total = fixture.cases.reduce((sum, c) => sum + decodePairs(c.pairs).length, 0);
    expect(total).toBeGreaterThan(1000);
  });
});
