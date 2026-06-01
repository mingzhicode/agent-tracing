import type { FastifyInstance } from 'fastify';
import dayjs from 'dayjs';
import { getDb } from '../../storage/db.js';
import { getDailyTokens, getCalendarHeatmapData } from '../../storage/queries.js';

export function registerTokensRoutes(app: FastifyInstance): void {
  app.get('/api/tokens/timeseries', async (request) => {
    getDb();
    const { period = '30d', granularity = 'day' } = request.query as { period?: string; granularity?: string };

    const now = dayjs();
    const end = now.endOf('day').valueOf();
    const match = period.match(/^(\d+)(d|w|m)$/);
    const days = match ? parseInt(match[1], 10) * (match[2] === 'w' ? 7 : match[2] === 'm' ? 30 : 1) : 30;
    const start = now.subtract(days, 'day').startOf('day').valueOf();

    const data = getDailyTokens(start, end);
    return { period, granularity, data };
  });

  app.get('/api/tokens/cost', async (request) => {
    const db = getDb();
    const { period = '30d' } = request.query as { period?: string };

    const now = dayjs();
    const match = period.match(/^(\d+)(d|w|m)$/);
    const days = match ? parseInt(match[1], 10) * (match[2] === 'w' ? 7 : match[2] === 'm' ? 30 : 1) : 30;
    const start = now.subtract(days, 'day').startOf('day').valueOf();

    const rows = db.prepare(`
      SELECT
        date(started_at / 1000, 'unixepoch') as date,
        product,
        SUM(estimated_cost_usd) as cost
      FROM sessions
      WHERE started_at >= ?
      GROUP BY date, product
      ORDER BY date ASC
    `).all(start) as Array<{ date: string; product: string; cost: number }>;

    return rows;
  });

  app.get('/api/tools/heatmap', async (request) => {
    const db = getDb();
    const { period = '30d' } = request.query as { period?: string };

    const now = dayjs();
    const match = period.match(/^(\d+)(d|w|m)$/);
    const days = match ? parseInt(match[1], 10) * (match[2] === 'w' ? 7 : match[2] === 'm' ? 30 : 1) : 30;
    const start = now.subtract(days, 'day').startOf('day').valueOf();

    const rows = db.prepare(`
      SELECT
        CAST(strftime('%w', timestamp / 1000, 'unixepoch') AS INTEGER) as day_of_week,
        CAST(strftime('%H', timestamp / 1000, 'unixepoch') AS INTEGER) as hour,
        COUNT(*) as count
      FROM tool_events
      WHERE timestamp >= ?
      GROUP BY day_of_week, hour
    `).all(start) as Array<{ day_of_week: number; hour: number; count: number }>;

    return rows;
  });

  app.get('/api/tokens/calendar', async (request) => {
    getDb();
    const { year } = request.query as { year?: string };
    const y = year ? parseInt(year, 10) : dayjs().year();
    const { dailyTotals, monthlyAvgs } = getCalendarHeatmapData(y);
    return { year: y, dailyTotals, monthlyAvgs };
  });
}
