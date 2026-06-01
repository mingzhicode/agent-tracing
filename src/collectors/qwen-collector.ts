import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { getDb } from '../storage/db.js';
import { getSyncState, setSyncState } from '../storage/queries.js';
import { estimateCost } from './types.js';

const QWEN_DIR = join(homedir(), '.qwen');
const PROJECTS_DIR = join(QWEN_DIR, 'projects');

interface QwenMessage {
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
  };
  timestamp?: string;
}

export function collectQwenSessions(): number {
  if (!existsSync(PROJECTS_DIR)) return 0;

  const db = getDb();
  const lastSync = getSyncState('qwen_last_mtime');
  const lastMtime = lastSync ? parseInt(lastSync, 10) : 0;
  let maxMtime = lastMtime;
  let collected = 0;

  const projectDirs = readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory());

  for (const projectDir of projectDirs) {
    const projectPath = join(PROJECTS_DIR, projectDir.name);

    let files: string[];
    try {
      files = readdirSync(projectPath).filter(f => f.endsWith('.jsonl'));
    } catch {
      continue;
    }

    for (const file of files) {
      const filePath = join(projectPath, file);
      const stat = statSync(filePath);
      const mtime = stat.mtimeMs;

      if (mtime <= lastMtime) continue;
      if (mtime > maxMtime) maxMtime = mtime;

      const sessionId = basename(file, '.jsonl');
      processQwenSessionFile(db, sessionId, filePath);
      collected++;
    }
  }

  if (maxMtime > lastMtime) {
    setSyncState('qwen_last_mtime', String(maxMtime));
  }

  return collected;
}

function processQwenSessionFile(db: ReturnType<typeof getDb>, sessionId: string, filePath: string): void {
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

  for (const line of lines) {
    let entry: QwenMessage;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const ts = entry.timestamp ? new Date(entry.timestamp).getTime() : undefined;
    if (ts && !startedAt) startedAt = ts;
    if (ts) endedAt = ts;

    if ((entry as any).type === 'last-prompt') {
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
      const cacheRead = usage.cache_read_input_tokens ?? 0;
      const cacheWrite = usage.cache_creation_input_tokens ?? 0;
      totalInput += inputBase + cacheRead + cacheWrite;
      totalInputBase += inputBase;
      totalOutput += usage.output_tokens ?? 0;
      totalCacheRead += cacheRead;
      totalCacheWrite += cacheWrite;

      if (entry.message.model) model = entry.message.model;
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
    VALUES (?, 'qwen', ?, 'dashscope', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      model = COALESCE(excluded.model, sessions.model),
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
}

export function collectQwenToolEvents(): number {
  const auditFile = join(QWEN_DIR, 'audit', 'audit.jsonl');
  if (!existsSync(auditFile)) return 0;

  const db = getDb();
  const lastOffset = getSyncState('qwen_audit_offset');
  const offset = lastOffset ? parseInt(lastOffset, 10) : 0;

  const content = readFileSync(auditFile, 'utf-8');
  const lines = content.split('\n').filter(Boolean);

  if (lines.length <= offset) return 0;

  const newLines = lines.slice(offset);
  let collected = 0;

  const insertTool = db.prepare(`
    INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, mcp_server, success)
    VALUES (?, 'qwen', ?, ?, ?, ?, ?)
  `);

  const insertMany = db.transaction((entries: Array<{ type: string; session_id?: string; timestamp?: string; tool_name?: string; tool_type?: string; mcp_server?: string }>) => {
    for (const entry of entries) {
      if (entry.type === 'tool_input' && entry.session_id && entry.tool_name) {
        const ts = entry.timestamp ? new Date(entry.timestamp).getTime() : Date.now();
        insertTool.run(entry.session_id, ts, entry.tool_name, entry.tool_type ?? 'builtin', entry.mcp_server ?? null, 1);
        collected++;
      }
    }
  });

  const parsed: Array<{ type: string; session_id?: string; timestamp?: string; tool_name?: string; tool_type?: string; mcp_server?: string }> = [];
  for (const line of newLines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      continue;
    }
  }

  insertMany(parsed);
  setSyncState('qwen_audit_offset', String(lines.length));

  return collected;
}
