import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { HOOKS_DIR, createTmpDir, cleanTmpDir, runHookSpawn, readBuffer } from '../helpers/hook-test-utils.js';

describe('Cursor hook', () => {
  let tmpDir: string;
  const hookFile = join(HOOKS_DIR, 'cursor-hook.mts');

  beforeEach(() => { tmpDir = createTmpDir('cursor'); });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should tag events with product "cursor"', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'SessionStart',
      session_id: 'cursor-sess-1',
      cwd: '/project',
      model: 'cursor-large',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].product).toBe('cursor');
    expect(events[0].eventType).toBe('session_start');
    expect(events[0].model).toBe('cursor-large');
    expect(events[0].cwd).toBe('/project');
  });

  it('should capture tool_use with tool name and type', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'PostToolUse',
      session_id: 'cursor-sess-1',
      tool_name: 'FileEdit',
      tool_type: 'builtin',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].eventType).toBe('tool_use');
    expect(events[0].toolName).toBe('FileEdit');
    expect(events[0].success).toBe(true);
  });

  it('should capture tool_error on PostToolUseFailure', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'PostToolUseFailure',
      session_id: 'cursor-sess-1',
      tool_name: 'Terminal',
      tool_type: 'builtin',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].eventType).toBe('tool_error');
    expect(events[0].success).toBe(false);
  });

  it('should capture prompt length', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'cursor-sess-1',
      prompt: 'Refactor this function to use async/await',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].promptLength).toBe(41);
  });

  it('should extract token usage from Stop event', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'cursor-sess-1',
      usage: { input_tokens: 85000, output_tokens: 42000 },
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].inputTokens).toBe(85000);
    expect(events[0].outputTokens).toBe(42000);
  });

  it('should handle Stop without usage gracefully', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'cursor-sess-1',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].eventType).toBe('session_end');
    expect(events[0].inputTokens).toBeUndefined();
  });

  it('should handle full session lifecycle', { timeout: 60_000 }, () => {
    const sid = 'cursor-lifecycle';
    const inputs = [
      { hook_event_name: 'SessionStart', session_id: sid, model: 'cursor-small', cwd: '/app' },
      { hook_event_name: 'UserPromptSubmit', session_id: sid, prompt: 'Add tests' },
      { hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Read', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUse', session_id: sid, tool_name: 'Write', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUseFailure', session_id: sid, tool_name: 'Bash', tool_type: 'builtin' },
      { hook_event_name: 'Stop', session_id: sid, usage: { input_tokens: 120000, output_tokens: 60000 } },
    ];
    for (const ev of inputs) runHookSpawn(hookFile, tmpDir, ev);

    const events = readBuffer(tmpDir);
    expect(events.length).toBe(6);
    expect(events.map(e => e.eventType)).toEqual([
      'session_start', 'prompt', 'tool_use', 'tool_use', 'tool_error', 'session_end',
    ]);
    expect(events.every(e => e.product === 'cursor')).toBe(true);
    expect(events[5].inputTokens).toBe(120000);
  });
});
