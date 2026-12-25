/*
 * Runs the parity corpus through the TypeScript engine.
 *
 * The shape returned here is the contract both languages are held to, so it is kept
 * deliberately plain: JSON that a Python test can load without a schema library.
 */
import { riskModules } from '../../src/registry';
import type { DailyRisk } from '../../src/types';
import type { ParityScenario } from './scenarios';

export interface ModuleResult {
  /** Whether the module says it applies to this scenario (true when it has no opinion). */
  applies: boolean;
  /** The forecast, or an empty list when the module does not apply. */
  risks: DailyRisk[];
}

export type ScenarioResult = Record<string, ModuleResult>;
export type ParityResults = Record<string, ScenarioResult>;

/** Every module's verdict on one scenario, keyed by module id. */
export function runScenario(scenario: ParityScenario): ScenarioResult {
  const result: ScenarioResult = {};
  for (const module of riskModules) {
    const applies = module.appliesTo?.(scenario.ctx, scenario.days) ?? true;
    result[module.id] = {
      applies,
      // A module that does not apply is never asked for a forecast, here or in the app.
      risks: applies ? module.assess(scenario.days, scenario.ctx) : [],
    };
  }
  return result;
}

export function runAll(scenarios: ParityScenario[]): ParityResults {
  const results: ParityResults = {};
  for (const scenario of scenarios) results[scenario.id] = runScenario(scenario);
  return results;
}
