import { describe, it, expect } from 'vitest';
import { formatNumber, formatCost, formatDuration, formatTimestamp, productColor } from '../src/cli/formatters.js';

describe('formatNumber', () => {
  it('should format integers with commas', () => {
    expect(formatNumber(1000)).toBe('1,000');
    expect(formatNumber(1000000)).toBe('1,000,000');
    expect(formatNumber(0)).toBe('0');
  });

  it('should handle small numbers without commas', () => {
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1)).toBe('1');
  });
});

describe('formatCost', () => {
  it('should format with dollar sign and 2 decimal places', () => {
    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(1.5)).toBe('$1.50');
    expect(formatCost(99.999)).toBe('$100.00');
    expect(formatCost(0.01)).toBe('$0.01');
  });

  it('should handle large costs', () => {
    expect(formatCost(1234.56)).toBe('$1234.56');
  });
});

describe('formatDuration', () => {
  it('should format seconds', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(30)).toBe('30s');
    expect(formatDuration(59)).toBe('59s');
  });

  it('should format minutes and seconds', () => {
    expect(formatDuration(60)).toBe('1m 0s');
    expect(formatDuration(90)).toBe('1m 30s');
    expect(formatDuration(3599)).toBe('59m 59s');
  });

  it('should format hours and minutes', () => {
    expect(formatDuration(3600)).toBe('1h 0m');
    expect(formatDuration(3661)).toBe('1h 1m');
    expect(formatDuration(7200)).toBe('2h 0m');
    expect(formatDuration(86400)).toBe('24h 0m');
  });
});

describe('formatTimestamp', () => {
  it('should produce a formatted date string', () => {
    const ts = new Date('2026-05-30T14:30:00').getTime();
    const result = formatTimestamp(ts);
    expect(result).toContain('05');
    expect(result).toContain('30');
    expect(result).toContain('14');
  });
});

describe('productColor', () => {
  it('should return colored string for known products', () => {
    for (const p of ['claude', 'codex', 'qwen', 'cursor', 'openclaw', 'harmes']) {
      const result = productColor(p);
      expect(result).toContain(p);
    }
  });

  it('should return raw string for unknown product', () => {
    expect(productColor('unknown')).toBe('unknown');
  });
});
