/**
 * Builds the shared ensemble fixture that both risk engines read, so the TypeScript engine
 * and the independent Python reference are fed exactly the same weather.
 *
 * The numbers are synthetic, not a real forecast: a seeded generator spreads members further
 * apart as the lead time grows, which is how a real ensemble behaves, and holds several days
 * right on the tick thresholds so the members straddle them and the probabilities are
 * something other than 0 and 1.
 *
 *   node scripts/make-ensemble-fixture.mjs
 */
import { writeFileSync } from 'node:fs';

const MEMBERS = 31;
const DAYS = 14;
const FIRST_DATE = '2026-04-06';

/** A small deterministic generator, so the fixture is identical on every machine. */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const round1 = (n) => Math.round(n * 10) / 10;

const random = seeded(20260406);

// A mild, humid April week: means sit near the 7°C tick threshold and humidity near 80%,
// so small member-to-member differences change the level.
const baseTempMean = [6.4, 6.9, 7.1, 7.4, 7.0, 6.6, 6.2, 6.8, 7.3, 7.6, 7.2, 6.9, 6.5, 7.0];
const baseHumidity = [78, 81, 83, 84, 80, 77, 79, 82, 85, 86, 83, 80, 78, 81];

const members = Array.from({ length: MEMBERS }, (_, memberId) => {
  // Members thin out at long lead times, as the shorter-horizon models in a real
  // ensemble drop away.
  const horizon = memberId % 7 === 6 ? DAYS - 4 : DAYS;

  const days = Array.from({ length: horizon }, (_, i) => {
    // Spread grows with lead time: about ±0.4°C on day 1, ±3°C by day 14.
    const spread = 0.4 + (i * 2.6) / (DAYS - 1);
    const tempOffset = (random() * 2 - 1) * spread;
    const humidityOffset = (random() * 2 - 1) * (2 + i * 0.9);
    const tempMeanC = round1(baseTempMean[i] + tempOffset);

    return {
      date: addDays(FIRST_DATE, i),
      tempMeanC,
      tempMaxC: round1(tempMeanC + 4 + random() * 2),
      tempMinC: round1(tempMeanC - 4 - random() * 2),
      humidityMeanPct: round1(Math.min(100, Math.max(0, baseHumidity[i] + humidityOffset))),
      precipitationMm: round1(random() * 6),
    };
  });

  return { memberId, days };
});

writeFileSync(
  new URL('../test/fixtures/ensemble-members.json', import.meta.url),
  `${JSON.stringify({ model: 'synthetic', firstDate: FIRST_DATE, members }, null, 2)}\n`,
);
