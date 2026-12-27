export * from './types';
export {
  atOrAbove,
  confusionMatrix,
  contingencyTable,
  heidkeSkillScore,
  multiCategoryScores,
  scoreAtThreshold,
  scoreTable,
} from './scores';
export {
  forecastPairsMatching,
  persistenceBaseline,
  summariseLead,
  verifyAll,
  verifyModule,
  type LeadSummary,
  type ModuleVerification,
} from './verify';
export {
  dailyForLead,
  fieldForLead,
  previousRunsUrl,
  HOURLY_FIELDS,
  MAX_LEAD_DAYS,
  PREVIOUS_RUNS_BASE_URL,
  type HourlyField,
  type PreviousRunsQuery,
  type PreviousRunsResponse,
} from './previousRuns';
export { pairsForSite, pairsForSites, type SiteLeadWeather } from './pairs';
export {
  verifiableModules,
  UNVERIFIABLE_MODULE_REASONS,
  VERIFIABLE_MODULE_IDS,
  type VerifiableModule,
} from './verifiableModules';
export { SITES, type Site } from './sites';
export { renderReport, type ReportMeta } from './report';
export { compareToPersistence, type BaselineRow } from './verify';
