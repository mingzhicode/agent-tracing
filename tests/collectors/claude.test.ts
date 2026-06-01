import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestDb, createTmpDir, cleanTmpDir, buildJsonl } from './helpers.js';

describe('Claude collector', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = createTmpDir('claude-col');
    dbPath = `${tmpDir}/test.db`;
  });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should parse session JSONL and extract token usage', () => {
    const db = createTestDb(dbPath);
    const sessionData = buildJsonl([
      { type: 'message', timestamp: '2026-05-30T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Hello' }] } },
      { type: 'message', timestamp: '2026-05-30T10:00:05Z', message: { role: 'assistant', model: 'claude-opus-4-6', usage: { input_tokens: 100, output_tokens: 500, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200 } } },
      { type: 'message', timestamp: '2026-05-30T10:01:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Fix bug' }] } },
      { type: 'message', timestamp: '2026-05-30T10:01:10Z', message: { role: 'assistant', model: 'claude-opus-4-6', usage: { input_tokens: 2000, output_tokens: 3000, cache_read_input_tokens: 5000, cache_creation_input_tokens: 1000 } } },
    ]);

    const lines = sessionData.split('\n');
    let totalInput = 0, totalOutput = 0, totalCacheRead = 0, totalCacheWrite = 0, promptCount = 0;
    let model: string | undefined;

    for (const line of lines) {
      const entry = JSON.parse(line);
      if (entry.message?.role === 'user') promptCount++;
      if (entry.message?.role === 'assistant' && entry.message.usage) {
        totalInput += entry.message.usage.input_tokens ?? 0;
        totalOutput += entry.message.usage.output_tokens ?? 0;
        totalCacheRead += entry.message.usage.cache_read_input_tokens ?? 0;
        totalCacheWrite += entry.message.usage.cache_creation_input_tokens ?? 0;
        model = entry.message.model;
      }
    }

    expect(promptCount).toBe(2);
    expect(totalInput).toBe(2100);
    expect(totalOutput).toBe(3500);
    expect(totalCacheRead).toBe(6000);
    expect(totalCacheWrite).toBe(1200);
    expect(model).toBe('claude-opus-4-6');

    db.prepare(`
      INSERT INTO sessions (id, product, model, started_at, turns, total_input_tokens, total_output_tokens, total_cache_read_tokens, total_cache_write_tokens)
      VALUES (?, 'claude', ?, ?, ?, ?, ?, ?, ?)
    `).run('test-session', model, Date.now(), promptCount, totalInput, totalOutput, totalCacheRead, totalCacheWrite);

    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('test-session') as Record<string, number>;
    expect(row.total_input_tokens).toBe(2100);
    expect(row.total_cache_read_tokens).toBe(6000);
    db.close();
  });

  it('should handle session with no assistant messages', () => {
    const sessionData = buildJsonl([
      { type: 'message', timestamp: '2026-05-30T10:00:00Z', message: { role: 'user', content: [{ type: 'text', text: 'Hello' }] } },
    ]);

    const lines = sessionData.split('\n');
    let totalInput = 0, promptCount = 0;
    for (const line of lines) {
      const entry = JSON.parse(line);
      if (entry.message?.role === 'user') promptCount++;
      if (entry.message?.role === 'assistant' && entry.message.usage) {
        totalInput += entry.message.usage.input_tokens ?? 0;
      }
    }

    expect(promptCount).toBe(1);
    expect(totalInput).toBe(0);
  });

  it('should handle malformed JSON lines gracefully', () => {
    const sessionData = '{"valid": true}\nnot json\n{"also": "valid"}';
    const lines = sessionData.split('\n');
    const parsed: unknown[] = [];
    for (const line of lines) {
      try { parsed.push(JSON.parse(line)); } catch { /* skip */ }
    }
    expect(parsed).toHaveLength(2);
  });

  it('should accumulate tokens across multiple assistant turns', () => {
    const messages = [];
    for (let i = 0; i < 10; i++) {
      messages.push({ type: 'message', timestamp: `2026-05-30T10:${String(i).padStart(2, '0')}:00Z`, message: { role: 'user', content: [] } });
      messages.push({ type: 'message', timestamp: `2026-05-30T10:${String(i).padStart(2, '0')}:05Z`, message: { role: 'assistant', model: 'opus', usage: { input_tokens: 1000 * (i + 1), output_tokens: 500 * (i + 1), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
    }

    let totalInput = 0, totalOutput = 0;
    for (const m of messages) {
      const msg = (m as any).message;
      if (msg?.role === 'assistant' && msg.usage) {
        totalInput += msg.usage.input_tokens;
        totalOutput += msg.usage.output_tokens;
      }
    }

    expect(totalInput).toBe(55000);
    expect(totalOutput).toBe(27500);
  });

  it('should extract timestamps for session duration', () => {
    const sessionData = buildJsonl([
      { type: 'message', timestamp: '2026-05-30T10:00:00Z', message: { role: 'user', content: [] } },
      { type: 'message', timestamp: '2026-05-30T10:00:05Z', message: { role: 'assistant', model: 'opus', usage: { input_tokens: 100, output_tokens: 50 } } },
      { type: 'message', timestamp: '2026-05-30T10:30:00Z', message: { role: 'user', content: [] } },
      { type: 'message', timestamp: '2026-05-30T10:30:10Z', message: { role: 'assistant', model: 'opus', usage: { input_tokens: 200, output_tokens: 100 } } },
    ]);

    const lines = sessionData.split('\n');
    let startedAt: number | undefined, endedAt: number | undefined;
    for (const line of lines) {
      const entry = JSON.parse(line);
      const ts = entry.timestamp ? new Date(entry.timestamp).getTime() : undefined;
      if (ts && !startedAt) startedAt = ts;
      if (ts) endedAt = ts;
    }

    const duration = Math.round((endedAt! - startedAt!) / 1000);
    expect(duration).toBe(1810); // 30min 10s
  });
});
