/*
 * The TypeScript half of the cross-language parity check.
 *
 * The risk rules exist twice: once here and once in packages/risk-engine-py, which the
 * briefing service uses. Nothing used to hold the two together, so a change to one could
 * leave the other quietly giving a different forecast for the same weather.
 *
 * These tests pin this side down:
 *   1. the committed scenarios.json is still what the generator produces, and
 *   2. this engine still gives the forecast in expected.json.
 *
 * tests/test_parity.py checks the Python port against the same two files. Changing a risk
 * module means regenerating them (`npm run parity:generate`), and the diff shows which
 * forecasts moved.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { riskModules } from '../src/registry';
import { runHelpers, type HelperCases, type HelperResults } from './parity/helpers';
import { EXPECTED_PATH, SCENARIOS_PATH } from './parity/paths';
import { runAll, type ParityResults } from './parity/run';
import { generateScenarios, type ParityScenario } from './parity/scenarios';

/** Through JSON and back, so a missing key and an undefined one compare the same way. */
const asJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

const committedCorpus = readJson<{ scenarios: ParityScenario[]; helperCases: HelperCases }>(
  SCENARIOS_PATH,
);
const committedScenarios = committedCorpus.scenarios;
const committedFile = readJson<{ results: ParityResults; helpers: HelperResults }>(EXPECTED_PATH);
const committedExpected = committedFile.results;

const REGENERATE = 'Run `npm run parity:generate` and commit the result.';

describe('the committed parity corpus', () => {
  it('is what the generator produces', () => {
    expect(committedScenarios, REGENERATE).toEqual(asJson(generateScenarios()));
  });

  it('covers every scenario in the expected file, and no others', () => {
    expect(Object.keys(committedExpected).sort()).toEqual(
      committedScenarios.map((s) => s.id).sort(),
    );
  });

  it('gives every scenario a unique id and a note on what it guards', () => {
    const ids = committedScenarios.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const scenario of committedScenarios) {
      expect(scenario.about.length, `${scenario.id} has no note`).toBeGreaterThan(10);
      expect(scenario.days.length, `${scenario.id} has no days`).toBeGreaterThan(0);
    }
  });

  it('asks every registered module about every scenario', () => {
    const moduleIds = riskModules.map((m) => m.id).sort();
    for (const [id, result] of Object.entries(committedExpected)) {
      expect(Object.keys(result).sort(), `${id} is missing a module. ${REGENERATE}`).toEqual(
        moduleIds,
      );
    }
  });

  it('exercises every module on at least one scenario', () => {
    for (const module of riskModules) {
      const applied = Object.values(committedExpected).filter((r) => r[module.id]?.applies);
      expect(applied.length, `no scenario reaches ${module.id}`).toBeGreaterThan(0);
    }
  });

  it('reaches all three risk levels somewhere in the corpus', () => {
    const levels = new Set(
      Object.values(committedExpected).flatMap((scenario) =>
        Object.values(scenario).flatMap((m) => m.risks.map((r) => r.level)),
      ),
    );
    expect([...levels].sort()).toEqual(['HIGH', 'LOW', 'MEDIUM']);
  });
});

describe('the TypeScript engine against the committed forecasts', () => {
  const actual = asJson(runAll(committedScenarios));

  it('matches expected.json exactly', () => {
    expect(actual, REGENERATE).toEqual(committedExpected);
  });

  // Reported one scenario at a time as well, so a failure names the case that moved
  // instead of printing the whole corpus.
  it.each(committedScenarios.map((s) => [s.id, s.about] as const))('%s — %s', (id) => {
    expect(actual[id], REGENERATE).toEqual(committedExpected[id]);
  });
});

describe('the shared number handling', () => {
  it('still gives the committed clampScore and toFixed values', () => {
    expect(asJson(runHelpers(committedCorpus.helperCases)), REGENERATE).toEqual(
      committedFile.helpers,
    );
  });

  it('rounds a half away from zero, which is what the Python shim copies', () => {
    const { helperCases } = committedCorpus;
    const at = (value: number) =>
      committedFile.helpers.clampScore[helperCases.clampScore.indexOf(value)];
    // Python's own round() would give 2 for both of these; Math.round gives 2 and 3.
    expect(at(1.5)).toBe(2);
    expect(at(2.5)).toBe(3);
  });
});
