import type { FastifyInstance } from 'fastify';
import dayjs from 'dayjs';
import { getDb } from '../../storage/db.js';
import { getStatsByPeriod, getToolFrequency } from '../../storage/queries.js';

export function registerStatsRoutes(app: FastifyInstance): void {
  app.get('/api/stats/overview', async (request) => {
    getDb();
    const { period = '7d' } = request.query as { period?: string };
    const { start, end } = parsePeriod(period);

    const stats = getStatsByPeriod(start, end);
    const tools = getToolFrequency(start, end, 10);

    const totals = stats.reduce((acc, s) => ({
      sessions: acc.sessions + s.session_count,
      turns: acc.turns + s.turns,
      promptChars: acc.promptChars + s.total_prompt_chars,
      inputTokens: acc.inputTokens + s.total_input_tokens,
      outputTokens: acc.outputTokens + s.total_output_tokens,
      cacheReadTokens: acc.cacheReadTokens + s.total_cache_read_tokens,
      cacheWriteTokens: acc.cacheWriteTokens + s.total_cache_write_tokens,
      cost: acc.cost + s.estimated_cost_usd,
      duration: acc.duration + s.total_duration_seconds,
    }), { sessions: 0, turns: 0, promptChars: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0, duration: 0 });

    return {
      period,
      totals,
      byProduct: stats,
      topTools: tools,
    };
  });

  app.get('/api/stats/models', async (request) => {
    getDb();
    const { period = '30d' } = request.query as { period?: string };
    const { start, end } = parsePeriod(period);

    const db = getDb();
    const rows = db.prepare(`
      SELECT model, COUNT(*) as count, SUM(total_input_tokens + total_output_tokens) as total_tokens
      FROM sessions
      WHERE started_at >= ? AND started_at < ? AND model IS NOT NULL
      GROUP BY model
      ORDER BY total_tokens DESC
    `).all(start, end) as Array<{ model: string; count: number; total_tokens: number }>;

    return rows;
  });

  app.get('/api/stats/today', async () => {
    const db = getDb();
    const now = dayjs();
    const start = now.startOf('day').valueOf();
    const end = now.endOf('day').valueOf();

    const summary = db.prepare(`
      SELECT
        COUNT(*) as session_count,
        SUM(turns) as turns,
        SUM(total_prompt_chars) as total_prompt_chars,
        SUM(total_input_tokens) as total_input_tokens,
        SUM(total_output_tokens) as total_output_tokens,
        SUM(total_cache_read_tokens) as total_cache_read_tokens,
        SUM(total_cache_write_tokens) as total_cache_write_tokens,
        SUM(estimated_cost_usd) as estimated_cost_usd,
        SUM(duration_seconds) as total_duration_seconds
      FROM sessions
      WHERE started_at >= ? AND started_at < ?
    `).get(start, end) as Record<string, number>;

    const sessions = db.prepare(`
      SELECT id, product, model, started_at, ended_at, duration_seconds,
             turns, total_prompt_chars, total_input_tokens, total_output_tokens,
             total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd
      FROM sessions
      WHERE started_at >= ? AND started_at < ?
      ORDER BY started_at DESC
    `).all(start, end) as Array<Record<string, unknown>>;

    return { summary, sessions };
  });
}

function parsePeriod(period: string): { start: number; end: number } {
  const now = dayjs();
  const end = now.endOf('day').valueOf();

  const match = period.match(/^(\d+)(d|w|m)$/);
  if (!match) return { start: now.startOf('day').valueOf(), end };

  const [, numStr, unit] = match;
  const num = parseInt(numStr, 10);

  switch (unit) {
    case 'd': return { start: now.subtract(num, 'day').startOf('day').valueOf(), end };
    case 'w': return { start: now.subtract(num, 'week').startOf('day').valueOf(), end };
    case 'm': return { start: now.subtract(num, 'month').startOf('day').valueOf(), end };
    default: return { start: now.subtract(7, 'day').startOf('day').valueOf(), end };
  }
}
