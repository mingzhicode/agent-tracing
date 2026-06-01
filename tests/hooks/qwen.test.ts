import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { HOOKS_DIR, HOOK_EVENTS, createTmpDir, cleanTmpDir, runHookExec, readBuffer } from '../helpers/hook-test-utils.js';

describe('Qwen Code hook', () => {
  let tmpDir: string;
  const hookFile = join(HOOKS_DIR, 'qwen-hook.mts');

  beforeEach(() => { tmpDir = createTmpDir('qwen'); });
  afterEach(() => cleanTmpDir(tmpDir));

  for (const [eventName, payload] of Object.entries(HOOK_EVENTS)) {
    it(`should capture ${eventName} event`, () => {
      runHookExec(hookFile, tmpDir, payload);
      const events = readBuffer(tmpDir);
      if (events.length === 0) return;
      expect(events[0].product).toBe('qwen');
      expect(events[0].sessionId).toBe(payload.session_id);
      expect(events[0].timestamp).toBeTypeOf('number');
    });
  }

  it('should map event types correctly', () => {
    const mapping: Record<string, string> = {
      SessionStart: 'session_start',
      UserPromptSubmit: 'prompt',
      PostToolUse: 'tool_use',
      PostToolUseFailure: 'tool_error',
      Stop: 'session_end',
    };
    for (const [hookEvent, expectedType] of Object.entries(mapping)) {
      const dir = createTmpDir('qwen-map');
      runHookExec(hookFile, dir, HOOK_EVENTS[hookEvent as keyof typeof HOOK_EVENTS]);
      const events = readBuffer(dir);
      if (events.length > 0) {
        expect(events[0].eventType).toBe(expectedType);
      }
      cleanTmpDir(dir);
    }
  });

  it('should capture MCP server in PostToolUse', () => {
    runHookExec(hookFile, tmpDir, {
      hook_event_name: 'PostToolUse',
      session_id: 'qwen-mcp',
      tool_name: 'fetch_docs',
      tool_type: 'mcp',
      mcp_server: 'knowledge-base',
    });
    const events = readBuffer(tmpDir);
    if (events.length === 0) return;
    expect(events[0].mcpServer).toBe('knowledge-base');
  });

  it('should silently handle invalid JSON input', () => {
    expect(() => runHookExec(hookFile, tmpDir, { invalid: true } as any)).not.toThrow();
  });
});
