import type { DailyWeather } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import { pairsForSite, pairsForSites, type SiteLeadWeather } from '../src/pairs';
import { verifiableModules } from '../src/verifiableModules';

/** A day warm and humid enough to push cattle heat stress up, or mild enough to leave it low. */
function day(date: string, tempC: number, humidityPct: number): DailyWeather {
  const hours = Array.from({ length: 24 }, (_, h) => ({
    time: `${date}T${String(h).padStart(2, '0')}:00`,
    tempC,
    humidityPct,
    windSpeedMs: 3,
    precipitationMm: 0,
  }));
  return {
    date,
    tempMeanC: tempC,
    tempMaxC: tempC,
    tempMinC: tempC,
    humidityMeanPct: humidityPct,
    precipitationMm: 0,
    windSpeedMeanMs: 3,
    hours,
  };
}

const HOT = (date: string) => day(date, 30, 85);
const MILD = (date: string) => day(date, 12, 70);

const cattleOnly = verifiableModules().filter((m) => m.module.id === 'cattle-heat-stress');

describe('building forecast and truth pairs', () => {
  it('pairs each lead against lead 0 for the same date', () => {
    const site: SiteLeadWeather = {
      siteId: 'somerset',
      byLead: new Map([
        [0, [HOT('2026-07-01'), MILD('2026-07-02')]],
        [1, [HOT('2026-07-01'), HOT('2026-07-02')]],
      ]),
    };
    const pairs = pairsForSite(site, cattleOnly);
    expect(pairs).toHaveLength(2);
    expect(pairs.every((p) => p.leadDays === 1 && p.siteId === 'somerset')).toBe(true);

    const second = pairs.find((p) => p.validDate === '2026-07-02')!;
    // The day-1 forecast expected another hot day; the latest estimate says it turned mild.
    expect(second.forecast).toBe('HIGH');
    expect(second.truth).toBe('LOW');
  });

  it('skips a date that lead 0 does not cover, so nothing is scored against a guess', () => {
    const site: SiteLeadWeather = {
      siteId: 'somerset',
      byLead: new Map([
        [0, [HOT('2026-07-01')]],
        [2, [HOT('2026-07-01'), HOT('2026-07-02')]],
      ]),
    };
    const pairs = pairsForSite(site, cattleOnly);
    expect(pairs.map((p) => p.validDate)).toEqual(['2026-07-01']);
  });

  it('has nothing to compare without a lead 0, or without any forecast lead', () => {
    expect(
      pairsForSite({ siteId: 'a', byLead: new Map([[1, [HOT('2026-07-01')]]]) }, cattleOnly),
    ).toEqual([]);
    expect(pairsForSite({ siteId: 'a', byLead: new Map([[0, []]]) }, cattleOnly)).toEqual([]);
    expect(
      pairsForSite(
        {
          siteId: 'a',
          byLead: new Map([
            [0, [HOT('2026-07-01')]],
            [3, []],
          ]),
        },
        cattleOnly,
      ),
    ).toEqual([]);
  });

  it('covers every verifiable module, and keeps places apart', () => {
    const days = [HOT('2026-07-01')];
    const sites: SiteLeadWeather[] = [
      {
        siteId: 'somerset',
        byLead: new Map([
          [0, days],
          [1, days],
        ]),
      },
      {
        siteId: 'wasdale',
        byLead: new Map([
          [0, days],
          [1, days],
        ]),
      },
    ];
    const pairs = pairsForSites(sites);
    const moduleIds = [...new Set(pairs.map((p) => p.moduleId))].sort();
    expect(moduleIds).toEqual(
      verifiableModules()
        .map((m) => m.module.id)
        .sort(),
    );
    expect(new Set(pairs.map((p) => p.siteId))).toEqual(new Set(['somerset', 'wasdale']));
    expect(pairs).toHaveLength(verifiableModules().length * 2);
  });
});
