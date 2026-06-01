import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { getDb } from '../storage/db.js';
import { getSyncState, setSyncState } from '../storage/queries.js';
import { estimateCost } from './types.js';

const CLAUDE_DIR = join(homedir(), '.claude');
const PROJECTS_DIR = join(CLAUDE_DIR, 'projects');

interface ClaudeMessage {
  type: string;
  message?: {
    role?: string;
    model?: string;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
    content?: Array<{ type: string; name?: string; input?: unknown }>;
  };
  sessionId?: string;
  timestamp?: string;
}

interface AuditEntry {
  _event?: string;
  type?: string;
  sessionId?: string;
  session_id?: string;
  ts?: string;
  timestamp?: string;
  toolName?: string;
  tool_name?: string;
  toolType?: string;
  tool_type?: string;
  mcpServer?: string;
  mcp_server?: string;
}

export function collectClaudeSessions(): number {
  if (!existsSync(PROJECTS_DIR)) return 0;

  const db = getDb();
  const lastSync = getSyncState('claude_last_mtime');
  const lastMtime = lastSync ? parseInt(lastSync, 10) : 0;
  let maxMtime = lastMtime;
  let collected = 0;

  const projectDirs = readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory());

  for (const projectDir of projectDirs) {
    const projectPath = join(PROJECTS_DIR, projectDir.name);
    const files = readdirSync(projectPath).filter(f => f.endsWith('.jsonl'));

    for (const file of files) {
      const filePath = join(projectPath, file);
      const stat = statSync(filePath);
      const mtime = stat.mtimeMs;

      if (mtime <= lastMtime) continue;
      if (mtime > maxMtime) maxMtime = mtime;

      const sessionId = basename(file, '.jsonl');
      processSessionFile(db, sessionId, filePath);
      collected++;
    }
  }

  if (maxMtime > lastMtime) {
    setSyncState('claude_last_mtime', String(maxMtime));
  }

  return collected;
}

