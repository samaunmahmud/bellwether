import type { ContingencyScores, MultiCategoryScores } from './types';
import type { BaselineRow, LeadSummary, ModuleVerification } from './verify';

const pct = (value: number | null): string =>
  value === null ? '—' : `${Math.round(value * 100)}%`;
const num = (value: number | null, places = 2): string =>
  value === null ? '—' : value.toFixed(places);

export interface ReportMeta {
  /** When the check ran (ISO) */
  generatedAt: string;
  /** Place ids the sample covers */
  siteIds: readonly string[];
  /** Dates the sample covers, oldest first */
  validDates: readonly string[];
  /** Dates dropped because a run did not cover all 24 hours, by lead time */
  incompleteByLead?: Record<number, number>;
}

function thresholdRow(lead: number, scores: ContingencyScores): string {
  const t = scores.table;
  return `| ${lead} | ${scores.total} | ${pct(scores.baseRate)} | ${pct(scores.pod)} | ${pct(
    scores.far,
  )} | ${num(scores.frequencyBias)} | ${pct(scores.criticalSuccessIndex)} | ${t.hits}/${
    t.falseAlarms
  }/${t.misses}/${t.trueNegatives} |`;
}

function overallRow(lead: number, scores: MultiCategoryScores): string {
  return `| ${lead} | ${scores.total} | ${pct(scores.proportionCorrect)} | ${num(
    scores.heidkeSkillScore,
  )} | ${num(scores.meanLevelError)} |`;
}

const THRESHOLD_HEADER = [
  '| Lead (days) | Days | Base rate | POD | FAR | Bias | CSI | a/b/c/d |',
  '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |',
].join('\n');

const OVERALL_HEADER = [
  '| Lead (days) | Days | Exactly right | HSS | Mean steps wrong |',
  '| ---: | ---: | ---: | ---: | ---: |',
].join('\n');

function moduleSection(result: ModuleVerification): string {
  const lines = [`### \`${result.moduleId}\``, ''];

  lines.push('**All three levels**', '', OVERALL_HEADER);
  for (const lead of result.leads) lines.push(overallRow(lead.leadDays, lead.overall));
  lines.push('');

  for (const [label, pick] of [
    ['At or above Medium', (l: LeadSummary) => l.medium],
    ['High only', (l: LeadSummary) => l.high],
  ] as const) {
    lines.push(`**${label}**`, '', THRESHOLD_HEADER);
    for (const lead of result.leads) lines.push(thresholdRow(lead.leadDays, pick(lead)));
    lines.push('');
  }
  return lines.join('\n');
}

const BASELINE_HEADER = [
  '| Lead (days) | Days | Engine exactly right | Persistence exactly right | Engine steps wrong | Persistence steps wrong |',
  '| ---: | ---: | ---: | ---: | ---: | ---: |',
].join('\n');

function baselineSection(rows: readonly BaselineRow[]): string[] {
  if (rows.length === 0) return [];
  return [
    '## Against looking out of the window',
    '',
    'Persistence assumes the risk on the day you look is the risk on the day you care about. A',
    'rule that cannot beat it is not telling anyone anything they did not already know. Every row',
    'counts only the days both cover, over all modules together.',
    '',
    BASELINE_HEADER,
    ...rows.map(
      (r) =>
        `| ${r.leadDays} | ${r.total} | ${pct(r.engineCorrect)} | ${pct(
          r.persistenceCorrect,
        )} | ${num(r.engineSteps)} | ${num(r.persistenceSteps)} |`,
    ),
    '',
  ];
}

/** A markdown report. Numbers only: the reading of them belongs in docs/verification.md. */
export function renderReport(
  results: readonly ModuleVerification[],
  meta: ReportMeta,
  baseline: readonly BaselineRow[] = [],
): string {
  const dates = meta.validDates;
  const span = dates.length ? `${dates[0]} to ${dates[dates.length - 1]}` : 'no dates';

  const lines = [
    '# Was the forecast right?',
    '',
    `Generated ${meta.generatedAt}.`,
    '',
    `Sample: ${meta.siteIds.length} ${meta.siteIds.length === 1 ? 'place' : 'places'} ` +
      `(${meta.siteIds.join(', ')}) over ${dates.length} ` +
      `${dates.length === 1 ? 'day' : 'days'}, ${span}.`,
    '',
    '`truth` here is the level the same rules give from the latest estimate of the day, not a',
    'reading from a gauge. These numbers measure how much a forecast changed as its day came',
    'closer. See [docs/verification.md](../docs/verification.md).',
    '',
    'POD: of the days it happened, the share warned. FAR: of the days warned, the share that did',
    'not happen. Bias over 1 over-warns. CSI ignores the quiet days. a/b/c/d is',
    'hits/false alarms/misses/true negatives. HSS is 0 at chance and 1 at perfect.',
    '',
    'Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0), from its',
    '[Previous Model Runs API](https://open-meteo.com/en/docs/previous-runs-api).',
    '',
  ];

  const dropped = Object.entries(meta.incompleteByLead ?? {})
    .filter(([, count]) => count > 0)
    .map(([lead, count]) => `lead ${lead}: ${count}`);
  if (dropped.length) {
    lines.push(`Days dropped for not having all 24 hours — ${dropped.join(', ')}.`, '');
  }

  lines.push(...baselineSection(baseline));
  for (const result of results) lines.push(moduleSection(result));
  return lines.join('\n');
}
