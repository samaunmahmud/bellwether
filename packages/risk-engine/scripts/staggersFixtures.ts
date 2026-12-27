/*
 * Writes the TypeScript staggers engine's answers for a spread of made-up weather, so the
 * Python engine and an independently written reference can be checked against them.
 *
 * The weather is generated from a fixed seed, so the file is the same on every machine.
 * Run: npm run fixtures:staggers --workspace=@bellwether/risk-engine
 */
import { writeFileSync } from 'node:fs';

import { addDays } from '../src/dates';
import { FLUSH_WINDOW_DAYS, staggersRisk, SWARD_LAG_DAYS } from '../src/risks/staggersRisk';
import type { DailyWeather } from '../src/types';

/** mulberry32: a small seeded generator, so the fixtures never drift. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CASES = 200;
/** As much past weather as the module's history range asks for. */
const HISTORY_DAYS = FLUSH_WINDOW_DAYS - 1 + SWARD_LAG_DAYS;
const FORECAST_DAYS = 14;

function makeDay(date: string, rand: () => number, withExtras: boolean): DailyWeather {
  const tempMeanC = Math.round((rand() * 22 - 2) * 10) / 10;
  const day: DailyWeather = {
    date,
    tempMeanC,
    tempMaxC: tempMeanC + 4,
    tempMinC: tempMeanC - 4,
    humidityMeanPct: 60 + Math.round(rand() * 40),
    // Mostly dry days with occasional wet ones, like a real fortnight.
    precipitationMm: rand() < 0.45 ? 0 : Math.round(rand() * 180) / 10,
  };
  if (withExtras) {
    if (rand() < 0.85) day.windSpeedMeanMs = Math.round(rand() * 150) / 10;
    if (rand() < 0.7) day.soilTempMeanC = Math.round((tempMeanC + rand() * 4 - 2) * 10) / 10;
  }
  return day;
}

const cases = Array.from({ length: CASES }, (_, caseIndex) => {
  const rand = random(caseIndex + 1);
  const firstForecastDay = addDays('2026-01-01', Math.floor(rand() * 365));
  // The archive stops at the last full week it has, so it can end up to SWARD_LAG_DAYS
  // before the forecast. Each case gets a different lag, including none.
  const lag = Math.floor(rand() * (SWARD_LAG_DAYS + 1));
  const history = Array.from({ length: HISTORY_DAYS - lag }, (_, i) =>
    // Past days come from the archive, which returns no wind or soil readings.
    makeDay(addDays(firstForecastDay, -HISTORY_DAYS + i), rand, false),
  );
  const days = Array.from({ length: FORECAST_DAYS }, (_, i) =>
    makeDay(addDays(firstForecastDay, i), rand, true),
  );
  const housed = rand() < 0.2;
  const group = { species: 'cattle' as const, livestockClass: 'BEEF_CATTLE', housed };
  return {
    firstForecastDay,
    lag,
    group,
    history,
    days,
    historyRange: staggersRisk.historyRange!(firstForecastDay),
    risks: staggersRisk.assess(days, { group, history }),
  };
});

const out = new URL('../../risk-engine-py/tests/fixtures/staggers.json', import.meta.url);
writeFileSync(out, `${JSON.stringify({ cases }, null, 2)}\n`);
console.log(`Wrote ${cases.length} staggers cases to ${out.pathname}`);
