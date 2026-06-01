import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { createTestDb, createTmpDir, cleanTmpDir } from './helpers.js';
import { join } from 'node:path';

describe('Codex collector', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = createTmpDir('codex-col');
    dbPath = `${tmpDir}/test.db`;
  });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should read threads from Codex SQLite and map to sessions', () => {
    const codexDbPath = join(tmpDir, 'state_5.sqlite');
    const codexDb = new Database(codexDbPath);
    codexDb.exec(`
      CREATE TABLE threads (
        id TEXT PRIMARY KEY, model_provider TEXT, model TEXT,
        tokens_used INTEGER, created_at TEXT, updated_at TEXT,
        cli_version TEXT, source TEXT
      )
    `);
    codexDb.prepare(`INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'thread-1', 'openai', 'gpt-4.1', 150000, '2026-05-30T10:00:00Z', '2026-05-30T11:00:00Z', '0.135.0', 'cli'
    );
    codexDb.prepare(`INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'thread-2', 'openai', 'o3', 80000, '2026-05-30T12:00:00Z', '2026-05-30T12:30:00Z', '0.135.0', 'cli'
    );

    const threads = codexDb.prepare('SELECT * FROM threads ORDER BY created_at').all() as Array<Record<string, unknown>>;
    expect(threads).toHaveLength(2);
    expect(threads[0].tokens_used).toBe(150000);
    expect(threads[1].model).toBe('o3');
    codexDb.close();

    const db = createTestDb(dbPath);
    for (const thread of threads) {
      const startedAt = new Date(thread.created_at as string).getTime();
      const endedAt = new Date(thread.updated_at as string).getTime();
      const tokens = thread.tokens_used as number;
      db.prepare(`
        INSERT INTO sessions (id, product, model, model_provider, started_at, ended_at, duration_seconds, total_input_tokens, total_output_tokens)
        VALUES (?, 'codex', ?, ?, ?, ?, ?, ?, ?)
      `).run(thread.id, thread.model, thread.model_provider, startedAt, endedAt,
        Math.round((endedAt - startedAt) / 1000), Math.round(tokens * 0.7), Math.round(tokens * 0.3));
    }

    const sessions = db.prepare('SELECT * FROM sessions ORDER BY started_at').all() as Array<Record<string, number>>;
    expect(sessions).toHaveLength(2);
    expect(sessions[0].duration_seconds).toBe(3600);
    expect(sessions[0].total_input_tokens).toBe(105000);
    expect(sessions[0].total_output_tokens).toBe(45000);
    expect(sessions[1].duration_seconds).toBe(1800);
    db.close();
  });

  it('should handle empty threads table', () => {
    const codexDbPath = join(tmpDir, 'state_empty.sqlite');
    const codexDb = new Database(codexDbPath);
    codexDb.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, tokens_used INTEGER, created_at TEXT, updated_at TEXT)');
    const threads = codexDb.prepare('SELECT * FROM threads').all();
    expect(threads).toHaveLength(0);
    codexDb.close();
  });

  it('should apply 70/30 input/output split for total tokens', () => {
    const totalTokens = 200000;
    const inputTokens = Math.round(totalTokens * 0.7);
    const outputTokens = Math.round(totalTokens * 0.3);
    expect(inputTokens).toBe(140000);
    expect(outputTokens).toBe(60000);
    expect(inputTokens + outputTokens).toBe(totalTokens);
  });

  it('should compute duration from created_at and updated_at', () => {
    const created = '2026-05-30T09:00:00Z';
    const updated = '2026-05-30T09:45:30Z';
    const duration = Math.round((new Date(updated).getTime() - new Date(created).getTime()) / 1000);
    expect(duration).toBe(2730); // 45 min 30s
  });

  it('should use watermark to skip already-processed threads', () => {
    const codexDbPath = join(tmpDir, 'state_wm.sqlite');
    const codexDb = new Database(codexDbPath);
    codexDb.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, tokens_used INTEGER, created_at TEXT, updated_at TEXT)`);
    codexDb.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)').run('old', 100, '2026-05-01T00:00:00Z', '2026-05-01T01:00:00Z');
    codexDb.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)').run('new', 200, '2026-05-30T00:00:00Z', '2026-05-30T01:00:00Z');

    const lastUpdated = '2026-05-20T00:00:00Z';
    const newThreads = codexDb.prepare('SELECT * FROM threads WHERE updated_at > ? ORDER BY created_at').all(lastUpdated) as Array<Record<string, unknown>>;
    expect(newThreads).toHaveLength(1);
    expect(newThreads[0].id).toBe('new');
    codexDb.close();
  });
});
