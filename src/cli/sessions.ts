import chalk from 'chalk';
import { getDb } from '../storage/db.js';
import { getRecentSessions } from '../storage/queries.js';
import { formatNumber, formatCost, formatDuration, formatTimestamp, createTable, productColor } from './formatters.js';
import type { Product } from '../collectors/types.js';

export function runSessions(limit: number, product?: Product): void {
  getDb();
  const sessions = getRecentSessions(limit, product);

  if (sessions.length === 0) {
    console.log(chalk.yellow('\nNo sessions found.'));
    console.log(chalk.dim('Run `agent-tracing sync` to import data.\n'));
    return;
  }

  console.log(chalk.bold(`\nRecent Sessions (${sessions.length})`));
  console.log(chalk.dim('═'.repeat(60)));

  const table = createTable(['Product', 'Model', 'Time', 'Turns', 'Prompt Chars', 'Tokens (in/out)', 'Cost', 'Duration']);

  for (const s of sessions) {
    const tokens = `${formatNumber(s.total_input_tokens)}/${formatNumber(s.total_output_tokens)}`;
    table.push([
      productColor(s.product),
      chalk.dim(s.model?.replace(/^claude-/, '') ?? '—'),
      formatTimestamp(s.started_at),
      String(s.turns),
      formatNumber(s.total_prompt_chars),
      tokens,
      formatCost(s.estimated_cost_usd),
      s.duration_seconds ? formatDuration(s.duration_seconds) : '—',
    ]);
  }

  console.log(table.toString());
  console.log('');
}
