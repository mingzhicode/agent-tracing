import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';
import { getDb } from '../storage/db.js';
import { runSync } from '../ingestion/ingestor.js';

const HOME = homedir();
const DATA_DIR = join(HOME, '.agent-tracing');
const HOOKS_DIR = join(DATA_DIR, 'hooks');

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_HOOKS_DIR = join(__dirname, '..', 'hooks');

const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'Stop'];

interface HookConfig {
  type: string;
  command: string;
  async: boolean;
  timeout: number;
}

export function install(): void {
  console.log(chalk.bold('\nInstalling Agent Tracing hooks...\n'));

  // 1. Create data directory
  mkdirSync(HOOKS_DIR, { recursive: true });
  console.log(chalk.green('  ✓') + ` Created ${DATA_DIR}`);

  // 2. Copy hook scripts
  copyHookScripts();

  // 3. Initialize database
  getDb();
  console.log(chalk.green('  ✓') + ' Initialized SQLite database');

  // 4. Install hooks into each product
  const claudeResult = installClaudeHooks();
  const codexResult = installCodexHooks();
  const qwenResult = installQwenHooks();
  const cursorResult = installCursorHooks();
  const openclawResult = installOpenclawHooks();
  const harmesResult = installHarmesHooks();

  // 5. Run initial sync
  console.log(chalk.dim('\n  Running initial data sync...'));
  const result = runSync();
  const total = result.claudeSessions + result.codexSessions + result.qwenSessions;
  console.log(chalk.green('  ✓') + ` Imported ${total} historical sessions`);

  // Summary
  console.log(chalk.bold('\n  Installation Summary:'));
  console.log(`    Claude Code: ${claudeResult ? chalk.green('installed') : chalk.yellow('skipped (not found)')}`);
  console.log(`    Codex CLI:   ${codexResult ? chalk.green('installed') : chalk.yellow('skipped (not found)')}`);
  console.log(`    Qwen Code:   ${qwenResult ? chalk.green('installed') : chalk.yellow('skipped (not found)')}`);
  console.log(`    Cursor:      ${cursorResult ? chalk.green('installed') : chalk.yellow('skipped (not found)')}`);
  console.log(`    OpenClaw:    ${openclawResult ? chalk.green('installed') : chalk.yellow('skipped (not found)')}`);
  console.log(`    Harmes:      ${harmesResult ? chalk.green('installed') : chalk.yellow('skipped (not found)')}`);
  console.log(chalk.dim('\n  Run `agent-tracing report` to view your usage stats.\n'));
}

function copyHookScripts(): void {
  const hooks = ['claude-hook.mts', 'codex-hook.mts', 'qwen-hook.mts', 'cursor-hook.mts', 'openclaw-hook.mts', 'harmes-hook.mts'];
  for (const hook of hooks) {
    const src = join(SRC_HOOKS_DIR, hook);
    const dest = join(HOOKS_DIR, hook);
    if (existsSync(src)) {
      copyFileSync(src, dest);
    }
  }
  console.log(chalk.green('  ✓') + ' Copied hook scripts');
}

function installClaudeHooks(): boolean {
  const settingsPath = join(HOME, '.claude', 'settings.json');
  if (!existsSync(join(HOME, '.claude'))) return false;

  const hookCommand = `node --experimental-strip-types ${join(HOOKS_DIR, 'claude-hook.mts')}`;
  const hookEntry: HookConfig = { type: 'command', command: hookCommand, async: true, timeout: 5 };

  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    } catch {
      settings = {};
    }
  }

  // Backup
  if (existsSync(settingsPath)) {
    writeFileSync(settingsPath + '.bak', readFileSync(settingsPath, 'utf-8'));
  }

  const hooks = (settings.hooks ?? {}) as Record<string, unknown[]>;
  for (const event of HOOK_EVENTS) {
    if (!hooks[event]) hooks[event] = [];
    const existing = hooks[event] as HookConfig[];
    if (!existing.some(h => h.command?.includes('agent-tracing'))) {
      existing.push(hookEntry);
    }
  }

  settings.hooks = hooks;
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  console.log(chalk.green('  ✓') + ' Installed Claude Code hooks');
  return true;
}

function installCodexHooks(): boolean {
  const codexDir = join(HOME, '.codex');
  if (!existsSync(codexDir)) return false;

  const hooksJsonPath = join(codexDir, 'hooks.json');
  const hookCommand = `node --experimental-strip-types ${join(HOOKS_DIR, 'codex-hook.mts')}`;
  const hookEntry: HookConfig = { type: 'command', command: hookCommand, async: true, timeout: 5 };

  let hooksConfig: Record<string, unknown[]> = {};
  if (existsSync(hooksJsonPath)) {
    try {
      hooksConfig = JSON.parse(readFileSync(hooksJsonPath, 'utf-8'));
    } catch {
      hooksConfig = {};
    }
    // Backup
    writeFileSync(hooksJsonPath + '.bak', readFileSync(hooksJsonPath, 'utf-8'));
  }

  for (const event of HOOK_EVENTS) {
    if (!hooksConfig[event]) hooksConfig[event] = [];
    const existing = hooksConfig[event] as HookConfig[];
    if (!existing.some(h => h.command?.includes('agent-tracing'))) {
      existing.push(hookEntry);
    }
  }

  writeFileSync(hooksJsonPath, JSON.stringify(hooksConfig, null, 2) + '\n', 'utf-8');
  console.log(chalk.green('  ✓') + ' Installed Codex CLI hooks');
  return true;
}

