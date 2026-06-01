import type Database from 'better-sqlite3';
import { getDb } from './db.js';
import type { Product } from '../collectors/types.js';

export interface StatsRow {
  product: string;
  session_count: number;
  turns: number;
  total_prompt_chars: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cache_read_tokens: number;
  total_cache_write_tokens: number;
  estimated_cost_usd: number;
  total_duration_seconds: number;
  tool_use_count: number;
}

export interface SessionRow {
  id: string;
  product: string;
  model: string | null;
  started_at: number;
  ended_at: number | null;
  duration_seconds: number | null;
  turns: number;
  total_prompt_chars: number;
  total_input_tokens: number;
  total_output_tokens: number;
  estimated_cost_usd: number;
}

export interface ToolFrequency {
  tool_name: string;
  product: string;
  count: number;
  success_rate: number;
}

export interface DailyTokens {
  date: string;
  product: string;
  input_tokens: number;
  output_tokens: number;
  cost: number;
}

export function getStatsByPeriod(startTs: number, endTs: number, product?: Product): StatsRow[] {
  const db = getDb();
  let sql = `
    SELECT
      product,
      COUNT(DISTINCT id) as session_count,
      SUM(turns) as turns,
      SUM(total_prompt_chars) as total_prompt_chars,
      SUM(total_input_tokens) as total_input_tokens,
      SUM(total_output_tokens) as total_output_tokens,
      SUM(total_cache_read_tokens) as total_cache_read_tokens,
      SUM(total_cache_write_tokens) as total_cache_write_tokens,
      SUM(estimated_cost_usd) as estimated_cost_usd,
      SUM(duration_seconds) as total_duration_seconds,
      (SELECT COUNT(*) FROM tool_events te WHERE te.session_id = sessions.id) as tool_use_count
    FROM sessions
    WHERE started_at >= ? AND started_at < ?
  `;
  const params: (number | string)[] = [startTs, endTs];

  if (product) {
    sql += ' AND product = ?';
    params.push(product);
  }

  sql += ' GROUP BY product';
  return db.prepare(sql).all(...params) as StatsRow[];
}

export function getRecentSessions(limit: number, product?: Product): SessionRow[] {
  const db = getDb();
  let sql = `
    SELECT id, product, model, started_at, ended_at, duration_seconds,
           turns, total_prompt_chars, total_input_tokens, total_output_tokens, estimated_cost_usd
    FROM sessions
  `;
  const params: (number | string)[] = [];

  if (product) {
    sql += ' WHERE product = ?';
    params.push(product);
  }

  sql += ' ORDER BY started_at DESC LIMIT ?';
  params.push(limit);

  return db.prepare(sql).all(...params) as SessionRow[];
}

export function getToolFrequency(startTs: number, endTs: number, limit: number): ToolFrequency[] {
  const db = getDb();
  return db.prepare(`
    SELECT
      tool_name,
      product,
      COUNT(*) as count,
      ROUND(AVG(success) * 100, 1) as success_rate
    FROM tool_events
    WHERE timestamp >= ? AND timestamp < ?
    GROUP BY tool_name, product
    ORDER BY count DESC
    LIMIT ?
  `).all(startTs, endTs, limit) as ToolFrequency[];
}

export function getDailyTokens(startTs: number, endTs: number): DailyTokens[] {
  const db = getDb();
  return db.prepare(`
    SELECT
      date,
      product,
      total_input_tokens as input_tokens,
      total_output_tokens as output_tokens,
      estimated_cost_usd as cost
    FROM daily_stats
    WHERE date >= date(? / 1000, 'unixepoch') AND date <= date(? / 1000, 'unixepoch')
    ORDER BY date ASC
  `).all(startTs, endTs) as DailyTokens[];
}

export interface DailyTotal {
  date: string;
  total_tokens: number;
}

export interface MonthlyAvg {
  month: string;
  avg_tokens: number;
}

export function getCalendarHeatmapData(year: number): {
  dailyTotals: DailyTotal[];
  monthlyAvgs: MonthlyAvg[];
} {
  const db = getDb();
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const dailyTotals = db.prepare(`
    SELECT
      date(started_at / 1000, 'unixepoch') as date,
      SUM(total_input_tokens + total_output_tokens) as total_tokens
    FROM sessions
    WHERE date(started_at / 1000, 'unixepoch') BETWEEN ? AND ?
    GROUP BY date
    ORDER BY date ASC
  `).all(yearStart, yearEnd) as DailyTotal[];

  const monthlyAvgs = db.prepare(`
    SELECT
      strftime('%Y-%m', date) as month,
      AVG(total_tokens) as avg_tokens
    FROM (
      SELECT
        date(started_at / 1000, 'unixepoch') as date,
        SUM(total_input_tokens + total_output_tokens) as total_tokens
      FROM sessions
      WHERE date(started_at / 1000, 'unixepoch') BETWEEN ? AND ?
      GROUP BY date
    )
    GROUP BY month
    ORDER BY month ASC
  `).all(yearStart, yearEnd) as MonthlyAvg[];

  return { dailyTotals, monthlyAvgs };
}

export function rebuildDailyStats(): void {
  const db = getDb();
  db.exec(`
    DELETE FROM daily_stats;
    INSERT INTO daily_stats (date, product, model, session_count, turns, total_prompt_chars,
      total_input_tokens, total_output_tokens, total_cache_read_tokens,
      total_cache_write_tokens, estimated_cost_usd, total_duration_seconds, tool_use_count)
    SELECT
      date(started_at / 1000, 'unixepoch') as date,
      product,
      COALESCE(model, '') as model,
      COUNT(*) as session_count,
      SUM(turns) as turns,
      SUM(total_prompt_chars) as total_prompt_chars,
      SUM(total_input_tokens) as total_input_tokens,
      SUM(total_output_tokens) as total_output_tokens,
      SUM(total_cache_read_tokens) as total_cache_read_tokens,
      SUM(total_cache_write_tokens) as total_cache_write_tokens,
      SUM(estimated_cost_usd) as estimated_cost_usd,
      SUM(COALESCE(duration_seconds, 0)) as total_duration_seconds,
      (SELECT COUNT(*) FROM tool_events te WHERE te.session_id IN
        (SELECT id FROM sessions s2 WHERE date(s2.started_at / 1000, 'unixepoch') = date(sessions.started_at / 1000, 'unixepoch')
         AND s2.product = sessions.product AND COALESCE(s2.model, '') = COALESCE(sessions.model, ''))
      ) as tool_use_count
    FROM sessions
    GROUP BY date, product, model;
  `);
}

export function getSyncState(key: string): string | undefined {
  const db = getDb();
  const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function setSyncState(key: string, value: string): void {
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run(key, value);
}
