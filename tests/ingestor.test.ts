import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../src/ingestion/schema.js';
import type { TraceEvent } from '../src/collectors/types.js';

function createDb(path: string) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

describe('processBuffer logic (unit)', () => {
  let tmpDir: string;
  let dbPath: string;
  let bufferPath: string;

  beforeEach(() => {
    tmpDir = join(tmpdir(), `ingestor-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    mkdirSync(tmpDir, { recursive: true });
    dbPath = join(tmpDir, 'test.db');
    bufferPath = join(tmpDir, 'buffer.jsonl');
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  function writeBuffer(events: TraceEvent[]) {
    writeFileSync(bufferPath, events.map(e => JSON.stringify(e)).join('\n') + '\n');
  }

  function simulateProcessBuffer(db: Database.Database): number {
    if (!existsSync(bufferPath)) return 0;
    const content = readFileSync(bufferPath, 'utf-8').trim();
    if (!content) return 0;

    const processingPath = bufferPath + '.processing';
    const { renameSync } = require('node:fs');
    renameSync(bufferPath, processingPath);
    writeFileSync(bufferPath, '', 'utf-8');

    const lines = content.split('\n').filter(Boolean);
    let processed = 0;

    const insertTool = db.prepare(`INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, mcp_server, success) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const insertPrompt = db.prepare(`INSERT OR IGNORE INTO prompt_events (session_id, product, timestamp, prompt_length) VALUES (?, ?, ?, ?)`);
    const upsertSession = db.prepare(`INSERT INTO sessions (id, product, model, started_at, cwd) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET model = COALESCE(excluded.model, sessions.model), cwd = COALESCE(excluded.cwd, sessions.cwd)`);
    const updateEnd = db.prepare(`UPDATE sessions SET ended_at = ?, duration_seconds = (? - started_at) / 1000 WHERE id = ?`);
    const incPrompt = db.prepare(`UPDATE sessions SET turns = turns + 1 WHERE id = ?`);

    const processAll = db.transaction((events: TraceEvent[]) => {
      for (const event of events) {
        switch (event.eventType) {
          case 'session_start':
            upsertSession.run(event.sessionId, event.product, event.model ?? null, event.timestamp, event.cwd ?? null);
            break;
          case 'session_end':
            updateEnd.run(event.timestamp, event.timestamp, event.sessionId);
            break;
          case 'prompt':
            insertPrompt.run(event.sessionId, event.product, event.timestamp, event.promptLength ?? 0);
            incPrompt.run(event.sessionId);
            break;
          case 'tool_use':
          case 'tool_error':
            insertTool.run(event.sessionId, event.product, event.timestamp, event.toolName ?? 'unknown', event.toolType ?? 'builtin', event.mcpServer ?? null, event.success !== false ? 1 : 0);
            break;
        }
        processed++;
      }
    });

    const events: TraceEvent[] = [];
    for (const line of lines) {
      try { events.push(JSON.parse(line)); } catch { continue; }
    }
    processAll(events);

    try { rmSync(processingPath); } catch {}
    return processed;
  }

  it('should process session_start events', () => {
    const db = createDb(dbPath);
    writeBuffer([
      { product: 'claude', sessionId: 's1', timestamp: 1717000000000, eventType: 'session_start', model: 'opus-4-6', cwd: '/proj' },
    ]);
    const count = simulateProcessBuffer(db);
    expect(count).toBe(1);

    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('s1') as Record<string, unknown>;
    expect(row.product).toBe('claude');
    expect(row.model).toBe('opus-4-6');
    expect(row.cwd).toBe('/proj');
    db.close();
  });

  it('should process tool_use events', () => {
    const db = createDb(dbPath);
    writeBuffer([
      { product: 'codex', sessionId: 's1', timestamp: 1717000001000, eventType: 'tool_use', toolName: 'Bash', toolType: 'builtin', success: true },
      { product: 'codex', sessionId: 's1', timestamp: 1717000002000, eventType: 'tool_error', toolName: 'Edit', toolType: 'builtin', success: false },
    ]);
    simulateProcessBuffer(db);

    const rows = db.prepare('SELECT * FROM tool_events ORDER BY timestamp').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0].tool_name).toBe('Bash');
    expect(rows[0].success).toBe(1);
    expect(rows[1].tool_name).toBe('Edit');
    expect(rows[1].success).toBe(0);
    db.close();
  });

  it('should process prompt events and increment session turns', () => {
    const db = createDb(dbPath);
    db.prepare('INSERT INTO sessions (id, product, started_at, turns) VALUES (?, ?, ?, ?)').run('s1', 'cursor', 1717000000000, 0);

    writeBuffer([
      { product: 'cursor', sessionId: 's1', timestamp: 1717000001000, eventType: 'prompt', promptLength: 50 },
      { product: 'cursor', sessionId: 's1', timestamp: 1717000002000, eventType: 'prompt', promptLength: 80 },
    ]);
    simulateProcessBuffer(db);

    const session = db.prepare('SELECT turns FROM sessions WHERE id = ?').get('s1') as { turns: number };
    expect(session.turns).toBe(2);

    const prompts = db.prepare('SELECT * FROM prompt_events WHERE session_id = ?').all('s1') as Array<Record<string, number>>;
    expect(prompts).toHaveLength(2);
    expect(prompts[0].prompt_length).toBe(50);
    db.close();
  });

  it('should process session_end and compute duration', () => {
    const db = createDb(dbPath);
    const startTs = 1717000000000;
    db.prepare('INSERT INTO sessions (id, product, started_at) VALUES (?, ?, ?)').run('s1', 'harmes', startTs);

    const endTs = startTs + 1800_000; // 30 min
    writeBuffer([
      { product: 'harmes', sessionId: 's1', timestamp: endTs, eventType: 'session_end' },
    ]);
    simulateProcessBuffer(db);

    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('s1') as Record<string, number>;
    expect(row.ended_at).toBe(endTs);
    expect(row.duration_seconds).toBe(1800);
    db.close();
  });

  it('should handle empty buffer', () => {
    const db = createDb(dbPath);
    writeFileSync(bufferPath, '');
    const count = simulateProcessBuffer(db);
    expect(count).toBe(0);
    db.close();
  });

  it('should handle missing buffer file', () => {
    const db = createDb(dbPath);
    const count = simulateProcessBuffer(db);
    expect(count).toBe(0);
    db.close();
  });

  it('should skip malformed JSON lines', () => {
    const db = createDb(dbPath);
    writeFileSync(bufferPath, '{"product":"claude","sessionId":"s1","timestamp":1000,"eventType":"session_start"}\nnot json\n{"product":"codex","sessionId":"s2","timestamp":2000,"eventType":"session_start"}\n');
    const count = simulateProcessBuffer(db);
    expect(count).toBe(2);

    const sessions = db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as { cnt: number };
    expect(sessions.cnt).toBe(2);
    db.close();
  });

  it('should deduplicate tool events on repeated process', () => {
    const db = createDb(dbPath);
    const events: TraceEvent[] = [
      { product: 'openclaw', sessionId: 's1', timestamp: 1717000001000, eventType: 'tool_use', toolName: 'Bash', toolType: 'builtin', success: true },
    ];

    writeBuffer(events);
    simulateProcessBuffer(db);
    writeBuffer(events); // same events again
    simulateProcessBuffer(db);

    const count = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
    expect(count).toBe(1);
    db.close();
  });

  it('should atomically swap buffer file', () => {
    const db = createDb(dbPath);
    writeBuffer([{ product: 'claude', sessionId: 's1', timestamp: 1000, eventType: 'session_start' }]);
    simulateProcessBuffer(db);

    // After processing, buffer should be empty and .processing should be gone
    expect(readFileSync(bufferPath, 'utf-8')).toBe('');
    expect(existsSync(bufferPath + '.processing')).toBe(false);
    db.close();
  });

  it('should process a full session lifecycle', () => {
    const db = createDb(dbPath);
    const ts = 1717000000000;
    writeBuffer([
      { product: 'cursor', sessionId: 'full-1', timestamp: ts, eventType: 'session_start', model: 'cursor-large', cwd: '/app' },
      { product: 'cursor', sessionId: 'full-1', timestamp: ts + 1000, eventType: 'prompt', promptLength: 42 },
      { product: 'cursor', sessionId: 'full-1', timestamp: ts + 2000, eventType: 'tool_use', toolName: 'Read', toolType: 'builtin', success: true },
      { product: 'cursor', sessionId: 'full-1', timestamp: ts + 3000, eventType: 'tool_use', toolName: 'Edit', toolType: 'builtin', success: true },
      { product: 'cursor', sessionId: 'full-1', timestamp: ts + 4000, eventType: 'tool_error', toolName: 'Bash', success: false },
      { product: 'cursor', sessionId: 'full-1', timestamp: ts + 5000, eventType: 'prompt', promptLength: 30 },
      { product: 'cursor', sessionId: 'full-1', timestamp: ts + 60000, eventType: 'session_end' },
    ]);
    const count = simulateProcessBuffer(db);
    expect(count).toBe(7);

    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get('full-1') as Record<string, unknown>;
    expect(session.model).toBe('cursor-large');
    expect(session.turns).toBe(2);
    expect(session.duration_seconds).toBe(60);

    const tools = db.prepare('SELECT COUNT(*) as cnt FROM tool_events WHERE session_id = ?').get('full-1') as { cnt: number };
    expect(tools.cnt).toBe(3);
    db.close();
  });
});
