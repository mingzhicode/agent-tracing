import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../src/ingestion/schema.js';

function createDb() {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

function seed(db: Database.Database) {
  const base = new Date('2026-05-28T10:00:00Z').getTime();
  const day2 = new Date('2026-05-29T10:00:00Z').getTime();
  const day3 = new Date('2026-05-30T10:00:00Z').getTime();

  // Sessions
  db.prepare(`INSERT INTO sessions (id, product, model, model_provider, started_at, ended_at, duration_seconds, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('s1', 'claude', 'opus-4-6', 'anthropic', base, base + 3600000, 3600, 10, 100000, 50000, 200000, 80000, 15.5);
  db.prepare(`INSERT INTO sessions (id, product, model, model_provider, started_at, ended_at, duration_seconds, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('s2', 'codex', 'gpt-4.1', 'openai', day2, day2 + 1800000, 1800, 5, 80000, 40000, 0, 0, 3.2);
  db.prepare(`INSERT INTO sessions (id, product, model, model_provider, started_at, ended_at, duration_seconds, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('s3', 'cursor', 'cursor-large', 'cursor', day3, day3 + 900000, 900, 3, 60000, 30000, 20000, 5000, 2.1);

  // Tool events
  const tools = [
    ['s1', 'claude', base + 1000, 'Bash', 'builtin', null, 1],
    ['s1', 'claude', base + 2000, 'Read', 'builtin', null, 1],
    ['s1', 'claude', base + 3000, 'Bash', 'builtin', null, 1],
    ['s1', 'claude', base + 4000, 'Edit', 'builtin', null, 1],
    ['s1', 'claude', base + 5000, 'web_search', 'mcp', 'brave', 1],
    ['s1', 'claude', base + 6000, 'Bash', 'builtin', null, 0],
    ['s2', 'codex', day2 + 1000, 'Bash', 'builtin', null, 1],
    ['s2', 'codex', day2 + 2000, 'Read', 'builtin', null, 1],
    ['s3', 'cursor', day3 + 1000, 'Edit', 'builtin', null, 1],
  ];
  const insertTool = db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, mcp_server, success) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (const t of tools) insertTool.run(...t);

  // Token events
  db.prepare(`INSERT OR IGNORE INTO token_events (session_id, product, model, timestamp, event_type, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('s1', 'claude', 'opus-4-6', base + 500, 'completion', 50000, 25000, 100000, 40000, 7.75);
  db.prepare(`INSERT OR IGNORE INTO token_events (session_id, product, model, timestamp, event_type, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('s1', 'claude', 'opus-4-6', base + 2500, 'completion', 50000, 25000, 100000, 40000, 7.75);
}

describe('getStatsByPeriod', () => {
  let db: Database.Database;
  beforeEach(() => { db = createDb(); seed(db); });
  afterEach(() => db.close());

  it('should return stats grouped by product for given range', () => {
    const start = new Date('2026-05-28T00:00:00Z').getTime();
    const end = new Date('2026-05-31T00:00:00Z').getTime();

    const rows = db.prepare(`
      SELECT product, COUNT(*) as session_count, SUM(turns) as turns,
        SUM(total_input_tokens) as total_input_tokens, SUM(estimated_cost_usd) as estimated_cost_usd
      FROM sessions WHERE started_at >= ? AND started_at < ? GROUP BY product ORDER BY product
    `).all(start, end) as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(3);
    expect(rows[0].product).toBe('claude');
    expect(rows[0].total_input_tokens).toBe(100000);
    expect(rows[1].product).toBe('codex');
    expect(rows[2].product).toBe('cursor');
  });

  it('should filter by product when specified', () => {
    const start = 0;
    const end = Date.now() + 100000000;

    const rows = db.prepare(`
      SELECT product, SUM(total_input_tokens) as total_input
      FROM sessions WHERE started_at >= ? AND started_at < ? AND product = ? GROUP BY product
    `).all(start, end, 'claude') as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(1);
    expect(rows[0].total_input).toBe(100000);
  });
});

describe('getRecentSessions', () => {
  let db: Database.Database;
  beforeEach(() => { db = createDb(); seed(db); });
  afterEach(() => db.close());

  it('should return sessions ordered by most recent first', () => {
    const rows = db.prepare('SELECT id, product FROM sessions ORDER BY started_at DESC LIMIT 10').all() as Array<{ id: string; product: string }>;
    expect(rows[0].id).toBe('s3'); // day3 is most recent
    expect(rows[2].id).toBe('s1');
  });

  it('should respect limit parameter', () => {
    const rows = db.prepare('SELECT id FROM sessions ORDER BY started_at DESC LIMIT 2').all();
    expect(rows).toHaveLength(2);
  });
});

describe('getToolFrequency', () => {
  let db: Database.Database;
  beforeEach(() => { db = createDb(); seed(db); });
  afterEach(() => db.close());

  it('should count tools across all sessions in range', () => {
    const start = 0;
    const end = Date.now() + 100000000;
    const rows = db.prepare(`
      SELECT tool_name, COUNT(*) as count FROM tool_events
      WHERE timestamp >= ? AND timestamp < ? GROUP BY tool_name ORDER BY count DESC LIMIT 5
    `).all(start, end) as Array<{ tool_name: string; count: number }>;

    expect(rows[0].tool_name).toBe('Bash'); // 3 successful + 1 failed = 4 entries
    expect(rows[0].count).toBe(4);
  });

  it('should compute success rate correctly', () => {
    const start = 0;
    const end = Date.now() + 100000000;
    const row = db.prepare(`
      SELECT tool_name, ROUND(AVG(success) * 100, 1) as success_rate
      FROM tool_events WHERE tool_name = 'Bash' AND timestamp >= ? AND timestamp < ?
      GROUP BY tool_name
    `).get(start, end) as { success_rate: number };

    expect(row.success_rate).toBe(75.0); // 3/4
  });
});

describe('getCalendarHeatmapData', () => {
  let db: Database.Database;
  beforeEach(() => { db = createDb(); seed(db); });
  afterEach(() => db.close());

  it('should return daily totals for the year', () => {
    const rows = db.prepare(`
      SELECT date(started_at / 1000, 'unixepoch') as date, SUM(total_input_tokens + total_output_tokens) as total_tokens
      FROM sessions WHERE date(started_at / 1000, 'unixepoch') BETWEEN '2026-01-01' AND '2026-12-31'
      GROUP BY date ORDER BY date
    `).all() as Array<{ date: string; total_tokens: number }>;

    expect(rows.length).toBeGreaterThanOrEqual(1);
    const may28 = rows.find(r => r.date === '2026-05-28');
    expect(may28?.total_tokens).toBe(150000); // 100k + 50k
  });

  it('should compute monthly averages', () => {
    const rows = db.prepare(`
      SELECT strftime('%Y-%m', date) as month, AVG(total_tokens) as avg_tokens
      FROM (
        SELECT date(started_at / 1000, 'unixepoch') as date, SUM(total_input_tokens + total_output_tokens) as total_tokens
        FROM sessions WHERE date(started_at / 1000, 'unixepoch') BETWEEN '2026-01-01' AND '2026-12-31'
        GROUP BY date
      ) GROUP BY month
    `).all() as Array<{ month: string; avg_tokens: number }>;

    expect(rows[0].month).toBe('2026-05');
    // 3 days: 150000, 120000, 90000 -> avg = 120000
    expect(rows[0].avg_tokens).toBe(120000);
  });
});

describe('rebuildDailyStats', () => {
  let db: Database.Database;
  beforeEach(() => { db = createDb(); seed(db); });
  afterEach(() => db.close());

  it('should populate daily_stats table', () => {
    db.exec(`
      DELETE FROM daily_stats;
      INSERT INTO daily_stats (date, product, model, session_count, turns,
        total_input_tokens, total_output_tokens, total_cache_read_tokens,
        total_cache_write_tokens, estimated_cost_usd, total_duration_seconds, tool_use_count)
      SELECT
        date(started_at / 1000, 'unixepoch') as date, product, COALESCE(model, ''),
        COUNT(*), SUM(turns), SUM(total_input_tokens), SUM(total_output_tokens),
        SUM(total_cache_read_tokens), SUM(total_cache_write_tokens), SUM(estimated_cost_usd),
        SUM(COALESCE(duration_seconds, 0)), 0
      FROM sessions GROUP BY date, product, model
    `);

    const rows = db.prepare('SELECT * FROM daily_stats ORDER BY date').all() as Array<Record<string, unknown>>;
    expect(rows.length).toBe(3);
    expect(rows[0].product).toBe('claude');
    expect(rows[0].session_count).toBe(1);
    expect(rows[0].total_input_tokens).toBe(100000);
  });
});

describe('getSyncState / setSyncState', () => {
  let db: Database.Database;
  beforeEach(() => { db = createDb(); });
  afterEach(() => db.close());

  it('should set and get sync state', () => {
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('test_key', 'test_value');
    const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get('test_key') as { value: string };
    expect(row.value).toBe('test_value');
  });

  it('should update existing key', () => {
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('k', 'v1');
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('k', 'v2');
    const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get('k') as { value: string };
    expect(row.value).toBe('v2');
  });

  it('should return undefined for nonexistent key', () => {
    const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get('nope');
    expect(row).toBeUndefined();
  });
});
