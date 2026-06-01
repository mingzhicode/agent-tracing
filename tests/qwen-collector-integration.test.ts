/**
 * Isolated integration test for Qwen collector.
 * Sets up its own HOME with mock data before importing.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

const TEST_HOME = join(tmpdir(), `qwen-col-int-${Date.now()}`);
mkdirSync(TEST_HOME, { recursive: true });
process.env.HOME = TEST_HOME;

// Mock Qwen project data
const qwenProjectDir = join(TEST_HOME, '.qwen', 'projects', 'my-project');
mkdirSync(qwenProjectDir, { recursive: true });
mkdirSync(join(TEST_HOME, '.qwen', 'audit'), { recursive: true });

writeFileSync(join(qwenProjectDir, 'qwen-sess-a.jsonl'), [
  JSON.stringify({ type: 'last-prompt', lastPrompt: 'First prompt', leafUuid: 'q1' }),
  JSON.stringify({ type: 'message', timestamp: '2026-06-01T08:00:00Z', message: { role: 'user', content: [] } }),
  JSON.stringify({ type: 'message', timestamp: '2026-06-01T08:00:10Z', message: { role: 'assistant', model: 'qwen3-coder', usage: { input_tokens: 10000, output_tokens: 5000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 8000 } } }),
  JSON.stringify({ type: 'last-prompt', lastPrompt: 'Second prompt here', leafUuid: 'q2' }),
  JSON.stringify({ type: 'message', timestamp: '2026-06-01T08:05:00Z', message: { role: 'user', content: [] } }),
  JSON.stringify({ type: 'message', timestamp: '2026-06-01T08:05:12Z', message: { role: 'assistant', model: 'qwen3-coder', usage: { input_tokens: 15000, output_tokens: 8000, cache_read_input_tokens: 30000, cache_creation_input_tokens: 12000 } } }),
  JSON.stringify({ type: 'last-prompt', lastPrompt: 'Third prompt', leafUuid: 'q3' }),
  JSON.stringify({ type: 'message', timestamp: '2026-06-01T08:10:00Z', message: { role: 'user', content: [] } }),
  JSON.stringify({ type: 'message', timestamp: '2026-06-01T08:10:15Z', message: { role: 'assistant', model: 'qwen3-coder', usage: { input_tokens: 20000, output_tokens: 10000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }),
].join('\n'));

writeFileSync(join(TEST_HOME, '.qwen', 'audit', 'audit.jsonl'), [
  JSON.stringify({ type: 'tool_input', session_id: 'qwen-sess-a', timestamp: '2026-06-01T08:01:00Z', tool_name: 'Bash', tool_type: 'builtin' }),
  JSON.stringify({ type: 'tool_input', session_id: 'qwen-sess-a', timestamp: '2026-06-01T08:02:00Z', tool_name: 'Read', tool_type: 'builtin' }),
  JSON.stringify({ type: 'tool_input', session_id: 'qwen-sess-a', timestamp: '2026-06-01T08:06:00Z', tool_name: 'search', tool_type: 'mcp', mcp_server: 'knowledge' }),
].join('\n') + '\n');

const { getDb, closeDb } = await import('../src/storage/db.js');
const { collectQwenSessions, collectQwenToolEvents } = await import('../src/collectors/qwen-collector.js');

describe('Qwen collector (isolated)', () => {
  afterAll(() => {
    closeDb();
    process.env.HOME = homedir();
    rmSync(TEST_HOME, { recursive: true, force: true });
  });

  it('should collect Qwen sessions', () => {
    const count = collectQwenSessions();
    expect(count).toBe(1);
  });

  it('should have correct token totals', () => {
    const db = getDb();
    const session = db.prepare("SELECT * FROM sessions WHERE product = 'qwen'").get() as Record<string, number>;
    expect(session.total_input_tokens).toBe(45000);   // 10k + 15k + 20k
    expect(session.total_output_tokens).toBe(23000);  // 5k + 8k + 10k
    expect(session.total_cache_read_tokens).toBe(50000); // 20k + 30k + 0
    expect(session.total_cache_write_tokens).toBe(20000); // 8k + 12k + 0
    expect(session.turns).toBe(3);
  });

  it('should have computed duration', () => {
    const db = getDb();
    const session = db.prepare("SELECT * FROM sessions WHERE product = 'qwen'").get() as Record<string, number>;
    expect(session.duration_seconds).toBe(615); // 10:15 - 00:00
  });

  it('should collect Qwen tool events from audit', () => {
    const count = collectQwenToolEvents();
    expect(count).toBe(3);
  });

  it('should have tool events with MCP info', () => {
    const db = getDb();
    const tools = db.prepare("SELECT * FROM tool_events WHERE product = 'qwen' ORDER BY timestamp").all() as Array<Record<string, unknown>>;
    expect(tools.length).toBe(3);
    expect(tools[0].tool_name).toBe('Bash');
    expect(tools[2].tool_name).toBe('search');
    expect(tools[2].mcp_server).toBe('knowledge');
  });

  it('should not create extra tool events on repeated sync', () => {
    const db = getDb();
    const before = (db.prepare("SELECT COUNT(*) as cnt FROM tool_events WHERE product = 'qwen'").get() as { cnt: number }).cnt;
    collectQwenToolEvents();
    const after = (db.prepare("SELECT COUNT(*) as cnt FROM tool_events WHERE product = 'qwen'").get() as { cnt: number }).cnt;
    expect(after).toBe(before);
  });
});
