import { readFileSync, writeFileSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { getBufferPath } from './buffer.js';
import { getDb } from '../storage/db.js';
import { rebuildDailyStats } from '../storage/queries.js';
import { collectClaudeSessions, collectClaudeToolEvents } from '../collectors/claude-collector.js';
import { collectCodexSessions, collectCodexToolEvents } from '../collectors/codex-collector.js';
import { collectQwenSessions, collectQwenToolEvents } from '../collectors/qwen-collector.js';
import type { TraceEvent } from '../collectors/types.js';

export interface SyncResult {
  bufferEvents: number;
  claudeSessions: number;
  claudeTools: number;
  codexSessions: number;
  codexTools: number;
  qwenSessions: number;
  qwenTools: number;
}

export function runSync(): SyncResult {
  const result: SyncResult = {
    bufferEvents: 0,
    claudeSessions: 0,
    claudeTools: 0,
    codexSessions: 0,
    codexTools: 0,
    qwenSessions: 0,
    qwenTools: 0,
  };

  // 1. Process buffer.jsonl (real-time hook events)
  result.bufferEvents = processBuffer();

  // 2. Run backfill collectors
  result.claudeSessions = collectClaudeSessions();
  result.claudeTools = collectClaudeToolEvents();
  result.codexSessions = collectCodexSessions();
  result.codexTools = collectCodexToolEvents();
  result.qwenSessions = collectQwenSessions();
  result.qwenTools = collectQwenToolEvents();

  // 3. Rebuild daily aggregation
  rebuildDailyStats();

  return result;
}

function processBuffer(): number {
  const bufferPath = getBufferPath();
  if (!existsSync(bufferPath)) return 0;

  const content = readFileSync(bufferPath, 'utf-8').trim();
  if (!content) return 0;

  // Atomically swap buffer: rename to .processing, write empty buffer
  const processingPath = bufferPath + '.processing';
  renameSync(bufferPath, processingPath);
  writeFileSync(bufferPath, '', 'utf-8');

  const lines = content.split('\n').filter(Boolean);
  const db = getDb();
  let processed = 0;

  const insertTool = db.prepare(`
    INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, mcp_server, success)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPrompt = db.prepare(`
    INSERT OR IGNORE INTO prompt_events (session_id, product, timestamp, prompt_length)
    VALUES (?, ?, ?, ?)
  `);

  const upsertSession = db.prepare(`
    INSERT INTO sessions (id, product, model, started_at, cwd)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      model = COALESCE(excluded.model, sessions.model),
      cwd = COALESCE(excluded.cwd, sessions.cwd)
  `);

  const updateSessionEnd = db.prepare(`
    UPDATE sessions SET ended_at = ?, duration_seconds = (? - started_at) / 1000
    WHERE id = ?
  `);

  const incrementTurns = db.prepare(`
    UPDATE sessions SET turns = turns + 1 WHERE id = ?
  `);

  const processAll = db.transaction((events: TraceEvent[]) => {
    for (const event of events) {
      switch (event.eventType) {
        case 'session_start':
          upsertSession.run(event.sessionId, event.product, event.model ?? null, event.timestamp, event.cwd ?? null);
          break;

        case 'session_end':
          updateSessionEnd.run(event.timestamp, event.timestamp, event.sessionId);
          break;

        case 'prompt':
          insertPrompt.run(event.sessionId, event.product, event.timestamp, event.promptLength ?? 0);
          incrementTurns.run(event.sessionId);
          break;

        case 'tool_use':
        case 'tool_error':
          insertTool.run(
            event.sessionId, event.product, event.timestamp,
            event.toolName ?? 'unknown', event.toolType ?? 'builtin',
            event.mcpServer ?? null, event.success !== false ? 1 : 0
          );
          break;
      }
      processed++;
    }
  });

  const events: TraceEvent[] = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line) as TraceEvent);
    } catch {
      continue;
    }
  }

  processAll(events);

  try {
    unlinkSync(processingPath);
  } catch {
    // Ignore
  }

  return processed;
}
