import { riskModules, type RiskContext, type RiskModule } from '@bellwether/risk-engine';

/**
 * A module we can check, and the context to check it under.
 *
 * The context is deliberately plain: no housing, no lambing dates, no shearing date. The point is
 * to measure the weather rule, not the gating around it, so `appliesTo` is bypassed and every day
 * in the sample is assessed. A housed herd or a lambing window would only add a fixed note or
 * silence whole stretches of the year.
 */
export interface VerifiableModule {
  module: RiskModule;
  context: RiskContext;
  /** Why this module can be checked against previous model runs */
  note: string;
}

/**
 * Modules driven only by the four variables the Previous Model Runs API documents
 * (temperature, relative humidity, wind speed, precipitation).
 */
export const VERIFIABLE_MODULE_IDS = [
  'tick',
  'dog-heatstroke',
  'cattle-heat-stress',
  'sheep-blowfly',
  'lamb-chill',
] as const;

/**
 * Modules we cannot check this way, and why. Kept here rather than in prose so a new module
 * cannot quietly go unchecked: `everyModuleIsAccountedFor` in the tests fails if one is missing
 * from both lists.
 */
export const UNVERIFIABLE_MODULE_REASONS: Record<string, string> = {
  'liver-fluke':
    'needs ET0 (et0_fao_evapotranspiration), which the Previous Model Runs API does not serve',
  nematodirus:
    'needs 6 cm soil temperature, which the Previous Model Runs API does not serve, and carries ' +
    'risk forward across days, so a single day cannot be scored on its own weather',
};

const CONTEXTS: Record<string, RiskContext> = {
  tick: { highExposureHabitat: false },
  'dog-heatstroke': {},
  'cattle-heat-stress': { group: { species: 'cattle' } },
  'sheep-blowfly': { group: { species: 'sheep', lastShearingDate: null } },
  'lamb-chill': { group: { species: 'sheep' } },
};

export function verifiableModules(): VerifiableModule[] {
  return VERIFIABLE_MODULE_IDS.map((id) => {
    const module = riskModules.find((m) => m.id === id);
    if (!module) throw new Error(`Risk module "${id}" is no longer in the registry`);
    const context = CONTEXTS[id];
    if (!context) throw new Error(`No verification context for "${id}"`);
    return {
      module,
      context,
      note: 'driven by temperature, humidity, wind and rain only',
    };
  });
}
