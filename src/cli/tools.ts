import chalk from 'chalk';
import dayjs from 'dayjs';
import { getDb } from '../storage/db.js';
import { getToolFrequency } from '../storage/queries.js';
import { createTable } from './formatters.js';
import type { Period } from './report.js';

function getPeriodStart(period: Period): number {
  const now = dayjs();
  switch (period) {
    case 'today': return now.startOf('day').valueOf();
    case 'week': return now.startOf('week').valueOf();
    case 'month': return now.startOf('month').valueOf();
    case 'all': return 0;
  }
}

export function runTools(period: Period, top: number): void {
  getDb();
  const start = getPeriodStart(period);
  const end = dayjs().endOf('day').valueOf();

  const tools = getToolFrequency(start, end, top);

  if (tools.length === 0) {
    console.log(chalk.yellow('\nNo tool usage data found.'));
    console.log(chalk.dim('Run `agent-tracing sync` to import data.\n'));
    return;
  }

  console.log(chalk.bold(`\nTool Usage (Top ${top})`));
  console.log(chalk.dim('═'.repeat(40)));

  const maxCount = tools[0].count;
  const table = createTable(['Tool', 'Count', 'Success %', 'Bar']);

  for (const t of tools) {
    const barWidth = Math.round((t.count / maxCount) * 20);
    const bar = chalk.green('█'.repeat(barWidth)) + chalk.dim('░'.repeat(20 - barWidth));
    const successColor = t.success_rate >= 95 ? chalk.green : t.success_rate >= 80 ? chalk.yellow : chalk.red;

    table.push([
      t.tool_name,
      String(t.count),
      successColor(`${t.success_rate}%`),
      bar,
    ]);
  }

  console.log(table.toString());
  console.log('');
}
