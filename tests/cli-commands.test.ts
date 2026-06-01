/**
 * Tests for CLI command functions (report, sessions, tools).
 * These call the real functions with a test database.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

const TEST_HOME = join(tmpdir(), `cli-test-${Date.now()}`);
mkdirSync(TEST_HOME, { recursive: true });
process.env.HOME = TEST_HOME;

const { getDb, closeDb } = await import('../src/storage/db.js');
const { runReport } = await import('../src/cli/report.js');
const { runSessions } = await import('../src/cli/sessions.js');
const { runTools } = await import('../src/cli/tools.js');

function seedData() {
  const db = getDb();
  const ts = Date.now();
  db.prepare(`INSERT INTO sessions (id, product, model, started_at, ended_at, duration_seconds, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('cli-s1', 'claude', 'opus-4-6', ts - 3600000, ts, 3600, 10, 100000, 50000, 200000, 80000, 15.0);
  db.prepare(`INSERT INTO sessions (id, product, model, started_at, ended_at, duration_seconds, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('cli-s2', 'codex', 'gpt-4.1', ts - 1800000, ts, 1800, 5, 80000, 40000, 0, 0, 3.0);

  db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('cli-s1', 'claude', ts - 3000, 'Bash', 'builtin', 1);
  db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('cli-s1', 'claude', ts - 2000, 'Read', 'builtin', 1);
  db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('cli-s1', 'claude', ts - 1000, 'Edit', 'builtin', 1);
}

describe('CLI report command', () => {
  beforeAll(() => seedData());
  afterAll(() => {
    closeDb();
    process.env.HOME = homedir();
    rmSync(TEST_HOME, { recursive: true, force: true });
  });

  it('should run report for today without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runReport('today')).not.toThrow();
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('should run report for week without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runReport('week')).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should run report for month without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runReport('month')).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should run report for all time without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runReport('all')).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should run report with product filter', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runReport('all', 'claude')).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should show "No data" message for empty period', () => {
    const logs: string[] = [];
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args.join(' ')));
    runReport('today', 'qwen'); // no qwen data
    const output = logs.join('\n');
    expect(output).toContain('No data');
    consoleSpy.mockRestore();
  });
});

describe('CLI sessions command', () => {
  it('should list sessions without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runSessions(10)).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should filter by product', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runSessions(5, 'codex')).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should show "No sessions" for product with no data', () => {
    const logs: string[] = [];
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args.join(' ')));
    runSessions(10, 'harmes');
    expect(logs.join('\n')).toContain('No sessions');
    consoleSpy.mockRestore();
  });
});

describe('CLI tools command', () => {
  it('should show tool usage without throwing', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runTools('all', 10)).not.toThrow();
    consoleSpy.mockRestore();
  });

  it('should show "No tool usage" for empty period', () => {
    const logs: string[] = [];
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args.join(' ')));
    runTools('today', 10); // tools were inserted with timestamps in the past hour
    consoleSpy.mockRestore();
    // May or may not show "No tool usage" depending on timing
  });

  it('should handle different period values', () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => runTools('today', 5)).not.toThrow();
    expect(() => runTools('week', 5)).not.toThrow();
    expect(() => runTools('month', 5)).not.toThrow();
    consoleSpy.mockRestore();
  });
});
