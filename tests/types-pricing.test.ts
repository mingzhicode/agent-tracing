import { describe, it, expect } from 'vitest';
import { estimateCost, PRICING } from '../src/collectors/types.js';

describe('estimateCost', () => {
  it('should return 0 for undefined model', () => {
    expect(estimateCost(undefined, { input: 100000 })).toBe(0);
  });

  it('should return 0 for completely unknown model', () => {
    expect(estimateCost('nonexistent-model-xyz', { input: 100000, output: 50000 })).toBe(0);
  });

  it('should compute exact cost for known model', () => {
    const cost = estimateCost('claude-opus-4-6', {
      input: 1_000_000,
      output: 1_000_000,
      cacheRead: 1_000_000,
      cacheWrite: 1_000_000,
    });
    const expected = 15 + 75 + 1.5 + 18.75;
    expect(cost).toBeCloseTo(expected, 6);
  });

  it('should handle zero tokens', () => {
    expect(estimateCost('claude-opus-4-6', { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(0);
  });

  it('should handle partial token fields (only input)', () => {
    const cost = estimateCost('gpt-4.1', { input: 1_000_000 });
    expect(cost).toBeCloseTo(2.0, 6); // 2 per million input
  });
});

describe('findPricing (via estimateCost) fuzzy matching', () => {
  it('should match model by exact key', () => {
    const cost = estimateCost('gpt-4.1-mini', { input: 1_000_000 });
    expect(cost).toBeCloseTo(0.4, 6);
  });

  it('should match model containing "opus"', () => {
    const cost = estimateCost('my-custom-opus-model', { input: 1_000_000 });
    expect(cost).toBeCloseTo(15, 6); // falls back to opus pricing
  });

  it('should match model containing "sonnet"', () => {
    const cost = estimateCost('claude-sonnet-latest', { input: 1_000_000 });
    expect(cost).toBeCloseTo(3, 6);
  });

  it('should match model containing "haiku"', () => {
    const cost = estimateCost('haiku-fast', { input: 1_000_000 });
    expect(cost).toBeCloseTo(0.8, 6);
  });

  it('should match model containing "gpt-4o"', () => {
    const cost = estimateCost('gpt-4o-2026-01', { input: 1_000_000 });
    expect(cost).toBeCloseTo(2.5, 6);
  });

  it('should match model containing "qwen"', () => {
    const cost = estimateCost('qwen-custom-finetune', { input: 1_000_000 });
    expect(cost).toBeCloseTo(0.8, 6);
  });

  it('should match model containing "cursor"', () => {
    const cost = estimateCost('cursor-pro-v2', { input: 1_000_000 });
    expect(cost).toBeCloseTo(3, 6);
  });

  it('should match model containing "openclaw"', () => {
    const cost = estimateCost('openclaw-2-beta', { input: 1_000_000 });
    expect(cost).toBeCloseTo(1, 6);
  });

  it('should match model containing "harmes"', () => {
    const cost = estimateCost('harmes-v2-preview', { input: 1_000_000 });
    expect(cost).toBeCloseTo(2, 6);
  });

  it('should match by partial key inclusion (key.includes(model))', () => {
    // 'o3-mini' includes 'o3' but 'o3-mini' is also a key itself
    const cost = estimateCost('o3-mini', { input: 1_000_000 });
    expect(cost).toBeCloseTo(1.1, 6);
  });

  it('should return all pricing entries have valid positive values', () => {
    for (const [model, pricing] of Object.entries(PRICING)) {
      expect(pricing.inputPerMillion).toBeGreaterThan(0);
      expect(pricing.outputPerMillion).toBeGreaterThan(0);
      expect(pricing.cacheReadPerMillion).toBeGreaterThanOrEqual(0);
      expect(pricing.cacheWritePerMillion).toBeGreaterThanOrEqual(0);
    }
  });
});
