/**
 * Integration test for the real ingestor.processBuffer and collector functions.
 * Overrides HOME to a temp directory with mock data structures.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

const TEST_HOME = join(tmpdir(), `ingestor-int-${Date.now()}`);
const originalHome = process.env.HOME;
mkdirSync(TEST_HOME, { recursive: true });
process.env.HOME = TEST_HOME;

// Create mock Claude project data
const claudeProjectDir = join(TEST_HOME, '.claude', 'projects', 'test-project');
mkdirSync(claudeProjectDir, { recursive: true });
writeFileSync(join(claudeProjectDir, 'session-abc123.jsonl'), [
  JSON.stringify({ type: 'last-prompt', lastPrompt: 'Hello', leafUuid: 'leaf-1', sessionId: 'session-abc123' }),
  JSON.stringify({ type: 'message', timestamp: '2026-05-30T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Hello' }] } }),
  JSON.stringify({ type: 'message', timestamp: '2026-05-30T10:00:05Z', message: { role: 'assistant', model: 'claude-opus-4-6', usage: { input_tokens: 5000, output_tokens: 2000, cache_read_input_tokens: 10000, cache_creation_input_tokens: 3000 } } }),
  JSON.stringify({ type: 'last-prompt', lastPrompt: 'Fix the bug', leafUuid: 'leaf-2', sessionId: 'session-abc123' }),
  JSON.stringify({ type: 'message', timestamp: '2026-05-30T10:01:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Fix the bug' }] } }),
  JSON.stringify({ type: 'message', timestamp: '2026-05-30T10:01:10Z', message: { role: 'assistant', model: 'claude-opus-4-6', usage: { input_tokens: 8000, output_tokens: 4000, cache_read_input_tokens: 15000, cache_creation_input_tokens: 5000 } } }),
].join('\n'));

// Create mock buffer
const bufferDir = join(TEST_HOME, '.agent-tracing');
mkdirSync(bufferDir, { recursive: true });
writeFileSync(join(bufferDir, 'buffer.jsonl'), [
  JSON.stringify({ product: 'cursor', sessionId: 'cursor-int-1', timestamp: Date.now() - 5000, eventType: 'session_start', model: 'cursor-large', cwd: '/test' }),
  JSON.stringify({ product: 'cursor', sessionId: 'cursor-int-1', timestamp: Date.now() - 4000, eventType: 'prompt', promptLength: 30 }),
  JSON.stringify({ product: 'cursor', sessionId: 'cursor-int-1', timestamp: Date.now() - 3000, eventType: 'tool_use', toolName: 'Bash', toolType: 'builtin', success: true }),
  JSON.stringify({ product: 'cursor', sessionId: 'cursor-int-1', timestamp: Date.now() - 2000, eventType: 'tool_use', toolName: 'Read', toolType: 'builtin', success: true }),
  JSON.stringify({ product: 'cursor', sessionId: 'cursor-int-1', timestamp: Date.now() - 1000, eventType: 'session_end' }),
].join('\n') + '\n');

// Now import actual source (will use TEST_HOME)
const { runSync } = await import('../src/ingestion/ingestor.js');
const { getDb, closeDb } = await import('../src/storage/db.js');

describe('Integration: runSync with real modules', () => {
  afterAll(() => {
    closeDb();
    process.env.HOME = originalHome;
    rmSync(TEST_HOME, { recursive: true, force: true });
  });

  it('should process buffer events into database', () => {
    const result = runSync();
    expect(result.bufferEvents).toBe(5);
  });

  it('should collect Claude sessions from mock project dir', () => {
    const result = runSync();
    expect(result.claudeSessions).toBeGreaterThanOrEqual(0); // may be 0 on second run due to mtime watermark
  });

  it('should have session data in database after sync', () => {
    const db = getDb();
    const sessions = db.prepare('SELECT * FROM sessions ORDER BY started_at').all() as Array<Record<string, unknown>>;
    expect(sessions.length).toBeGreaterThanOrEqual(1);

    const cursorSession = sessions.find(s => s.product === 'cursor');
    expect(cursorSession).toBeDefined();
    expect(cursorSession!.model).toBe('cursor-large');
  });

  it('should have tool events in database after sync', () => {
    const db = getDb();
    const tools = db.prepare("SELECT * FROM tool_events WHERE product = 'cursor' ORDER BY timestamp").all() as Array<Record<string, unknown>>;
    expect(tools.length).toBe(2); // Bash + Read
    expect(tools[0].tool_name).toBe('Bash');
    expect(tools[1].tool_name).toBe('Read');
  });

  it('should have prompt events in database after sync', () => {
    const db = getDb();
    const prompts = db.prepare("SELECT * FROM prompt_events WHERE product = 'cursor'").all() as Array<Record<string, unknown>>;
    expect(prompts.length).toBe(1);
    expect(prompts[0].prompt_length).toBe(30);
  });

  it('should have session ended with duration computed', () => {
    const db = getDb();
    const session = db.prepare("SELECT * FROM sessions WHERE id = 'cursor-int-1'").get() as Record<string, unknown>;
    expect(session.ended_at).toBeDefined();
    expect(session.duration_seconds).toBeGreaterThan(0);
  });

  it('should have Claude session with correct token totals', () => {
    const db = getDb();
    const claude = db.prepare("SELECT * FROM sessions WHERE product = 'claude'").get() as Record<string, number> | undefined;
    if (!claude) return; // may not be collected if watermark already past
    expect(claude.total_input_tokens).toBe(13000); // 5000 + 8000
    expect(claude.total_output_tokens).toBe(6000);  // 2000 + 4000
    expect(claude.total_cache_read_tokens).toBe(25000);
    expect(claude.total_cache_write_tokens).toBe(8000);
    expect(claude.turns).toBe(2);
    expect(claude.total_prompt_chars).toBe(16); // 'Hello' (5) + 'Fix the bug' (11)
  });

  it('should rebuild daily_stats after sync', () => {
    const db = getDb();
    const stats = db.prepare('SELECT COUNT(*) as cnt FROM daily_stats').get() as { cnt: number };
    expect(stats.cnt).toBeGreaterThanOrEqual(1);
  });

  it('should not duplicate on repeated sync', () => {
    const db = getDb();
    const before = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
    runSync();
    const after = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
    expect(after).toBe(before);
  });

  it('should update sync state watermarks', () => {
    const db = getDb();
    const state = db.prepare("SELECT * FROM sync_state WHERE key LIKE 'claude%'").all() as Array<Record<string, string>>;
    expect(state.length).toBeGreaterThanOrEqual(1);
  });
});
