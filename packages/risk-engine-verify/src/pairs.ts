import type { DailyWeather, RiskLevel } from '@bellwether/risk-engine';
import type { ForecastPair } from './types';
import { verifiableModules, type VerifiableModule } from './verifiableModules';

/** Weather for one place, as each lead time saw it. Key 0 is the latest estimate. */
export interface SiteLeadWeather {
  siteId: string;
  byLead: Map<number, DailyWeather[]>;
}

function levelsByDate(
  entry: VerifiableModule,
  days: readonly DailyWeather[],
): Map<string, RiskLevel> {
  // assess() is given the whole run of days at once: a module may look across them.
  const risks = entry.module.assess([...days], entry.context);
  return new Map(risks.map((r) => [r.date, r.level]));
}

/**
 * Build the (forecast, truth) pairs for one place.
 *
 * Truth is lead 0 — the latest estimate of the day, run through the same rules. A pair is only
 * made when the same date is complete at both the lead being checked and at lead 0, so a day
 * missing from one run cannot score as a hit or a miss.
 */
export function pairsForSite(
  site: SiteLeadWeather,
  modules: readonly VerifiableModule[] = verifiableModules(),
): ForecastPair[] {
  const truthDays = site.byLead.get(0);
  if (!truthDays?.length) return [];

  const pairs: ForecastPair[] = [];
  for (const entry of modules) {
    const truth = levelsByDate(entry, truthDays);
    for (const [leadDays, days] of [...site.byLead].sort(([a], [b]) => a - b)) {
      if (leadDays === 0 || !days.length) continue;
      const forecast = levelsByDate(entry, days);
      for (const [validDate, forecastLevel] of forecast) {
        const truthLevel = truth.get(validDate);
        if (truthLevel === undefined) continue;
        pairs.push({
          moduleId: entry.module.id,
          siteId: site.siteId,
          validDate,
          leadDays,
          forecast: forecastLevel,
          truth: truthLevel,
        });
      }
    }
  }
  return pairs;
}

export function pairsForSites(
  sites: readonly SiteLeadWeather[],
  modules: readonly VerifiableModule[] = verifiableModules(),
): ForecastPair[] {
  return sites.flatMap((site) => pairsForSite(site, modules));
}
