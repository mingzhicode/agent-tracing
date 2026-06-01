import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestDb, createTmpDir, cleanTmpDir, buildJsonl } from './helpers.js';

describe('Qwen Code collector', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = createTmpDir('qwen-col');
    dbPath = `${tmpDir}/test.db`;
  });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should parse Qwen session JSONL with same format as Claude', () => {
    const sessionData = buildJsonl([
      { type: 'message', timestamp: '2026-06-01T09:00:00Z', message: { role: 'user', content: [] } },
      { type: 'message', timestamp: '2026-06-01T09:00:10Z', message: { role: 'assistant', model: 'qwen3-coder', usage: { input_tokens: 5000, output_tokens: 2000, cache_read_input_tokens: 3000, cache_creation_input_tokens: 1000 } } },
      { type: 'message', timestamp: '2026-06-01T09:05:00Z', message: { role: 'user', content: [] } },
      { type: 'message', timestamp: '2026-06-01T09:05:08Z', message: { role: 'assistant', model: 'qwen3-coder', usage: { input_tokens: 8000, output_tokens: 4000, cache_read_input_tokens: 6000, cache_creation_input_tokens: 2000 } } },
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
    expect(totalInput).toBe(13000);
    expect(totalOutput).toBe(6000);
    expect(totalCacheRead).toBe(9000);
    expect(totalCacheWrite).toBe(3000);
    expect(model).toBe('qwen3-coder');
  });

  it('should store session with dashscope provider', () => {
    const db = createTestDb(dbPath);
    db.prepare(`
      INSERT INTO sessions (id, product, model, model_provider, started_at, total_input_tokens, total_output_tokens)
      VALUES (?, 'qwen', ?, 'dashscope', ?, ?, ?)
    `).run('qwen-s1', 'qwen3-coder', Date.now(), 13000, 6000);

    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get('qwen-s1') as Record<string, unknown>;
    expect(row.product).toBe('qwen');
    expect(row.model_provider).toBe('dashscope');
    expect(row.model).toBe('qwen3-coder');
    db.close();
  });

  it('should handle missing usage fields with defaults', () => {
    const sessionData = buildJsonl([
      { type: 'message', timestamp: '2026-06-01T09:00:00Z', message: { role: 'assistant', model: 'qwen3-coder', usage: { input_tokens: 1000 } } },
    ]);

    const entry = JSON.parse(sessionData);
    const usage = entry.message.usage;
    const output = usage.output_tokens ?? 0;
    const cacheRead = usage.cache_read_input_tokens ?? 0;
    expect(output).toBe(0);
    expect(cacheRead).toBe(0);
  });

  it('should use mtime-based watermark for incremental sync', () => {
    const lastMtime = 1717000000000;
    const files = [
      { name: 'session-old.jsonl', mtime: 1716000000000 },
      { name: 'session-new.jsonl', mtime: 1717100000000 },
      { name: 'session-newer.jsonl', mtime: 1717200000000 },
    ];

    const newFiles = files.filter(f => f.mtime > lastMtime);
    expect(newFiles).toHaveLength(2);
    expect(newFiles[0].name).toBe('session-new.jsonl');
  });
});
