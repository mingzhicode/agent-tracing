import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../src/ingestion/schema.js';

function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

function insertSession(db: Database.Database, id: string, product: string, opts: {
  model?: string;
  startedAt: number;
  endedAt?: number;
  promptCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cost?: number;
}) {
  const duration = opts.endedAt ? Math.round((opts.endedAt - opts.startedAt) / 1000) : null;
  db.prepare(`
    INSERT INTO sessions (id, product, model, started_at, ended_at, duration_seconds,
      turns, total_input_tokens, total_output_tokens,
      total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, product, opts.model ?? null, opts.startedAt, opts.endedAt ?? null,
    duration, opts.promptCount ?? 0, opts.inputTokens ?? 0, opts.outputTokens ?? 0,
    opts.cacheReadTokens ?? 0, opts.cacheWriteTokens ?? 0, opts.cost ?? 0);
}

function insertToolEvent(db: Database.Database, sessionId: string, product: string, ts: number, toolName: string, success = 1) {
  db.prepare(`
    INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success)
    VALUES (?, ?, ?, ?, 'builtin', ?)
  `).run(sessionId, product, ts, toolName, success);
}

describe('getStatsByPeriod logic', () => {
  let db: Database.Database;

  beforeEach(() => { db = createTestDb(); });
  afterEach(() => db.close());

  it('should aggregate stats within time range', () => {
    const base = 1717000000000;
    insertSession(db, 's1', 'claude', { startedAt: base, inputTokens: 1000, outputTokens: 500, promptCount: 5 });
    insertSession(db, 's2', 'claude', { startedAt: base + 1000, inputTokens: 2000, outputTokens: 1000, promptCount: 10 });
    insertSession(db, 's3', 'codex', { startedAt: base + 2000, inputTokens: 3000, outputTokens: 1500, promptCount: 8 });
    // Outside range
    insertSession(db, 's4', 'claude', { startedAt: base + 100000000, inputTokens: 9999, outputTokens: 9999 });

    const rows = db.prepare(`
      SELECT product, COUNT(*) as session_count, SUM(total_input_tokens) as total_input,
             SUM(turns) as total_prompts
      FROM sessions
      WHERE started_at >= ? AND started_at < ?
      GROUP BY product
      ORDER BY product
    `).all(base, base + 10000) as Array<Record<string, number | string>>;

    expect(rows).toHaveLength(2);
    expect(rows[0].product).toBe('claude');
    expect(rows[0].session_count).toBe(2);
    expect(rows[0].total_input).toBe(3000);
    expect(rows[0].total_prompts).toBe(15);
    expect(rows[1].product).toBe('codex');
    expect(rows[1].session_count).toBe(1);
  });

  it('should filter by product', () => {
    const base = 1717000000000;
    insertSession(db, 's1', 'claude', { startedAt: base, inputTokens: 1000 });
    insertSession(db, 's2', 'codex', { startedAt: base, inputTokens: 2000 });
    insertSession(db, 's3', 'cursor', { startedAt: base, inputTokens: 3000 });

    const rows = db.prepare(`
      SELECT product, SUM(total_input_tokens) as total_input
      FROM sessions WHERE started_at >= ? AND started_at < ? AND product = ?
      GROUP BY product
    `).all(base - 1, base + 1, 'codex') as Array<Record<string, unknown>>;

    expect(rows).toHaveLength(1);
    expect(rows[0].total_input).toBe(2000);
  });

  it('should return empty for no data in range', () => {
    const rows = db.prepare(`
      SELECT product FROM sessions WHERE started_at >= ? AND started_at < ? GROUP BY product
    `).all(0, 1) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(0);
  });
});

describe('getRecentSessions logic', () => {
  let db: Database.Database;

  beforeEach(() => { db = createTestDb(); });
  afterEach(() => db.close());

  it('should return sessions ordered by started_at DESC', () => {
    insertSession(db, 's1', 'claude', { startedAt: 1000 });
    insertSession(db, 's2', 'codex', { startedAt: 3000 });
    insertSession(db, 's3', 'cursor', { startedAt: 2000 });

    const rows = db.prepare('SELECT id FROM sessions ORDER BY started_at DESC LIMIT 10').all() as Array<{ id: string }>;
    expect(rows.map(r => r.id)).toEqual(['s2', 's3', 's1']);
  });

  it('should respect limit', () => {
    for (let i = 0; i < 50; i++) {
      insertSession(db, `s${i}`, 'claude', { startedAt: i * 1000 });
    }
    const rows = db.prepare('SELECT id FROM sessions ORDER BY started_at DESC LIMIT 20').all();
    expect(rows).toHaveLength(20);
  });
});

describe('getToolFrequency logic', () => {
  let db: Database.Database;

  beforeEach(() => { db = createTestDb(); });
  afterEach(() => db.close());

  it('should count tool usage and order by frequency', () => {
    const base = 1717000000000;
    for (let i = 0; i < 10; i++) insertToolEvent(db, 's1', 'claude', base + i, 'Bash');
    for (let i = 10; i < 15; i++) insertToolEvent(db, 's1', 'claude', base + i, 'Read');
    for (let i = 15; i < 23; i++) insertToolEvent(db, 's1', 'claude', base + i, 'Edit');

    const rows = db.prepare(`
      SELECT tool_name, COUNT(*) as count
      FROM tool_events WHERE timestamp >= ? AND timestamp < ?
      GROUP BY tool_name ORDER BY count DESC LIMIT 5
    `).all(base, base + 100) as Array<{ tool_name: string; count: number }>;

    expect(rows[0].tool_name).toBe('Bash');
    expect(rows[0].count).toBe(10);
    expect(rows[1].tool_name).toBe('Edit');
    expect(rows[1].count).toBe(8);
    expect(rows[2].tool_name).toBe('Read');
  });

  it('should compute success rate', () => {
    const base = 1717000000000;
    for (let i = 0; i < 8; i++) insertToolEvent(db, 's1', 'claude', base + i, 'Bash', 1);
    for (let i = 8; i < 10; i++) insertToolEvent(db, 's1', 'claude', base + i, 'Bash', 0);

    const row = db.prepare(`
      SELECT tool_name, ROUND(AVG(success) * 100, 1) as success_rate
      FROM tool_events WHERE tool_name = 'Bash'
      GROUP BY tool_name
    `).get() as { tool_name: string; success_rate: number };

    expect(row.success_rate).toBe(80.0);
  });
});

describe('getDailyTokens logic', () => {
  let db: Database.Database;

  beforeEach(() => { db = createTestDb(); });
  afterEach(() => db.close());

  it('should aggregate to daily_stats correctly', () => {
    // Insert sessions across 2 days
    const day1 = new Date('2026-05-28T10:00:00Z').getTime();
    const day2 = new Date('2026-05-29T10:00:00Z').getTime();

    insertSession(db, 's1', 'claude', { startedAt: day1, inputTokens: 1000, outputTokens: 500, cost: 1.5 });
    insertSession(db, 's2', 'claude', { startedAt: day1 + 3600000, inputTokens: 2000, outputTokens: 1000, cost: 3.0 });
    insertSession(db, 's3', 'codex', { startedAt: day2, inputTokens: 5000, outputTokens: 2500, cost: 2.0 });

    // Rebuild daily stats
    db.exec(`
      DELETE FROM daily_stats;
      INSERT INTO daily_stats (date, product, model, session_count, turns,
        total_input_tokens, total_output_tokens, estimated_cost_usd)
      SELECT
        date(started_at / 1000, 'unixepoch') as date,
        product, COALESCE(model, ''),
        COUNT(*), SUM(turns),
        SUM(total_input_tokens), SUM(total_output_tokens), SUM(estimated_cost_usd)
      FROM sessions GROUP BY date, product, model
    `);

    const rows = db.prepare('SELECT * FROM daily_stats ORDER BY date, product').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0].product).toBe('claude');
    expect(rows[0].total_input_tokens).toBe(3000);
    expect(rows[0].session_count).toBe(2);
    expect(rows[1].product).toBe('codex');
    expect(rows[1].total_input_tokens).toBe(5000);
  });
});

describe('Schema constraints', () => {
  let db: Database.Database;

  beforeEach(() => { db = createTestDb(); });
  afterEach(() => db.close());

  it('should enforce session id uniqueness', () => {
    insertSession(db, 'dup', 'claude', { startedAt: 1000 });
    expect(() => {
      db.prepare('INSERT INTO sessions (id, product, started_at) VALUES (?, ?, ?)').run('dup', 'claude', 2000);
    }).toThrow();
  });

  it('should enforce tool_events unique constraint (session_id, timestamp, tool_name)', () => {
    const base = 1717000000000;
    insertToolEvent(db, 's1', 'claude', base, 'Bash');
    // Same key should be ignored
    db.prepare('INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success) VALUES (?, ?, ?, ?, ?, ?)').run('s1', 'claude', base, 'Bash', 'builtin', 1);

    const count = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
    expect(count).toBe(1);
  });

  it('should enforce token_events unique constraint', () => {
    db.prepare(`INSERT OR IGNORE INTO token_events (session_id, product, timestamp, event_type, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?, ?)`).run('s1', 'claude', 1000, 'completion', 500, 200);
    db.prepare(`INSERT OR IGNORE INTO token_events (session_id, product, timestamp, event_type, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?, ?)`).run('s1', 'claude', 1000, 'completion', 500, 200);

    const count = (db.prepare('SELECT COUNT(*) as cnt FROM token_events').get() as { cnt: number }).cnt;
    expect(count).toBe(1);
  });

  it('should allow different tools at same timestamp', () => {
    const base = 1717000000000;
    insertToolEvent(db, 's1', 'claude', base, 'Bash');
    insertToolEvent(db, 's1', 'claude', base, 'Read'); // different tool_name = allowed

    const count = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
    expect(count).toBe(2);
  });
});
