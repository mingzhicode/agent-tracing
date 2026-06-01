import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { HOOKS_DIR, createTmpDir, cleanTmpDir, runHookSpawn, readBuffer } from '../helpers/hook-test-utils.js';

describe('Harmes hook', () => {
  let tmpDir: string;
  const hookFile = join(HOOKS_DIR, 'harmes-hook.mts');

  beforeEach(() => { tmpDir = createTmpDir('harmes'); });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should tag events with product "harmes"', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'SessionStart',
      session_id: 'harmes-sess-1',
      model: 'harmes-v1',
      cwd: '/code',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].product).toBe('harmes');
    expect(events[0].model).toBe('harmes-v1');
  });

  it('should capture MCP tool events with server info', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'PostToolUse',
      session_id: 'harmes-sess-1',
      tool_name: 'query_db',
      tool_type: 'mcp',
      mcp_server: 'postgres-mcp',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].toolName).toBe('query_db');
    expect(events[0].mcpServer).toBe('postgres-mcp');
  });

  it('should extract full token breakdown from Stop', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'harmes-sess-1',
      usage: { input_tokens: 300000, output_tokens: 150000, cache_read_tokens: 500000, cache_write_tokens: 100000 },
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].inputTokens).toBe(300000);
    expect(events[0].outputTokens).toBe(150000);
    expect(events[0].cacheReadTokens).toBe(500000);
    expect(events[0].cacheWriteTokens).toBe(100000);
  });

  it('should handle partial usage (only input/output)', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'harmes-sess-1',
      usage: { input_tokens: 75000, output_tokens: 30000 },
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].inputTokens).toBe(75000);
    expect(events[0].cacheReadTokens).toBe(0);
    expect(events[0].cacheWriteTokens).toBe(0);
  });

  it('should record prompt length', () => {
    const prompt = 'Implement a distributed cache with consistent hashing';
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'harmes-sess-1',
      prompt,
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].promptLength).toBe(prompt.length);
  });

  it('should handle empty or missing prompt', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'harmes-sess-1',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].promptLength).toBe(0);
  });

  it('should handle full session with token usage', { timeout: 90_000 }, () => {
    const sid = 'harmes-heavy';
    const inputs = [
      { hook_event_name: 'SessionStart', session_id: sid, model: 'harmes-v1', cwd: '/proj' },
      { hook_event_name: 'UserPromptSubmit', session_id: sid, prompt: 'Refactor auth' },
      { hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Read', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Edit', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUseFailure', session_id: sid, tool_name: 'Bash', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Bash', tool_type: 'builtin' },
      { hook_event_name: 'Stop', session_id: sid, usage: { input_tokens: 1200000, output_tokens: 450000, cache_read_tokens: 2000000, cache_write_tokens: 800000 } },
    ];
    for (const ev of inputs) runHookSpawn(hookFile, tmpDir, ev);

    const events = readBuffer(tmpDir);
    expect(events.length).toBe(7);
    expect(events.every(e => e.product === 'harmes')).toBe(true);

    const last = events[events.length - 1];
    expect(last.inputTokens).toBe(1200000);
    expect(last.cacheReadTokens).toBe(2000000);

    const toolEvents = events.filter(e => e.eventType === 'tool_use' || e.eventType === 'tool_error');
    expect(toolEvents.filter(e => e.success === true).length).toBe(3);
    expect(toolEvents.filter(e => e.success === false).length).toBe(1);
  });
});
