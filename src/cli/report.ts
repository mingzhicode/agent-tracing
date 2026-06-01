import chalk from 'chalk';
import dayjs from 'dayjs';
import { getDb } from '../storage/db.js';
import { getStatsByPeriod, getToolFrequency } from '../storage/queries.js';
import { formatNumber, formatCost, formatDuration, createTable, productColor } from './formatters.js';
import type { Product } from '../collectors/types.js';

export type Period = 'today' | 'week' | 'month' | 'all';

function getPeriodRange(period: Period): { start: number; end: number; label: string } {
  const now = dayjs();
  switch (period) {
    case 'today':
      return {
        start: now.startOf('day').valueOf(),
        end: now.endOf('day').valueOf(),
        label: `Today (${now.format('YYYY-MM-DD')})`,
      };
    case 'week':
      return {
        start: now.startOf('week').valueOf(),
        end: now.endOf('week').valueOf(),
        label: `This Week (${now.startOf('week').format('MM-DD')} ~ ${now.endOf('week').format('MM-DD')})`,
      };
    case 'month':
      return {
        start: now.startOf('month').valueOf(),
        end: now.endOf('month').valueOf(),
        label: `This Month (${now.format('YYYY-MM')})`,
      };
    case 'all':
      return {
        start: 0,
        end: now.endOf('day').valueOf(),
        label: 'All Time',
      };
  }
}

export function runReport(period: Period, product?: Product): void {
  getDb(); // ensure initialized
  const { start, end, label } = getPeriodRange(period);

  console.log(chalk.bold(`\nAgent Tracing Report - ${label}`));
  console.log(chalk.dim('═'.repeat(60)));

  const stats = getStatsByPeriod(start, end, product);

  if (stats.length === 0) {
    console.log(chalk.yellow('\nNo data found for this period.'));
    console.log(chalk.dim('Run `agent-tracing sync` to import data from your AI tools.\n'));
    return;
  }

  const table = createTable(['', ...stats.map(s => productColor(s.product)), chalk.bold('Total')]);

  const totals = {
    sessions: 0,
    turns: 0,
    promptChars: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0,
    duration: 0,
  };

  for (const s of stats) {
    totals.sessions += s.session_count;
    totals.turns += s.turns;
    totals.promptChars += s.total_prompt_chars;
    totals.inputTokens += s.total_input_tokens;
    totals.outputTokens += s.total_output_tokens;
    totals.cacheRead += s.total_cache_read_tokens;
    totals.cacheWrite += s.total_cache_write_tokens;
    totals.cost += s.estimated_cost_usd;
    totals.duration += s.total_duration_seconds;
  }

  table.push(
    ['Sessions', ...stats.map(s => formatNumber(s.session_count)), chalk.bold(formatNumber(totals.sessions))],
    ['Turns', ...stats.map(s => formatNumber(s.turns)), chalk.bold(formatNumber(totals.turns))],
    ['Prompt chars', ...stats.map(s => formatNumber(s.total_prompt_chars)), chalk.bold(formatNumber(totals.promptChars))],
    ['Input tokens', ...stats.map(s => formatNumber(s.total_input_tokens)), chalk.bold(formatNumber(totals.inputTokens))],
    ['Output tokens', ...stats.map(s => formatNumber(s.total_output_tokens)), chalk.bold(formatNumber(totals.outputTokens))],
    ['Cache read', ...stats.map(s => formatNumber(s.total_cache_read_tokens)), chalk.bold(formatNumber(totals.cacheRead))],
    ['Cache write', ...stats.map(s => formatNumber(s.total_cache_write_tokens)), chalk.bold(formatNumber(totals.cacheWrite))],
    ['Est. cost', ...stats.map(s => formatCost(s.estimated_cost_usd)), chalk.bold.green(formatCost(totals.cost))],
    ['Duration', ...stats.map(s => formatDuration(s.total_duration_seconds)), chalk.bold(formatDuration(totals.duration))],
  );

  console.log(table.toString());

  // Top tools
  const tools = getToolFrequency(start, end, 5);
  if (tools.length > 0) {
    console.log(chalk.dim('\nTop tools: ') + tools.map(t => `${t.tool_name}(${t.count})`).join(', '));
  }

  console.log('');
}
