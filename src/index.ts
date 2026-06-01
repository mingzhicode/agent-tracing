#!/usr/bin/env node
import { Command } from 'commander';
import { runReport, type Period } from './cli/report.js';
import { runSessions } from './cli/sessions.js';
import { runTools } from './cli/tools.js';
import { runSync } from './ingestion/ingestor.js';
import { startDashboard } from './dashboard/server.js';
import { install } from './setup/install.js';
import { uninstall } from './setup/uninstall.js';
import { runShutdown } from './cli/shutdown.js';
import { closeDb } from './storage/db.js';
import type { Product } from './collectors/types.js';

const program = new Command();

program
  .name('agent-tracing')
  .description('Unified usage statistics for AI coding tools')
  .version('0.1.0');

program
  .command('report')
  .description('Show usage report')
  .option('-p, --period <period>', 'Time period: today, week, month, all', 'today')
  .option('--product <product>', 'Filter by product: claude, codex, qwen')
  .action((opts) => {
    runReport(opts.period as Period, opts.product as Product | undefined);
    closeDb();
  });

program
  .command('sessions')
  .description('List recent sessions')
  .option('-l, --limit <n>', 'Number of sessions to show', '20')
  .option('--product <product>', 'Filter by product')
  .action((opts) => {
    runSessions(parseInt(opts.limit, 10), opts.product as Product | undefined);
    closeDb();
  });

program
  .command('tools')
  .description('Show tool usage statistics')
  .option('-p, --period <period>', 'Time period: today, week, month, all', 'week')
  .option('-t, --top <n>', 'Top N tools to show', '10')
  .action((opts) => {
    runTools(opts.period as Period, parseInt(opts.top, 10));
    closeDb();
  });

program
  .command('sync')
  .description('Sync data from AI tools')
  .action(() => {
    console.log('Syncing data from AI tools...\n');
    const result = runSync();
    console.log(`Buffer events processed: ${result.bufferEvents}`);
    console.log(`Claude sessions: ${result.claudeSessions}, tools: ${result.claudeTools}`);
    console.log(`Codex sessions: ${result.codexSessions}, tools: ${result.codexTools}`);
    console.log(`Qwen sessions: ${result.qwenSessions}, tools: ${result.qwenTools}`);
    console.log('\nSync complete.');
    closeDb();
  });

program
  .command('dashboard')
  .description('Start web dashboard')
  .option('-p, --port <port>', 'Port number', '3847')
  .action((opts) => {
    startDashboard(parseInt(opts.port, 10));
  });

program
  .command('install')
  .description('Install hooks into AI tools')
  .action(() => {
    install();
    closeDb();
  });

program
  .command('uninstall')
  .description('Remove hooks from AI tools')
  .action(() => {
    uninstall();
  });

program
  .command('shutdown')
  .description('Gracefully stop the running dashboard')
  .action(() => {
    runShutdown();
  });

program.parse();
