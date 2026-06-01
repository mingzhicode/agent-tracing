import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { HOOKS_DIR, createTmpDir, cleanTmpDir, prepareHook, runHookSpawn, readBuffer } from '../helpers/hook-test-utils.js';
import { rmSync } from 'node:fs';

describe('OpenClaw hook', () => {
  let tmpDir: string;
  let hookFile: string;

  beforeEach(() => {
    tmpDir = createTmpDir('oc');
    hookFile = prepareHook(join(HOOKS_DIR, 'openclaw-hook.mts'));
  });
  afterEach(() => {
    cleanTmpDir(tmpDir);
    try { rmSync(hookFile); } catch {}
  });

  it('should tag events with product "openclaw"', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'SessionStart',
      session_id: 'oc-sess-1',
      model: 'openclaw-1',
      cwd: '/workspace',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].product).toBe('openclaw');
    expect(events[0].model).toBe('openclaw-1');
  });

  it('should capture MCP server in tool_use events', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'PostToolUse',
      session_id: 'oc-sess-1',
      tool_name: 'search_docs',
      tool_type: 'mcp',
      mcp_server: 'docs-server',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].toolName).toBe('search_docs');
    expect(events[0].toolType).toBe('mcp');
    expect(events[0].mcpServer).toBe('docs-server');
  });

  it('should extract full token breakdown including cache from Stop', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'oc-sess-1',
      usage: { input_tokens: 200000, output_tokens: 80000, cache_read_tokens: 150000, cache_write_tokens: 60000 },
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].inputTokens).toBe(200000);
    expect(events[0].outputTokens).toBe(80000);
    expect(events[0].cacheReadTokens).toBe(150000);
    expect(events[0].cacheWriteTokens).toBe(60000);
  });

  it('should default cache tokens to 0 when not in usage', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'oc-sess-1',
      usage: { input_tokens: 100000, output_tokens: 50000 },
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].cacheReadTokens).toBe(0);
    expect(events[0].cacheWriteTokens).toBe(0);
  });

  it('should handle Stop without usage field', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'Stop',
      session_id: 'oc-sess-1',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0].eventType).toBe('session_end');
    expect(events[0].inputTokens).toBeUndefined();
  });

  it('should ignore unknown event types', () => {
    runHookSpawn(hookFile, tmpDir, {
      hook_event_name: 'CustomUnknownEvent',
      session_id: 'oc-sess-1',
    });
    const events = readBuffer(tmpDir);
    expect(events.length).toBe(0);
  });

  it('should capture multiple tool calls', { timeout: 60_000 }, () => {
    const tools = [
      { hook_event_name: 'PostToolUse', session_id: 'oc-m', tool_name: 'Bash', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUse', session_id: 'oc-m', tool_name: 'Read', tool_type: 'builtin' },
      { hook_event_name: 'PostToolUse', session_id: 'oc-m', tool_name: 'search', tool_type: 'mcp', mcp_server: 'web' },
      { hook_event_name: 'PostToolUseFailure', session_id: 'oc-m', tool_name: 'Edit', tool_type: 'builtin' },
    ];
    for (const t of tools) runHookSpawn(hookFile, tmpDir, t);

    const events = readBuffer(tmpDir);
    expect(events.length).toBe(4);
    expect(events[0].success).toBe(true);
    expect(events[3].success).toBe(false);
    expect(events[2].mcpServer).toBe('web');
  });
});
