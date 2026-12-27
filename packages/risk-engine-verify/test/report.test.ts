import type { RiskLevel } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import { renderReport } from '../src/report';
import { verifyAll } from '../src/verify';
import type { ForecastPair } from '../src/types';

const pair = (
  leadDays: number,
  forecast: RiskLevel,
  truth: RiskLevel,
  validDate: string,
): ForecastPair => ({ moduleId: 'tick', siteId: 'wasdale', validDate, leadDays, forecast, truth });

const PAIRS = [
  pair(1, 'HIGH', 'HIGH', '2026-06-01'),
  pair(1, 'LOW', 'LOW', '2026-06-02'),
  pair(3, 'HIGH', 'LOW', '2026-06-01'),
  pair(3, 'LOW', 'HIGH', '2026-06-02'),
];

const META = {
  generatedAt: '2026-06-03T09:00:00Z',
  siteIds: ['wasdale', 'brecon'],
  validDates: ['2026-06-01', '2026-06-02'],
};

describe('the markdown report', () => {
  const markdown = renderReport(verifyAll(PAIRS), META);

  it('says what the sample was and when it was taken', () => {
    expect(markdown).toContain('Generated 2026-06-03T09:00:00Z');
    expect(markdown).toContain('2 places (wasdale, brecon) over 2 days, 2026-06-01 to 2026-06-02');
  });

  it('credits Open-Meteo, as its CC BY 4.0 licence asks', () => {
    expect(markdown).toContain('Weather data by [Open-Meteo.com](https://open-meteo.com/)');
    expect(markdown).toContain('CC BY 4.0');
  });

  it('says plainly that truth is the latest estimate, not a reading', () => {
    expect(markdown).toContain('not a');
    expect(markdown).toContain('reading from a gauge');
    expect(markdown).toContain('docs/verification.md');
  });

  it('gives a row per lead time, with the raw a/b/c/d counts beside the scores', () => {
    expect(markdown).toContain('### `tick`');
    // Lead 1 was right both days; lead 3 was wrong both days.
    expect(markdown).toContain('| 1 | 2 | 50% | 100% | 0% | 1.00 | 100% | 1/0/0/1 |');
    expect(markdown).toContain('| 3 | 2 | 50% | 0% | 100% | 1.00 | 0% | 0/1/1/0 |');
  });

  it('writes an em dash where a score has nothing to divide by', () => {
    const quiet = renderReport(
      verifyAll([pair(1, 'LOW', 'LOW', '2026-06-01'), pair(1, 'LOW', 'LOW', '2026-06-02')]),
      META,
    );
    // Nothing happened, so POD, FAR, bias and CSI cannot be worked out.
    expect(quiet).toContain('| 1 | 2 | 0% | — | — | — | — | 0/0/0/2 |');
  });

  it('reports the days it threw away, and says nothing when it threw none away', () => {
    const withDrops = renderReport(verifyAll(PAIRS), {
      ...META,
      incompleteByLead: { 1: 0, 5: 3 },
    });
    expect(withDrops).toContain('Days dropped for not having all 24 hours — lead 5: 3.');
    expect(withDrops).not.toContain('lead 1: 0');
    expect(renderReport(verifyAll(PAIRS), META)).not.toContain('Days dropped');
  });

  it('still renders when there is nothing to report', () => {
    const empty = renderReport([], { ...META, siteIds: ['wasdale'], validDates: [] });
    expect(empty).toContain('1 place (wasdale) over 0 days, no dates');
  });
});

describe('the persistence section', () => {
  it('shows the engine and persistence side by side, per lead', () => {
    const markdown = renderReport(verifyAll(PAIRS), META, [
      {
        leadDays: 1,
        total: 3,
        engineCorrect: 1,
        persistenceCorrect: 1 / 3,
        engineSteps: 0,
        persistenceSteps: 4 / 3,
      },
    ]);
    expect(markdown).toContain('## Against looking out of the window');
    expect(markdown).toContain('| 1 | 3 | 100% | 33% | 0.00 | 1.33 |');
  });

  it('leaves the section out when there is nothing to compare', () => {
    expect(renderReport(verifyAll(PAIRS), META)).not.toContain('Against looking out of the window');
  });
});
