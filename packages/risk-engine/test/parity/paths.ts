import { fileURLToPath } from 'node:url';

/** The shared corpus lives outside both packages, because neither language owns it. */
const dir = (path: string) =>
  fileURLToPath(new URL(`../../../risk-engine-parity/${path}`, import.meta.url));

export const SCENARIOS_PATH = dir('scenarios.json');
export const EXPECTED_PATH = dir('expected.json');
