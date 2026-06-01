import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import chalk from 'chalk';

const HOME = homedir();

export function uninstall(): void {
  console.log(chalk.bold('\nRemoving Agent Tracing hooks...\n'));

  removeClaudeHooks();
  removeCodexHooks();
  removeQwenHooks();
  removeCursorHooks();
  removeOpenclawHooks();
  removeHarmesHooks();

  console.log(chalk.dim('\n  Note: Data at ~/.agent-tracing/ is preserved.'));
  console.log(chalk.dim('  To fully remove, run: rm -rf ~/.agent-tracing\n'));
}

function removeClaudeHooks(): void {
  const settingsPath = join(HOME, '.claude', 'settings.json');
  if (!existsSync(settingsPath)) {
    console.log(chalk.dim('  - Claude Code: not installed'));
    return;
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (settings.hooks) {
      for (const event of Object.keys(settings.hooks)) {
        settings.hooks[event] = (settings.hooks[event] as Array<{ command?: string }>)
          .filter(h => !h.command?.includes('agent-tracing'));
        if (settings.hooks[event].length === 0) delete settings.hooks[event];
      }
      if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
    console.log(chalk.green('  ✓') + ' Removed Claude Code hooks');
  } catch (err) {
    console.log(chalk.red('  ✗') + ` Failed to remove Claude hooks: ${err}`);
  }
}

function removeCodexHooks(): void {
  const hooksPath = join(HOME, '.codex', 'hooks.json');
  if (!existsSync(hooksPath)) {
    console.log(chalk.dim('  - Codex CLI: not installed'));
    return;
  }

  try {
    const config = JSON.parse(readFileSync(hooksPath, 'utf-8'));
    for (const event of Object.keys(config)) {
      config[event] = (config[event] as Array<{ command?: string }>)
        .filter(h => !h.command?.includes('agent-tracing'));
      if (config[event].length === 0) delete config[event];
    }
    writeFileSync(hooksPath, JSON.stringify(config, null, 2) + '\n', 'utf-8');
    console.log(chalk.green('  ✓') + ' Removed Codex CLI hooks');
  } catch (err) {
    console.log(chalk.red('  ✗') + ` Failed to remove Codex hooks: ${err}`);
  }
}

function removeQwenHooks(): void {
  const settingsPath = join(HOME, '.qwen', 'settings.json');
  if (!existsSync(settingsPath)) {
    console.log(chalk.dim('  - Qwen Code: not installed'));
    return;
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (settings.hooks) {
      for (const event of Object.keys(settings.hooks)) {
        settings.hooks[event] = (settings.hooks[event] as Array<{ command?: string }>)
          .filter(h => !h.command?.includes('agent-tracing'));
        if (settings.hooks[event].length === 0) delete settings.hooks[event];
      }
      if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
    console.log(chalk.green('  ✓') + ' Removed Qwen Code hooks');
  } catch (err) {
    console.log(chalk.red('  ✗') + ` Failed to remove Qwen hooks: ${err}`);
  }
}

function removeCursorHooks(): void {
  const settingsPath = join(HOME, '.cursor', 'settings.json');
  if (!existsSync(settingsPath)) {
    console.log(chalk.dim('  - Cursor: not installed'));
    return;
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (settings.hooks) {
      for (const event of Object.keys(settings.hooks)) {
        settings.hooks[event] = (settings.hooks[event] as Array<{ command?: string }>)
          .filter(h => !h.command?.includes('agent-tracing'));
        if (settings.hooks[event].length === 0) delete settings.hooks[event];
      }
      if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
    console.log(chalk.green('  ✓') + ' Removed Cursor hooks');
  } catch (err) {
    console.log(chalk.red('  ✗') + ` Failed to remove Cursor hooks: ${err}`);
  }
}

function removeOpenclawHooks(): void {
  const settingsPath = join(HOME, '.openclaw', 'settings.json');
  if (!existsSync(settingsPath)) {
    console.log(chalk.dim('  - OpenClaw: not installed'));
    return;
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (settings.hooks) {
      for (const event of Object.keys(settings.hooks)) {
        settings.hooks[event] = (settings.hooks[event] as Array<{ command?: string }>)
          .filter(h => !h.command?.includes('agent-tracing'));
        if (settings.hooks[event].length === 0) delete settings.hooks[event];
      }
      if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
    console.log(chalk.green('  ✓') + ' Removed OpenClaw hooks');
  } catch (err) {
    console.log(chalk.red('  ✗') + ` Failed to remove OpenClaw hooks: ${err}`);
  }
}

function removeHarmesHooks(): void {
  const settingsPath = join(HOME, '.harmes', 'settings.json');
  if (!existsSync(settingsPath)) {
    console.log(chalk.dim('  - Harmes: not installed'));
    return;
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (settings.hooks) {
      for (const event of Object.keys(settings.hooks)) {
        settings.hooks[event] = (settings.hooks[event] as Array<{ command?: string }>)
          .filter(h => !h.command?.includes('agent-tracing'));
        if (settings.hooks[event].length === 0) delete settings.hooks[event];
      }
      if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
    console.log(chalk.green('  ✓') + ' Removed Harmes hooks');
  } catch (err) {
    console.log(chalk.red('  ✗') + ` Failed to remove Harmes hooks: ${err}`);
  }
}
