import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import Database from 'better-sqlite3';
import { getDb } from '../storage/db.js';
import { getSyncState, setSyncState } from '../storage/queries.js';
import { estimateCost } from './types.js';

const CODEX_DIR = join(homedir(), '.codex');
const STATE_DB = join(CODEX_DIR, 'state_5.sqlite');
const SESSIONS_DIR = join(CODEX_DIR, 'sessions');
const AUDIT_FILE = join(CODEX_DIR, 'audit', 'audit.jsonl');

interface CodexThread {
  id: string;
  model_provider: string;
  model: string;
  tokens_used: number;
  created_at: string;
  updated_at: string;
  cli_version: string;
  source: string;
}

interface CodexAuditEntry {
  type: string;
  session_id?: string;
  timestamp?: string;
  tool_name?: string;
  tool_type?: string;
  success?: boolean;
}

export function collectCodexSessions(): number {
  if (!existsSync(STATE_DB)) return 0;

  const codexDb = new Database(STATE_DB, { readonly: true });
  const db = getDb();

  const lastSync = getSyncState('codex_last_updated');
  const lastUpdated = lastSync ?? '1970-01-01T00:00:00Z';

  let threads: CodexThread[];
  try {
    threads = codexDb.prepare(`
      SELECT id, model_provider, model, tokens_used, created_at, updated_at, cli_version, source
      FROM threads
      WHERE updated_at > ?
      ORDER BY created_at ASC
    `).all(lastUpdated) as CodexThread[];
  } catch {
    codexDb.close();
    return 0;
  }

  if (threads.length === 0) {
    codexDb.close();
    return 0;
  }

  const insertSession = db.prepare(`
    INSERT INTO sessions (id, product, model, model_provider, started_at, ended_at,
      duration_seconds, total_input_tokens, total_output_tokens, estimated_cost_usd)
    VALUES (?, 'codex', ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      model = COALESCE(excluded.model, sessions.model),
      ended_at = excluded.ended_at,
      duration_seconds = excluded.duration_seconds,
      total_input_tokens = excluded.total_input_tokens,
      total_output_tokens = excluded.total_output_tokens,
      estimated_cost_usd = excluded.estimated_cost_usd
  `);

  const insertMany = db.transaction((rows: CodexThread[]) => {
    for (const thread of rows) {
      const startedAt = new Date(thread.created_at).getTime();
      const endedAt = new Date(thread.updated_at).getTime();
      const duration = Math.round((endedAt - startedAt) / 1000);

      // Codex only provides total tokens_used, approximate 30% input / 70% output split
      const inputTokens = Math.round(thread.tokens_used * 0.7);
      const outputTokens = Math.round(thread.tokens_used * 0.3);

      const cost = estimateCost(thread.model, { input: inputTokens, output: outputTokens });

      insertSession.run(
        thread.id, thread.model, thread.model_provider,
        startedAt, endedAt, duration,
        inputTokens, outputTokens, cost
      );
    }
  });

  insertMany(threads);

  const maxUpdated = threads[threads.length - 1].updated_at;
  setSyncState('codex_last_updated', maxUpdated);

  codexDb.close();
  return threads.length;
}

export function collectCodexToolEvents(): number {
  let collected = 0;

  // Primary source: session JSONL files (contain function_call events)
  collected += collectFromSessionFiles();

  // Secondary source: audit.jsonl (if hooks wrote to it)
  collected += collectFromAuditFile();

  return collected;
}

