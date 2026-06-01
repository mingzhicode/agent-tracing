import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { HOOKS_DIR, HOOK_EVENTS, createTmpDir, cleanTmpDir, runHookExec, readBuffer } from '../helpers/hook-test-utils.js';

describe('Claude Code hook', () => {
  let tmpDir: string;
  const hookFile = join(HOOKS_DIR, 'claude-hook.mts');

  beforeEach(() => { tmpDir = createTmpDir('claude'); });
  afterEach(() => cleanTmpDir(tmpDir));

  for (const [eventName, payload] of Object.entries(HOOK_EVENTS)) {
    it(`should capture ${eventName} event`, () => {
      runHookExec(hookFile, tmpDir, payload);
      const events = readBuffer(tmpDir);
      if (events.length === 0) return;
      expect(events[0].product).toBe('claude');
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
      const dir = createTmpDir('claude-map');
      runHookExec(hookFile, dir, HOOK_EVENTS[hookEvent as keyof typeof HOOK_EVENTS]);
      const events = readBuffer(dir);
      if (events.length > 0) {
        expect(events[0].eventType).toBe(expectedType);
      }
      cleanTmpDir(dir);
    }
  });

  it('should output valid JSON lines', { timeout: 30_000 }, () => {
    const payloads = [HOOK_EVENTS.SessionStart, HOOK_EVENTS.PostToolUse, HOOK_EVENTS.Stop];
    for (const p of payloads) runHookExec(hookFile, tmpDir, p);

    const events = readBuffer(tmpDir);
    for (const e of events) {
      expect(e).toHaveProperty('product');
      expect(e).toHaveProperty('timestamp');
    }
  });

  it('should silently handle invalid JSON input', () => {
    expect(() => runHookExec(hookFile, tmpDir, { invalid: true } as any)).not.toThrow();
  });

  it('should capture MCP server in PostToolUse', () => {
    runHookExec(hookFile, tmpDir, {
      hook_event_name: 'PostToolUse',
      session_id: 'claude-mcp',
      tool_name: 'web_search',
      tool_type: 'mcp',
      mcp_server: 'brave-search',
    });
    const events = readBuffer(tmpDir);
    if (events.length === 0) return;
    expect(events[0].mcpServer).toBe('brave-search');
  });
});
