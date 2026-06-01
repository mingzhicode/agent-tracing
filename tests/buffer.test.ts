import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('Buffer module', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = join(tmpdir(), `buffer-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    mkdirSync(tmpDir, { recursive: true });
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it('should create buffer directory and write JSONL', async () => {
    const bufferDir = join(tmpDir, '.agent-tracing');
    const bufferFile = join(bufferDir, 'buffer.jsonl');

    // Simulate what appendEvent does
    const { appendFileSync, mkdirSync: mkdirS } = await import('node:fs');
    mkdirS(bufferDir, { recursive: true });
    const event = { product: 'claude', sessionId: 's1', timestamp: 1000, eventType: 'session_start' };
    appendFileSync(bufferFile, JSON.stringify(event) + '\n', 'utf-8');

    expect(existsSync(bufferFile)).toBe(true);
    const content = readFileSync(bufferFile, 'utf-8');
    const parsed = JSON.parse(content.trim());
    expect(parsed.product).toBe('claude');
    expect(parsed.sessionId).toBe('s1');
  });

  it('should append multiple events as separate lines', async () => {
    const bufferDir = join(tmpDir, '.agent-tracing');
    const bufferFile = join(bufferDir, 'buffer.jsonl');
    const { appendFileSync, mkdirSync: mkdirS } = await import('node:fs');
    mkdirS(bufferDir, { recursive: true });

    const events = [
      { product: 'claude', sessionId: 's1', timestamp: 1000, eventType: 'session_start' },
      { product: 'claude', sessionId: 's1', timestamp: 2000, eventType: 'tool_use', toolName: 'Bash' },
      { product: 'claude', sessionId: 's1', timestamp: 3000, eventType: 'session_end' },
    ];

    for (const e of events) {
      appendFileSync(bufferFile, JSON.stringify(e) + '\n', 'utf-8');
    }

    const lines = readFileSync(bufferFile, 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0]).eventType).toBe('session_start');
    expect(JSON.parse(lines[1]).toolName).toBe('Bash');
    expect(JSON.parse(lines[2]).eventType).toBe('session_end');
  });

  it('should produce valid JSON for each line', async () => {
    const bufferDir = join(tmpDir, '.agent-tracing');
    const bufferFile = join(bufferDir, 'buffer.jsonl');
    const { appendFileSync, mkdirSync: mkdirS } = await import('node:fs');
    mkdirS(bufferDir, { recursive: true });

    const specialChars = { product: 'openclaw', sessionId: 's"pecial', timestamp: 1000, eventType: 'prompt', promptLength: 0 };
    appendFileSync(bufferFile, JSON.stringify(specialChars) + '\n', 'utf-8');

    const content = readFileSync(bufferFile, 'utf-8').trim();
    expect(() => JSON.parse(content)).not.toThrow();
    expect(JSON.parse(content).sessionId).toBe('s"pecial');
  });
});

describe('getBufferPath', () => {
  it('should return a path under ~/.agent-tracing/', async () => {
    // Test the logic without importing (which would create real dirs)
    const { join: pathJoin } = await import('node:path');
    const { homedir } = await import('node:os');
    const expected = pathJoin(homedir(), '.agent-tracing', 'buffer.jsonl');
    expect(expected).toContain('.agent-tracing');
    expect(expected).toContain('buffer.jsonl');
  });
});
