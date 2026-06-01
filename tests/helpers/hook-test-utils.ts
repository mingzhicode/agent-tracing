import { mkdirSync, readFileSync, existsSync, copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync, spawnSync } from 'node:child_process';

export const HOOKS_DIR = join(__dirname, '..', '..', 'src', 'hooks');

export const HOOK_EVENTS = {
  SessionStart: {
    hook_event_name: 'SessionStart',
    session_id: 'test-session-001',
    cwd: '/tmp/test-project',
    model: 'test-model',
  },
  UserPromptSubmit: {
    hook_event_name: 'UserPromptSubmit',
    session_id: 'test-session-001',
    prompt: 'Fix the bug in auth.ts',
  },
  PostToolUse: {
    hook_event_name: 'PostToolUse',
    session_id: 'test-session-001',
    tool_name: 'Bash',
    tool_type: 'builtin',
  },
  PostToolUseFailure: {
    hook_event_name: 'PostToolUseFailure',
    session_id: 'test-session-001',
    tool_name: 'Edit',
    tool_type: 'builtin',
  },
  Stop: {
    hook_event_name: 'Stop',
    session_id: 'test-session-001',
  },
};

export function createTmpDir(prefix: string): string {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanTmpDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function prepareHook(hookFile: string): string {
  const tmpHook = join(tmpdir(), `hook-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mts`);
  copyFileSync(hookFile, tmpHook);
  return tmpHook;
}

export function runHookExec(hookFile: string, homeDir: string, payload: Record<string, unknown>): void {
  const input = JSON.stringify(payload);
  try {
    execSync(
      `echo '${input}' | HOME=${homeDir} node --experimental-strip-types ${hookFile}`,
      { timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] }
    );
  } catch {
    // Hook may exit via timeout or get killed — acceptable
  }
}

export function runHookSpawn(hookFile: string, homeDir: string, payload: Record<string, unknown>): void {
  const input = JSON.stringify(payload);
  spawnSync('node', ['--experimental-strip-types', hookFile], {
    input,
    env: { ...process.env, HOME: homeDir },
    timeout: 8000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

export function readBuffer(homeDir: string): Array<Record<string, unknown>> {
  const bufferFile = join(homeDir, '.agent-tracing', 'buffer.jsonl');
  if (!existsSync(bufferFile)) return [];
  return readFileSync(bufferFile, 'utf-8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
}
