import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../src/ingestion/schema.js';
import type { TraceEvent } from '../src/collectors/types.js';

function createTestDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

describe('Buffer and Ingestion', () => {
  let tmpDir: string;
  let bufferPath: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = join(tmpdir(), `ingest-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    mkdirSync(tmpDir, { recursive: true });
    bufferPath = join(tmpDir, 'buffer.jsonl');
    dbPath = join(tmpDir, 'test.db');
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('Buffer JSONL format', () => {
    it('should write valid JSONL lines', () => {
      const events: TraceEvent[] = [
        { product: 'claude', sessionId: 's1', timestamp: 1000, eventType: 'session_start', model: 'opus' },
        { product: 'codex', sessionId: 's2', timestamp: 2000, eventType: 'tool_use', toolName: 'Bash' },
        { product: 'cursor', sessionId: 's3', timestamp: 3000, eventType: 'prompt', promptLength: 42 },
      ];

      const lines = events.map(e => JSON.stringify(e));
      writeFileSync(bufferPath, lines.join('\n') + '\n');

      const content = readFileSync(bufferPath, 'utf-8');
      const parsed = content.trim().split('\n').map(l => JSON.parse(l));
      expect(parsed).toHaveLength(3);
      expect(parsed[0].product).toBe('claude');
      expect(parsed[1].toolName).toBe('Bash');
      expect(parsed[2].promptLength).toBe(42);
    });

    it('should handle empty buffer gracefully', () => {
      writeFileSync(bufferPath, '');
      const content = readFileSync(bufferPath, 'utf-8').trim();
      expect(content).toBe('');
    });
  });

  describe('Ingestion into SQLite', () => {
    it('should ingest session_start events into sessions table', () => {
      const db = createTestDb(dbPath);

      db.prepare(`
        INSERT INTO sessions (id, product, model, started_at, cwd)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET model = COALESCE(excluded.model, sessions.model)
      `).run('s1', 'claude', 'opus-4-6', 1717000000000, '/project');

      const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('s1') as Record<string, unknown>;
      expect(row.product).toBe('claude');
      expect(row.model).toBe('opus-4-6');
      expect(row.cwd).toBe('/project');
      db.close();
    });

    it('should ingest tool_use events with dedup', () => {
      const db = createTestDb(dbPath);

      const insert = db.prepare(`
        INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success)
        VALUES (?, ?, ?, ?, ?, ?)
      `);

      insert.run('s1', 'claude', 1717000001000, 'Bash', 'builtin', 1);
      insert.run('s1', 'claude', 1717000001000, 'Bash', 'builtin', 1); // duplicate
      insert.run('s1', 'claude', 1717000002000, 'Read', 'builtin', 1);

      const count = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
      expect(count).toBe(2); // dedup worked
      db.close();
    });

    it('should ingest prompt_events with dedup', () => {
      const db = createTestDb(dbPath);

      const insert = db.prepare(`
        INSERT OR IGNORE INTO prompt_events (session_id, product, timestamp, prompt_length)
        VALUES (?, ?, ?, ?)
      `);

      insert.run('s1', 'claude', 1717000001000, 50);
      insert.run('s1', 'claude', 1717000001000, 50); // same timestamp = duplicate
      insert.run('s1', 'claude', 1717000002000, 80);

      const count = (db.prepare('SELECT COUNT(*) as cnt FROM prompt_events').get() as { cnt: number }).cnt;
      expect(count).toBe(2);
      db.close();
    });

    it('should ingest token_events with dedup', () => {
      const db = createTestDb(dbPath);

      const insert = db.prepare(`
        INSERT OR IGNORE INTO token_events (session_id, product, model, timestamp, event_type, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost_usd)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insert.run('s1', 'claude', 'opus', 1717000001000, 'completion', 1000, 500, 200, 100, 0.05);
      insert.run('s1', 'claude', 'opus', 1717000001000, 'completion', 1000, 500, 200, 100, 0.05); // dup
      insert.run('s1', 'claude', 'opus', 1717000002000, 'completion', 2000, 800, 0, 0, 0.10);

      const count = (db.prepare('SELECT COUNT(*) as cnt FROM token_events').get() as { cnt: number }).cnt;
      expect(count).toBe(2);
      db.close();
    });

    it('should handle session upsert without clobbering turns', () => {
      const db = createTestDb(dbPath);

      // Buffer path: creates session with turns from increments
      db.prepare(`
        INSERT INTO sessions (id, product, started_at, turns)
        VALUES ('s1', 'claude', 1717000000000, 15)
      `).run();

      // Backfill path: upserts with its own turns
      db.prepare(`
        INSERT INTO sessions (id, product, model, started_at, turns, total_input_tokens, total_output_tokens, estimated_cost_usd)
        VALUES ('s1', 'claude', 'opus', 1717000000000, 12, 50000, 20000, 5.0)
        ON CONFLICT(id) DO UPDATE SET
          model = COALESCE(excluded.model, sessions.model),
          turns = MAX(sessions.turns, excluded.turns),
          total_input_tokens = excluded.total_input_tokens,
          total_output_tokens = excluded.total_output_tokens,
          estimated_cost_usd = excluded.estimated_cost_usd
      `).run();

      const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('s1') as Record<string, number>;
      expect(row.turns).toBe(15); // kept the higher value from buffer
      expect(row.total_input_tokens).toBe(50000); // updated from backfill
      db.close();
    });

    it('should handle session_end updating duration', () => {
      const db = createTestDb(dbPath);
      const startTs = 1717000000000;
      const endTs = startTs + 3600_000; // 1 hour later

      db.prepare('INSERT INTO sessions (id, product, started_at) VALUES (?, ?, ?)').run('s1', 'claude', startTs);
      db.prepare('UPDATE sessions SET ended_at = ?, duration_seconds = (? - started_at) / 1000 WHERE id = ?').run(endTs, endTs, 's1');

      const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('s1') as Record<string, number>;
      expect(row.duration_seconds).toBe(3600);
      expect(row.ended_at).toBe(endTs);
      db.close();
    });
  });

  describe('Atomic buffer swap', () => {
    it('should rename buffer to .processing during ingest', () => {
      writeFileSync(bufferPath, '{"product":"claude","sessionId":"s1","timestamp":1000,"eventType":"session_start"}\n');

      const processingPath = bufferPath + '.processing';
      const { renameSync } = require('node:fs');
      renameSync(bufferPath, processingPath);
      writeFileSync(bufferPath, '', 'utf-8');

      expect(existsSync(processingPath)).toBe(true);
      expect(readFileSync(bufferPath, 'utf-8')).toBe('');

      // Clean up
      rmSync(processingPath);
    });
  });
});
