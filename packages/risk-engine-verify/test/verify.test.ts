import type { RiskLevel } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import {
  compareToPersistence,
  forecastPairsMatching,
  persistenceBaseline,
  summariseLead,
  verifyAll,
  verifyModule,
} from '../src/verify';
import type { ForecastPair } from '../src/types';

const p = (
  moduleId: string,
  validDate: string,
  leadDays: number,
  forecast: RiskLevel,
  truth: RiskLevel,
  siteId = 'wasdale',
): ForecastPair => ({ moduleId, siteId, validDate, leadDays, forecast, truth });

describe('summarising one lead time', () => {
  it('scores the same days at both thresholds and across all three levels', () => {
    const pairs = [
      p('tick', '2026-06-01', 1, 'HIGH', 'HIGH'),
      p('tick', '2026-06-02', 1, 'LOW', 'MEDIUM'),
    ];
    const summary = summariseLead(1, pairs);
    expect(summary.leadDays).toBe(1);
    expect(summary.total).toBe(2);
    expect(summary.medium.table).toEqual({
      hits: 1,
      falseAlarms: 0,
      misses: 1,
      trueNegatives: 0,
    });
    expect(summary.high.table.hits).toBe(1);
    expect(summary.overall.proportionCorrect).toBeCloseTo(0.5, 10);
  });
});

describe('grouping by module and lead', () => {
  const pairs = [
    p('tick', '2026-06-03', 1, 'HIGH', 'HIGH'),
    p('tick', '2026-06-03', 3, 'LOW', 'HIGH'),
    p('tick', '2026-06-04', 1, 'LOW', 'LOW'),
    p('lamb-chill', '2026-06-03', 2, 'MEDIUM', 'MEDIUM'),
  ];

  it('puts each lead time in its own row, in order', () => {
    const tick = verifyModule('tick', pairs);
    expect(tick.moduleId).toBe('tick');
    expect(tick.leads.map((l) => l.leadDays)).toEqual([1, 3]);
    expect(tick.leads[0]!.total).toBe(2);
    expect(tick.leads[1]!.total).toBe(1);
    // The day-3 forecast missed a High completely.
    expect(tick.leads[1]!.high.table).toEqual({
      hits: 0,
      falseAlarms: 0,
      misses: 1,
      trueNegatives: 0,
    });
  });

  it('keeps modules apart and reports one entry each', () => {
    const all = verifyAll(pairs);
    expect(all.map((r) => r.moduleId)).toEqual(['tick', 'lamb-chill']);
    expect(all[1]!.leads.map((l) => l.leadDays)).toEqual([2]);
  });

  it('returns nothing for a module with no pairs', () => {
    expect(verifyModule('nematodirus', pairs).leads).toEqual([]);
    expect(verifyAll([])).toEqual([]);
  });
});

describe('the persistence baseline', () => {
  /**
   * Three days in a row at one place. Persistence for 2026-06-03 at lead 2 is whatever actually
   * came on 2026-06-01, which here was LOW; the real forecast said HIGH and HIGH came.
   */
  const pairs = [
    p('tick', '2026-06-01', 2, 'LOW', 'LOW'),
    p('tick', '2026-06-02', 2, 'MEDIUM', 'MEDIUM'),
    p('tick', '2026-06-03', 2, 'HIGH', 'HIGH'),
  ];

  it('forecasts each day as the level that actually came, that many days earlier', () => {
    const baseline = persistenceBaseline(pairs);
    expect(baseline).toHaveLength(1);
    expect(baseline[0]!.validDate).toBe('2026-06-03');
    expect(baseline[0]!.forecast).toBe('LOW'); // what came on 2026-06-01
    expect(baseline[0]!.truth).toBe('HIGH'); // what came on 2026-06-03
  });

  it('counts the engine over exactly the days the baseline covers', () => {
    const baseline = persistenceBaseline(pairs);
    const matched = forecastPairsMatching(pairs, baseline);
    expect(matched).toHaveLength(1);
    expect(matched[0]!.validDate).toBe('2026-06-03');
    expect(matched[0]!.forecast).toBe('HIGH');
    // Over that one day the engine was right and persistence was not.
    expect(summariseLead(2, matched).overall.proportionCorrect).toBe(1);
    expect(summariseLead(2, baseline).overall.proportionCorrect).toBe(0);
  });

  it('does not borrow a level from another place or another module', () => {
    const mixed = [
      p('tick', '2026-06-01', 1, 'LOW', 'LOW', 'wasdale'),
      p('tick', '2026-06-02', 1, 'LOW', 'HIGH', 'brecon'),
      p('lamb-chill', '2026-06-02', 1, 'LOW', 'HIGH', 'wasdale'),
    ];
    // 2026-06-02 at brecon has no 2026-06-01 at brecon, and the lamb-chill row has no
    // lamb-chill day before it, so neither gets a baseline.
    expect(persistenceBaseline(mixed)).toEqual([]);
  });

  it('has nothing to say about an empty sample', () => {
    expect(persistenceBaseline([])).toEqual([]);
    expect(forecastPairsMatching([], [])).toEqual([]);
  });
});

describe('comparing the engine with persistence', () => {
  it('gives a row per lead time, counting only the days both cover', () => {
    /**
     * Four days in a row. At lead 1, persistence for each day is what came the day before.
     * The engine is right every day; persistence is wrong whenever the level changed.
     */
    const pairs = [
      p('tick', '2026-06-01', 1, 'LOW', 'LOW'),
      p('tick', '2026-06-02', 1, 'HIGH', 'HIGH'),
      p('tick', '2026-06-03', 1, 'HIGH', 'HIGH'),
      p('tick', '2026-06-04', 1, 'LOW', 'LOW'),
    ];
    const rows = compareToPersistence(pairs);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.leadDays).toBe(1);
    // 2026-06-01 has no day before it in the sample, so three days are compared.
    expect(row.total).toBe(3);
    expect(row.engineCorrect).toBe(1);
    // Persistence gets 06-03 right (High after High) and misses 06-02 and 06-04.
    expect(row.persistenceCorrect).toBeCloseTo(1 / 3, 10);
    expect(row.engineSteps).toBe(0);
    // Two days wrong by two steps each, over three days.
    expect(row.persistenceSteps).toBeCloseTo(4 / 3, 10);
  });

  it('keeps lead times separate', () => {
    const pairs = [
      p('tick', '2026-06-01', 1, 'LOW', 'LOW'),
      p('tick', '2026-06-02', 1, 'HIGH', 'HIGH'),
      p('tick', '2026-06-01', 2, 'LOW', 'LOW'),
      p('tick', '2026-06-03', 2, 'HIGH', 'HIGH'),
    ];
    expect(compareToPersistence(pairs).map((r) => r.leadDays)).toEqual([1, 2]);
  });

  it('has nothing to compare when no day has an earlier one', () => {
    expect(compareToPersistence([p('tick', '2026-06-02', 1, 'LOW', 'LOW')])).toEqual([]);
  });
});