function installQwenHooks(): boolean {
  const qwenDir = join(HOME, '.qwen');
  if (!existsSync(qwenDir)) return false;

  const settingsPath = join(qwenDir, 'settings.json');
  const hookCommand = `node --experimental-strip-types ${join(HOOKS_DIR, 'qwen-hook.mts')}`;
  const hookEntry: HookConfig = { type: 'command', command: hookCommand, async: true, timeout: 5 };

  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    } catch {
      settings = {};
    }
    writeFileSync(settingsPath + '.bak', readFileSync(settingsPath, 'utf-8'));
  }

  const hooks = (settings.hooks ?? {}) as Record<string, unknown[]>;
  for (const event of HOOK_EVENTS) {
    if (!hooks[event]) hooks[event] = [];
    const existing = hooks[event] as HookConfig[];
    if (!existing.some(h => h.command?.includes('agent-tracing'))) {
      existing.push(hookEntry);
    }
  }

  settings.hooks = hooks;
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  console.log(chalk.green('  ✓') + ' Installed Qwen Code hooks');
  return true;
}

function installCursorHooks(): boolean {
  const cursorDir = join(HOME, '.cursor');
  if (!existsSync(cursorDir)) return false;

  const settingsPath = join(cursorDir, 'settings.json');
  const hookCommand = `node --experimental-strip-types ${join(HOOKS_DIR, 'cursor-hook.mts')}`;
  const hookEntry: HookConfig = { type: 'command', command: hookCommand, async: true, timeout: 5 };

  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    } catch {
      settings = {};
    }
    writeFileSync(settingsPath + '.bak', readFileSync(settingsPath, 'utf-8'));
  }

  const hooks = (settings.hooks ?? {}) as Record<string, unknown[]>;
  for (const event of HOOK_EVENTS) {
    if (!hooks[event]) hooks[event] = [];
    const existing = hooks[event] as HookConfig[];
    if (!existing.some(h => h.command?.includes('agent-tracing'))) {
      existing.push(hookEntry);
    }
  }

  settings.hooks = hooks;
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  console.log(chalk.green('  ✓') + ' Installed Cursor hooks');
  return true;
}

function installOpenclawHooks(): boolean {
  const openclawDir = join(HOME, '.openclaw');
  if (!existsSync(openclawDir)) return false;

  const settingsPath = join(openclawDir, 'settings.json');
  const hookCommand = `node --experimental-strip-types ${join(HOOKS_DIR, 'openclaw-hook.mts')}`;
  const hookEntry: HookConfig = { type: 'command', command: hookCommand, async: true, timeout: 5 };

  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    } catch {
      settings = {};
    }
    writeFileSync(settingsPath + '.bak', readFileSync(settingsPath, 'utf-8'));
  }

  const hooks = (settings.hooks ?? {}) as Record<string, unknown[]>;
  for (const event of HOOK_EVENTS) {
    if (!hooks[event]) hooks[event] = [];
    const existing = hooks[event] as HookConfig[];
    if (!existing.some(h => h.command?.includes('agent-tracing'))) {
      existing.push(hookEntry);
    }
  }

  settings.hooks = hooks;
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  console.log(chalk.green('  ✓') + ' Installed OpenClaw hooks');
  return true;
}

function installHarmesHooks(): boolean {
  const harmesDir = join(HOME, '.harmes');
  if (!existsSync(harmesDir)) return false;

  const settingsPath = join(harmesDir, 'settings.json');
  const hookCommand = `node --experimental-strip-types ${join(HOOKS_DIR, 'harmes-hook.mts')}`;
  const hookEntry: HookConfig = { type: 'command', command: hookCommand, async: true, timeout: 5 };

  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    } catch {
      settings = {};
    }
    writeFileSync(settingsPath + '.bak', readFileSync(settingsPath, 'utf-8'));
  }

  const hooks = (settings.hooks ?? {}) as Record<string, unknown[]>;
  for (const event of HOOK_EVENTS) {
    if (!hooks[event]) hooks[event] = [];
    const existing = hooks[event] as HookConfig[];
    if (!existing.some(h => h.command?.includes('agent-tracing'))) {
      existing.push(hookEntry);
    }
  }

  settings.hooks = hooks;
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  console.log(chalk.green('  ✓') + ' Installed Harmes hooks');
  return true;
}