function processSessionFile(db: Database, sessionId: string, filePath: string): void {
  const content = readFileSync(filePath, 'utf-8');
  const lines = content.trim().split('\n').filter(Boolean);

  let model: string | undefined;
  let startedAt: number | undefined;
  let endedAt: number | undefined;
  let totalInput = 0;
  let totalInputBase = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCacheWrite = 0;
  let turns = 0;
  let totalPromptChars = 0;
  const seenPrompts = new Set<string>();

  const tokenEvents: Array<{
    timestamp: number;
    model?: string;
    input: number;
    inputBase: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  }> = [];

  for (const line of lines) {
    let entry: ClaudeMessage;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.type === 'summary') {
      if (entry.sessionId) continue;
    }

    const ts = entry.timestamp ? new Date(entry.timestamp).getTime() : undefined;
    if (ts && !startedAt) startedAt = ts;
    if (ts) endedAt = ts;

    if (entry.type === 'last-prompt') {
      const text = (entry as any).lastPrompt as string | undefined;
      if (text) {
        const key = (entry as any).leafUuid ?? text.slice(0, 100);
        if (!seenPrompts.has(key)) {
          seenPrompts.add(key);
          turns++;
          totalPromptChars += text.length;
        }
      }
    }

    if (entry.message?.role === 'assistant' && entry.message.usage) {
      const usage = entry.message.usage;
      const inputBase = usage.input_tokens ?? 0;
      const output = usage.output_tokens ?? 0;
      const cacheRead = usage.cache_read_input_tokens ?? 0;
      const cacheWrite = usage.cache_creation_input_tokens ?? 0;
      const input = inputBase + cacheRead + cacheWrite;

      totalInput += input;
      totalInputBase += inputBase;
      totalOutput += output;
      totalCacheRead += cacheRead;
      totalCacheWrite += cacheWrite;

      if (entry.message.model) model = entry.message.model;

      if (ts) {
        tokenEvents.push({ timestamp: ts, model: entry.message.model, input, inputBase, output, cacheRead, cacheWrite });
      }
    }
  }

  if (!startedAt) return;

  const duration = endedAt && startedAt ? Math.round((endedAt - startedAt) / 1000) : null;
  const cost = estimateCost(model, {
    input: totalInputBase,
    output: totalOutput,
    cacheRead: totalCacheRead,
    cacheWrite: totalCacheWrite,
  });

  db.prepare(`
    INSERT INTO sessions (id, product, model, model_provider, started_at, ended_at,
      duration_seconds, turns, total_prompt_chars, total_input_tokens, total_output_tokens,
      total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd)
    VALUES (?, 'claude', ?, 'anthropic', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      model = COALESCE(excluded.model, sessions.model),
      model_provider = 'anthropic',
      ended_at = excluded.ended_at,
      duration_seconds = excluded.duration_seconds,
      turns = MAX(sessions.turns, excluded.turns),
      total_prompt_chars = MAX(sessions.total_prompt_chars, excluded.total_prompt_chars),
      total_input_tokens = excluded.total_input_tokens,
      total_output_tokens = excluded.total_output_tokens,
      total_cache_read_tokens = excluded.total_cache_read_tokens,
      total_cache_write_tokens = excluded.total_cache_write_tokens,
      estimated_cost_usd = excluded.estimated_cost_usd
  `).run(
    sessionId, model ?? null, startedAt, endedAt ?? null,
    duration, turns, totalPromptChars, totalInput, totalOutput,
    totalCacheRead, totalCacheWrite, cost
  );

  const insertToken = db.prepare(`
    INSERT OR IGNORE INTO token_events (session_id, product, model, timestamp, event_type,
      input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost_usd)
    VALUES (?, 'claude', ?, ?, 'completion', ?, ?, ?, ?, ?)
  `);

  const insertMany = db.transaction((events: typeof tokenEvents) => {
    for (const ev of events) {
      const evCost = estimateCost(ev.model ?? model, {
        input: ev.inputBase, output: ev.output, cacheRead: ev.cacheRead, cacheWrite: ev.cacheWrite,
      });
      insertToken.run(sessionId, ev.model ?? model ?? null, ev.timestamp, ev.input, ev.output, ev.cacheRead, ev.cacheWrite, evCost);
    }
  });

  insertMany(tokenEvents);
}

export function collectClaudeToolEvents(): number {
  const auditFile = join(CLAUDE_DIR, 'audit', 'audit.jsonl');
  if (!existsSync(auditFile)) return 0;

  const db = getDb();
  const lastOffset = getSyncState('claude_audit_offset');
  const offset = lastOffset ? parseInt(lastOffset, 10) : 0;

  const content = readFileSync(auditFile, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  if (lines.length <= offset) return 0;

  const newLines = lines.slice(offset);
  let collected = 0;

  const insertTool = db.prepare(`
    INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, mcp_server, success)
    VALUES (?, 'claude', ?, ?, ?, ?, ?)
  `);

  const insertMany = db.transaction((entries: AuditEntry[]) => {
    for (const entry of entries) {
      const event = entry._event ?? entry.type;
      const sessionId = entry.sessionId ?? entry.session_id;
      const toolName = entry.toolName ?? entry.tool_name;
      const toolType = entry.toolType ?? entry.tool_type;
      const mcpServer = entry.mcpServer ?? entry.mcp_server;
      const timestamp = entry.ts ?? entry.timestamp;

      if (event === 'tool_input' && sessionId && toolName) {
        const ts = timestamp ? new Date(timestamp).getTime() : Date.now();
        insertTool.run(sessionId, ts, toolName, toolType ?? 'builtin', mcpServer ?? null, 1);
        collected++;
      }
    }
  });

  const parsed: AuditEntry[] = [];
  for (const line of newLines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      continue;
    }
  }

  insertMany(parsed);
  setSyncState('claude_audit_offset', String(lines.length));

  return collected;
}

type Database = ReturnType<typeof getDb>;
