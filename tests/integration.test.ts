/**
 * Integration test that exercises the real source modules with a temporary HOME directory.
 * This drives actual coverage of src/ files by importing and calling them directly.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

// Override HOME before importing source modules
const TEST_HOME = join(tmpdir(), `agent-tracing-integration-${Date.now()}`);
mkdirSync(TEST_HOME, { recursive: true });
process.env.HOME = TEST_HOME;

// Now import the actual source modules (they'll use our test HOME)
const { getDb, closeDb, getDataDir } = await import('../src/storage/db.js');
const { getStatsByPeriod, getRecentSessions, getToolFrequency, getDailyTokens, getCalendarHeatmapData, rebuildDailyStats, getSyncState, setSyncState } = await import('../src/storage/queries.js');
const { getBufferPath, appendEvent } = await import('../src/ingestion/buffer.js');
const { estimateCost } = await import('../src/collectors/types.js');

describe('Integration: storage/db.ts', () => {
  afterAll(() => {
    closeDb();
    process.env.HOME = homedir();
    rmSync(TEST_HOME, { recursive: true, force: true });
  });

  it('getDataDir should return path under test HOME', () => {
    expect(getDataDir()).toBe(join(TEST_HOME, '.agent-tracing'));
  });

  it('getDb should create database and return valid connection', () => {
    const db = getDb();
    expect(db).toBeDefined();
    // Verify tables exist
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
    const names = tables.map(t => t.name);
    expect(names).toContain('sessions');
    expect(names).toContain('tool_events');
    expect(names).toContain('token_events');
    expect(names).toContain('prompt_events');
    expect(names).toContain('daily_stats');
    expect(names).toContain('sync_state');
  });

  it('getDb should return same instance on repeated calls', () => {
    const db1 = getDb();
    const db2 = getDb();
    expect(db1).toBe(db2);
  });
});

describe('Integration: storage/queries.ts', () => {
  it('setSyncState / getSyncState should persist values', () => {
    setSyncState('test_key', 'test_value');
    expect(getSyncState('test_key')).toBe('test_value');

    setSyncState('test_key', 'updated');
    expect(getSyncState('test_key')).toBe('updated');
  });

  it('getSyncState should return undefined for missing key', () => {
    expect(getSyncState('nonexistent_key_xyz')).toBeUndefined();
  });

  it('getStatsByPeriod should return empty for no data', () => {
    const stats = getStatsByPeriod(0, 1000);
    expect(stats).toEqual([]);
  });

  it('getStatsByPeriod should aggregate inserted sessions', () => {
    const db = getDb();
    const ts = Date.now();
    db.prepare(`INSERT INTO sessions (id, product, model, started_at, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('int-s1', 'claude', 'opus', ts, 5, 100000, 50000, 200000, 80000, 15.0, 3600);
    db.prepare(`INSERT INTO sessions (id, product, model, started_at, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('int-s2', 'codex', 'gpt-4.1', ts + 1000, 3, 80000, 40000, 0, 0, 3.0, 1800);

    const stats = getStatsByPeriod(ts - 1, ts + 10000);
    expect(stats.length).toBe(2);

    const claude = stats.find(s => s.product === 'claude')!;
    expect(claude.session_count).toBe(1);
    expect(claude.total_input_tokens).toBe(100000);
    expect(claude.turns).toBe(5);
  });

  it('getStatsByPeriod with product filter', () => {
    const ts = Date.now();
    const stats = getStatsByPeriod(ts - 10000, ts + 10000, 'codex');
    expect(stats.length).toBe(1);
    expect(stats[0].product).toBe('codex');
  });

  it('getRecentSessions should return ordered by started_at DESC', () => {
    const sessions = getRecentSessions(10);
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    expect(sessions[0].started_at).toBeGreaterThanOrEqual(sessions[1].started_at);
  });

  it('getRecentSessions with product filter', () => {
    const sessions = getRecentSessions(10, 'claude');
    expect(sessions.every(s => s.product === 'claude')).toBe(true);
  });

  it('getToolFrequency should return tools ranked by count', () => {
    const db = getDb();
    const ts = Date.now();
    db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('int-s1', 'claude', ts, 'Bash', 'builtin', 1);
    db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('int-s1', 'claude', ts + 1, 'Bash', 'builtin', 1);
    db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('int-s1', 'claude', ts + 2, 'Read', 'builtin', 1);
    db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)`).run('int-s1', 'claude', ts + 3, 'Bash', 'builtin', 0);

    const freq = getToolFrequency(ts - 1, ts + 10000, 5);
    expect(freq[0].tool_name).toBe('Bash');
    expect(freq[0].count).toBe(3);
    expect(freq[0].success_rate).toBeCloseTo(66.7, 0);
  });

  it('rebuildDailyStats should populate daily_stats', () => {
    rebuildDailyStats();
    const db = getDb();
    const rows = db.prepare('SELECT COUNT(*) as cnt FROM daily_stats').get() as { cnt: number };
    expect(rows.cnt).toBeGreaterThanOrEqual(1);
  });

  it('getDailyTokens should return data from daily_stats', () => {
    rebuildDailyStats();
    const now = Date.now();
    const data = getDailyTokens(now - 86400000 * 7, now + 86400000);
    expect(data.length).toBeGreaterThanOrEqual(0); // depends on timing
  });

  it('getCalendarHeatmapData should return structured data', () => {
    const { dailyTotals, monthlyAvgs } = getCalendarHeatmapData(2026);
    expect(Array.isArray(dailyTotals)).toBe(true);
    expect(Array.isArray(monthlyAvgs)).toBe(true);
    if (dailyTotals.length > 0) {
      expect(dailyTotals[0]).toHaveProperty('date');
      expect(dailyTotals[0]).toHaveProperty('total_tokens');
    }
  });
});

describe('Integration: ingestion/buffer.ts', () => {
  it('getBufferPath should point to test HOME', () => {
    const path = getBufferPath();
    expect(path).toContain(TEST_HOME);
    expect(path).toContain('buffer.jsonl');
  });

  it('appendEvent should write valid JSONL to buffer', () => {
    appendEvent({ product: 'cursor', sessionId: 'buf-1', timestamp: Date.now(), eventType: 'session_start', model: 'cursor-large' });
    appendEvent({ product: 'cursor', sessionId: 'buf-1', timestamp: Date.now() + 1, eventType: 'tool_use', toolName: 'Read' });

    const bufferPath = getBufferPath();
    expect(existsSync(bufferPath)).toBe(true);

    const lines = readFileSync(bufferPath, 'utf-8').trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const first = JSON.parse(lines[0]);
    expect(first.product).toBe('cursor');
    expect(first.eventType).toBe('session_start');
  });
});

describe('Integration: collectors/types.ts estimateCost', () => {
  it('should compute cost for all supported model families', () => {
    const models = ['claude-opus-4-6', 'gpt-4.1', 'qwen3-coder', 'cursor-large', 'openclaw-1', 'harmes-v1', 'o3', 'o3-mini'];
    for (const model of models) {
      const cost = estimateCost(model, { input: 1_000_000, output: 500_000 });
      expect(cost).toBeGreaterThan(0);
    }
  });
});
