/*
 * Runs the TypeScript silage planner over the cases given on stdin and writes its answers to
 * stdout, so an independent implementation can be held against it. See silage_reference.py.
 */
import { readFileSync } from 'node:fs';
import { silageWindows, type SilageCutOptions } from '../src/planners/silageWindow';
import type { DailyWeather } from '../src/types';

interface Case {
  id: string;
  days: DailyWeather[];
  options: SilageCutOptions;
}

const cases: Case[] = JSON.parse(readFileSync(0, 'utf8'));
const out = cases.map(({ id, days, options }) => ({
  id,
  windows: silageWindows(days, options).map((w) => ({
    mowDate: w.mowDate,
    verdict: w.verdict,
    readyAfterHours: w.readyAfterHours,
    tooDryAfterHours: w.tooDryAfterHours,
    limitedBy: w.limitedBy,
    waterToRemoveMm: w.waterToRemoveMm,
    dryingAvailableMm: w.dryingAvailableMm,
    rainOnSwathMm: w.rainOnSwathMm,
    rainBeforeMowMm: w.rainBeforeMowMm,
    projectedDryMatterPct: w.projectedDryMatterPct,
  })),
}));
process.stdout.write(JSON.stringify(out));
