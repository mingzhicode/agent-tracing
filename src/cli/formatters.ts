import chalk from 'chalk';
import Table from 'cli-table3';

export function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

export function formatCost(cost: number): string {
  return `$${cost.toFixed(2)}`;
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${mins}m`;
}

export function formatTimestamp(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function createTable(headers: string[]): Table.Table {
  return new Table({
    head: headers.map(h => chalk.cyan(h)),
    style: { head: [], border: [] },
    chars: {
      top: '─', 'top-mid': '┬', 'top-left': '┌', 'top-right': '┐',
      bottom: '─', 'bottom-mid': '┴', 'bottom-left': '└', 'bottom-right': '┘',
      left: '│', 'left-mid': '├', mid: '─', 'mid-mid': '┼',
      right: '│', 'right-mid': '┤', middle: '│',
    },
  });
}

export function productColor(product: string): string {
  switch (product) {
    case 'claude': return chalk.hex('#D97706')(product);
    case 'codex': return chalk.hex('#10B981')(product);
    case 'qwen': return chalk.hex('#6366F1')(product);
    case 'cursor': return chalk.hex('#06B6D4')(product);
    case 'openclaw': return chalk.hex('#F43F5E')(product);
    case 'harmes': return chalk.hex('#8B5CF6')(product);
    default: return product;
  }
}
