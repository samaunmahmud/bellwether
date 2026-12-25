/*
 * Golden values for the number handling both engines share.
 *
 * The Python port hand-implements two pieces of JavaScript behaviour: `Math.round`, which
 * rounds a half up rather than to even, and `Number.toFixed`. Those shims are the most likely
 * place for the two engines to part company, and a weather scenario only exercises them by
 * luck: it has to land a score exactly on a half. So the values below hit them head on.
 */
import { clampScore } from '../../src/levels';

/** Values whose fractional part is exactly 0.5, plus the clamp edges and some long tails. */
export const CLAMP_SCORE_INPUTS: readonly number[] = [
  -100.5,
  -2.5,
  -1.5,
  -0.5,
  -0.1,
  0,
  0.5,
  1.5,
  2.5,
  3.5,
  4.5,
  41.5,
  42.5,
  49.5,
  50.5,
  51.5,
  98.5,
  99.5,
  100,
  100.5,
  101.5,
  200.5,
  0.4999999999,
  0.5000000001,
  49.999999999,
  72.35,
  1 / 3,
  2 / 3,
];

/** Values where half-up and half-even disagree at one and two decimal places. */
export const TO_FIXED_INPUTS: readonly number[] = [
  0,
  0.05,
  0.15,
  0.25,
  0.35,
  0.45,
  0.55,
  1.005,
  1.05,
  1.25,
  2.5,
  2.675,
  6.045,
  10.05,
  18.35,
  24.455,
  67.95,
  68.05,
  71.95,
  72.05,
  99.95,
  -0.05,
  -0.15,
  -0.5,
  -1.5,
  -2.5,
  -2.675,
  1 / 3,
  2 / 3,
];

export interface HelperCases {
  about: string;
  clampScore: readonly number[];
  toFixed: readonly number[];
  /** Decimal places asked of toFixed, matching the places the modules actually use. */
  toFixedDigits: readonly number[];
}

export const helperCases: HelperCases = {
  about:
    'Values that exercise the JavaScript rounding behaviour the Python port reimplements. ' +
    'A weather scenario reaches these paths only by chance, so they are pinned directly.',
  clampScore: CLAMP_SCORE_INPUTS,
  toFixed: TO_FIXED_INPUTS,
  toFixedDigits: [0, 1, 2],
};

export interface HelperResults {
  /** Input, in the corpus's order, to clampScore's answer. */
  clampScore: number[];
  /** `${digits}` to the toFixed strings, in the corpus's order. */
  toFixed: Record<string, string[]>;
}

export function runHelpers(cases: HelperCases): HelperResults {
  const toFixed: Record<string, string[]> = {};
  for (const digits of cases.toFixedDigits) {
    toFixed[String(digits)] = cases.toFixed.map((value) => value.toFixed(digits));
  }
  return { clampScore: cases.clampScore.map(clampScore), toFixed };
}
