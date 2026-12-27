import { riskModules } from '@bellwether/risk-engine';
import { describe, expect, it } from 'vitest';
import {
  UNVERIFIABLE_MODULE_REASONS,
  VERIFIABLE_MODULE_IDS,
  verifiableModules,
} from '../src/verifiableModules';

describe('which modules get checked', () => {
  /**
   * The point of this test: a new risk module must be either checked by this package or listed
   * with a reason why it cannot be. Adding one and forgetting both fails here, so no module can
   * quietly go unverified.
   */
  it('accounts for every module in the registry', () => {
    const accountedFor = new Set<string>([
      ...VERIFIABLE_MODULE_IDS,
      ...Object.keys(UNVERIFIABLE_MODULE_REASONS),
    ]);
    const unaccounted = riskModules.map((m) => m.id).filter((id) => !accountedFor.has(id));
    expect(unaccounted).toEqual([]);
  });

  it('does not claim to check a module it also says it cannot check', () => {
    const both = VERIFIABLE_MODULE_IDS.filter((id) => id in UNVERIFIABLE_MODULE_REASONS);
    expect(both).toEqual([]);
  });

  it('gives a reason for each module it skips', () => {
    for (const [id, reason] of Object.entries(UNVERIFIABLE_MODULE_REASONS)) {
      expect(riskModules.map((m) => m.id)).toContain(id);
      expect(reason.length).toBeGreaterThan(20);
    }
  });

  it('resolves each checked module and gives it a context', () => {
    const entries = verifiableModules();
    expect(entries).toHaveLength(VERIFIABLE_MODULE_IDS.length);
    for (const entry of entries) {
      expect(VERIFIABLE_MODULE_IDS).toContain(
        entry.module.id as (typeof VERIFIABLE_MODULE_IDS)[number],
      );
      expect(entry.context).toBeDefined();
    }
  });

  it('checks modules under a plain context, with no housing or lambing window', () => {
    for (const { module, context } of verifiableModules()) {
      expect(context.group?.housed ?? false).toBe(false);
      expect(context.group?.lambingStart ?? null).toBeNull();
      expect(context.history).toBeUndefined();
      // A module needing past weather could not be scored a day at a time.
      expect(module.historyRange?.('2026-06-01') ?? null).toBeNull();
    }
  });
});

describe('when the registry moves under us', () => {
  it('fails loudly if a module it expects is gone, rather than checking nothing', async () => {
    const engine = await import('@bellwether/risk-engine');
    const { verifiableModules: build } = await import('../src/verifiableModules');
    const original = engine.riskModules;
    try {
      // Pretend the tick module was renamed or removed.
      Object.defineProperty(engine, 'riskModules', {
        value: original.filter((m) => m.id !== 'tick'),
        configurable: true,
      });
      expect(() => build()).toThrow(/tick.*no longer in the registry/);
    } finally {
      Object.defineProperty(engine, 'riskModules', { value: original, configurable: true });
    }
  });
});
