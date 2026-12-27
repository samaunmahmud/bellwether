/**
 * Runs the check against Open-Meteo's Previous Model Runs API and writes a markdown report.
 *
 *   npm run verify -w @bellwether/risk-engine-verify -- --out verification-report.md
 *
 * Options:
 *   --out <path>            where to write the report (default: verification-report.md)
 *   --past-days <n>         how many past days to ask for (default: 7)
 *   --max-lead <n>          highest lead time to check, 1-7 (default: 7)
 *   --sites <a,b>           only these place ids (default: all of them)
 *   --allow-unreachable     exit 0 with a note if the API cannot be reached, instead of failing
 *
 * OPEN_METEO_PREVIOUS_RUNS_URL overrides the host, so the whole run can be pointed at a stub.
 *
 * Weather data by Open-Meteo.com, CC BY 4.0.
 */
import { writeFileSync } from 'node:fs';
import type { DailyWeather } from '@bellwether/risk-engine';
import { pairsForSites, type SiteLeadWeather } from './pairs';
import {
  dailyForLead,
  previousRunsUrl,
  PREVIOUS_RUNS_BASE_URL,
  type PreviousRunsResponse,
} from './previousRuns';
import { renderReport } from './report';
import { SITES, type Site } from './sites';
import { compareToPersistence, verifyAll } from './verify';

interface Options {
  out: string;
  pastDays: number;
  maxLead: number;
  siteIds: string[] | null;
  allowUnreachable: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = {
    out: 'verification-report.md',
    pastDays: 7,
    maxLead: 7,
    siteIds: null,
    allowUnreachable: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return value;
    };
    if (arg === '--out') options.out = next();
    else if (arg === '--past-days') options.pastDays = Number(next());
    else if (arg === '--max-lead') options.maxLead = Number(next());
    else if (arg === '--sites') options.siteIds = next().split(',');
    else if (arg === '--allow-unreachable') options.allowUnreachable = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.maxLead) || options.maxLead < 1 || options.maxLead > 7) {
    throw new Error('--max-lead must be a whole number from 1 to 7');
  }
  if (!Number.isInteger(options.pastDays) || options.pastDays < 1) {
    throw new Error('--past-days must be a whole number of 1 or more');
  }
  return options;
}

const log = (message: string) => process.stdout.write(`${message}\n`);

/** Free-tier limits are generous, but one request a second is polite and plenty fast enough. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchSite(
  site: Site,
  options: Options,
): Promise<{ weather: SiteLeadWeather; incompleteByLead: Record<number, number> }> {
  const url = previousRunsUrl(
    {
      latitude: site.latitude,
      longitude: site.longitude,
      pastDays: options.pastDays,
      maxLeadDays: options.maxLead,
    },
    process.env.OPEN_METEO_PREVIOUS_RUNS_URL || PREVIOUS_RUNS_BASE_URL,
  );
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Open-Meteo responded ${response.status} for ${site.id}`);
  }
  const body = (await response.json()) as PreviousRunsResponse;
  if (body.error) {
    throw new Error(`Open-Meteo refused the request for ${site.id}: ${body.reason ?? 'no reason'}`);
  }

  const byLead = new Map<number, DailyWeather[]>();
  const incompleteByLead: Record<number, number> = {};
  for (let lead = 0; lead <= options.maxLead; lead += 1) {
    const { days, incompleteDates } = dailyForLead(body, lead);
    byLead.set(lead, days);
    incompleteByLead[lead] = incompleteDates.length;
  }
  return { weather: { siteId: site.id, byLead }, incompleteByLead };
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2));
  const sites = options.siteIds ? SITES.filter((s) => options.siteIds!.includes(s.id)) : [...SITES];
  if (sites.length === 0) throw new Error('No places matched --sites');

  log(
    `Checking ${sites.length} place(s), leads 1-${options.maxLead}, ${options.pastDays} past days.`,
  );

  const weather: SiteLeadWeather[] = [];
  const incompleteByLead: Record<number, number> = {};
  for (const [index, site] of sites.entries()) {
    if (index > 0) await sleep(1000);
    log(`  ${site.id} (${site.name})`);
    const result = await fetchSite(site, options);
    weather.push(result.weather);
    for (const [lead, count] of Object.entries(result.incompleteByLead)) {
      incompleteByLead[Number(lead)] = (incompleteByLead[Number(lead)] ?? 0) + count;
    }
  }

  const pairs = pairsForSites(weather);
  if (pairs.length === 0) throw new Error('No day was complete at both a lead time and lead 0');

  const validDates = [...new Set(pairs.map((p) => p.validDate))].sort();
  const report = renderReport(
    verifyAll(pairs),
    {
      generatedAt: new Date().toISOString(),
      siteIds: sites.map((s) => s.id),
      validDates,
      incompleteByLead,
    },
    compareToPersistence(pairs),
  );
  writeFileSync(options.out, report);

  log('');
  log(`${pairs.length} module-days over ${validDates.length} dates. Wrote ${options.out}.`);
  log('');
  log(report);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    const unreachable =
      error instanceof Error &&
      (error.cause !== undefined || /fetch failed|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.test(message));
    if (unreachable && process.argv.includes('--allow-unreachable')) {
      process.stderr.write(`Could not reach Open-Meteo, skipping this run: ${message}\n`);
      process.exit(0);
    }
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
