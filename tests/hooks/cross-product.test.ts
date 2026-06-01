import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { join } from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { HOOKS_DIR, prepareHook, runHookSpawn, runHookExec, readBuffer } from '../helpers/hook-test-utils.js';

describe('Cross-product hook consistency', () => {
  let tmpDirs: Record<string, string>;

  beforeEach(() => {
    tmpDirs = {};
    for (const p of ['claude', 'codex', 'qwen', 'cursor', 'openclaw', 'harmes']) {
      tmpDirs[p] = join(tmpdir(), `${p}-xp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      mkdirSync(tmpDirs[p], { recursive: true });
    }
  });
  afterEach(() => {
    for (const dir of Object.values(tmpDirs)) rmSync(dir, { recursive: true, force: true });
  });

  it('all hooks produce same fields for PostToolUse', { timeout: 60_000 }, () => {
    const payload = {
      hook_event_name: 'PostToolUse',
      session_id: 'xp-1',
      tool_name: 'Bash',
      tool_type: 'builtin',
    };

    const ocHook = prepareHook(join(HOOKS_DIR, 'openclaw-hook.mts'));
    const hooks: Record<string, string> = {
      claude: join(HOOKS_DIR, 'claude-hook.mts'),
      codex: join(HOOKS_DIR, 'codex-hook.mts'),
      qwen: join(HOOKS_DIR, 'qwen-hook.mts'),
      cursor: join(HOOKS_DIR, 'cursor-hook.mts'),
      openclaw: ocHook,
      harmes: join(HOOKS_DIR, 'harmes-hook.mts'),
    };

    for (const [product, hf] of Object.entries(hooks)) {
      if (['claude', 'codex', 'qwen'].includes(product)) {
        runHookExec(hf, tmpDirs[product], payload);
      } else {
        runHookSpawn(hf, tmpDirs[product], payload);
      }
    }

    const results: Record<string, Record<string, unknown>> = {};
    for (const product of Object.keys(hooks)) {
      const events = readBuffer(tmpDirs[product]);
      if (events.length > 0) results[product] = events[0];
    }

    const products = Object.keys(results);
    if (products.length < 2) return;

    // All should have these common fields
    for (const product of products) {
      expect(results[product].product).toBe(product);
      expect(results[product].eventType).toBe('tool_use');
      expect(results[product].toolName).toBe('Bash');
      expect(results[product].success).toBe(true);
      expect(results[product].timestamp).toBeTypeOf('number');
    }

    try { rmSync(ocHook); } catch {}
  });

  it('token extraction differences: cursor vs openclaw vs harmes', { timeout: 30_000 }, () => {
    const usage = { input_tokens: 100000, output_tokens: 50000, cache_read_tokens: 80000, cache_write_tokens: 30000 };
    const ocHook = prepareHook(join(HOOKS_DIR, 'openclaw-hook.mts'));

    runHookSpawn(join(HOOKS_DIR, 'cursor-hook.mts'), tmpDirs['cursor'], { hook_event_name: 'Stop', session_id: 'c1', usage });
    runHookSpawn(ocHook, tmpDirs['openclaw'], { hook_event_name: 'Stop', session_id: 'o1', usage });
    runHookSpawn(join(HOOKS_DIR, 'harmes-hook.mts'), tmpDirs['harmes'], { hook_event_name: 'Stop', session_id: 'h1', usage });

    const cursorEv = readBuffer(tmpDirs['cursor']);
    const openclawEv = readBuffer(tmpDirs['openclaw']);
    const harmesEv = readBuffer(tmpDirs['harmes']);

    // All extract input/output tokens
    for (const events of [cursorEv, openclawEv, harmesEv]) {
      expect(events.length).toBeGreaterThanOrEqual(1);
      expect(events[0].inputTokens).toBe(100000);
      expect(events[0].outputTokens).toBe(50000);
    }

    // Cursor does NOT extract cache tokens
    expect(cursorEv[0].cacheReadTokens).toBeUndefined();
    expect(cursorEv[0].cacheWriteTokens).toBeUndefined();

    // OpenClaw and Harmes DO extract cache tokens
    expect(openclawEv[0].cacheReadTokens).toBe(80000);
    expect(openclawEv[0].cacheWriteTokens).toBe(30000);
    expect(harmesEv[0].cacheReadTokens).toBe(80000);
    expect(harmesEv[0].cacheWriteTokens).toBe(30000);

    try { rmSync(ocHook); } catch {}
  });
});