function collectFromSessionFiles(): number {
  if (!existsSync(SESSIONS_DIR)) return 0;

  const db = getDb();
  const lastSync = getSyncState('codex_sessions_mtime');
  const lastMtime = lastSync ? parseInt(lastSync, 10) : 0;
  let maxMtime = lastMtime;
  let collected = 0;

  const insertTool = db.prepare(`
    INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success)
    VALUES (?, 'codex', ?, ?, 'builtin', 1)
  `);

  // Recursively find all .jsonl files under sessions/
  const sessionFiles: string[] = [];
  function walk(dir: string) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.jsonl')) sessionFiles.push(full);
    }
  }
  walk(SESSIONS_DIR);

  const upsertSessionTurns = db.prepare(`
    INSERT INTO sessions (id, product, started_at, turns, total_prompt_chars)
    VALUES (?, 'codex', ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      turns = MAX(sessions.turns, excluded.turns),
      total_prompt_chars = MAX(sessions.total_prompt_chars, excluded.total_prompt_chars)
  `);

  const processFile = db.transaction((filePath: string) => {
    const stat = statSync(filePath);
    if (stat.mtimeMs <= lastMtime) return;
    if (stat.mtimeMs > maxMtime) maxMtime = stat.mtimeMs;

    const fname = basename(filePath, '.jsonl');
    const uuidMatch = fname.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/);
    const sessionId = uuidMatch ? uuidMatch[1] : fname;

    let turns = 0;
    let promptChars = 0;

    const content = readFileSync(filePath, 'utf-8');
    for (const line of content.split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);

        // Count turns from turn_context entries
        if (obj.type === 'turn_context') {
          turns++;
        }

        // Extract user prompt text from event_msg.user_message
        if (obj.type === 'event_msg') {
          const payload = obj.payload;
          if (payload?.type === 'user_message' && payload.message) {
            promptChars += (payload.message as string).length;
          }
        }

        // Tool events from response_item
        if (obj.type === 'response_item') {
          const payload = obj.payload;
          if (!payload) continue;
          if (payload.type === 'function_call' && payload.name) {
            const ts = obj.timestamp ? new Date(obj.timestamp).getTime() : Date.now();
            insertTool.run(sessionId, ts, payload.name);
            collected++;
          }
          if (payload.type === 'custom_tool_call' && payload.name) {
            const ts = obj.timestamp ? new Date(obj.timestamp).getTime() : Date.now();
            insertTool.run(sessionId, ts, payload.name);
            collected++;
          }
        }
      } catch { continue; }
    }

    if (turns > 0 || promptChars > 0) {
      const firstTs = content.split('\n').find(l => l.trim())
        ? (() => { try { return new Date(JSON.parse(content.split('\n').find(l => l.trim())!).timestamp).getTime(); } catch { return Date.now(); } })()
        : Date.now();
      upsertSessionTurns.run(sessionId, firstTs, turns, promptChars);
    }
  });

  for (const file of sessionFiles) {
    processFile(file);
  }

  if (maxMtime > lastMtime) {
    setSyncState('codex_sessions_mtime', String(maxMtime));
  }
  return collected;
}

function collectFromAuditFile(): number {
  if (!existsSync(AUDIT_FILE)) return 0;

  const db = getDb();
  const lastOffset = getSyncState('codex_audit_offset');
  const offset = lastOffset ? parseInt(lastOffset, 10) : 0;

  const content = readFileSync(AUDIT_FILE, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  if (lines.length <= offset) return 0;

  const newLines = lines.slice(offset);
  let collected = 0;

  const insertTool = db.prepare(`
    INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success)
    VALUES (?, 'codex', ?, ?, ?, ?)
  `);

  const insertMany = db.transaction((entries: CodexAuditEntry[]) => {
    for (const entry of entries) {
      const event = (entry as any)._event ?? entry.type;
      const sessionId = (entry as any).sessionId ?? entry.session_id;
      const toolName = (entry as any).toolName ?? entry.tool_name;
      const toolType = (entry as any).toolType ?? entry.tool_type;
      const timestamp = (entry as any).ts ?? entry.timestamp;

      if ((event === 'tool_input' || event === 'tool_use') && sessionId && toolName) {
        const ts = timestamp ? new Date(timestamp).getTime() : Date.now();
        insertTool.run(sessionId, ts, toolName, toolType ?? 'builtin', 1);
        collected++;
      }
    }
  });

  const parsed: CodexAuditEntry[] = [];
  for (const line of newLines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      continue;
    }
  }

  insertMany(parsed);
  setSyncState('codex_audit_offset', String(lines.length));

  return collected;
}
