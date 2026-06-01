import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../src/ingestion/schema.js';
import { estimateCost, type Product } from '../src/collectors/types.js';

function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

function insertDaySession(db: Database.Database, date: string, product: Product, inputTokens: number, outputTokens: number) {
  const ts = new Date(date + 'T12:00:00Z').getTime();
  const id = `${product}-${date}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(`
    INSERT INTO sessions (id, product, model, started_at, total_input_tokens, total_output_tokens, estimated_cost_usd)
    VALUES (?, ?, 'test-model', ?, ?, ?, 0)
  `).run(id, product, ts, inputTokens, outputTokens);
}

function queryCalendar(db: Database.Database, year: number) {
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
  `).all(yearStart, yearEnd) as Array<{ date: string; total_tokens: number }>;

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
  `).all(yearStart, yearEnd) as Array<{ month: string; avg_tokens: number }>;

  return { dailyTotals, monthlyAvgs };
}

// Mirrors the frontend getLevel logic
function getLevel(tokens: number, monthAvg: number): number {
  if (!tokens || tokens === 0) return 0;
  if (!monthAvg || monthAvg === 0) return 1;
  const ratio = tokens / monthAvg;
  if (ratio < 0.25) return 1;
  if (ratio < 0.5) return 2;
  if (ratio < 1.0) return 3;
  return 4;
}

describe('Calendar heatmap data', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(() => db.close());

  it('should return empty data for year with no sessions', () => {
    const { dailyTotals, monthlyAvgs } = queryCalendar(db, 2025);
    expect(dailyTotals).toHaveLength(0);
    expect(monthlyAvgs).toHaveLength(0);
  });

  it('should aggregate daily totals across products', () => {
    insertDaySession(db, '2026-05-15', 'claude', 100_000, 50_000);
    insertDaySession(db, '2026-05-15', 'codex', 80_000, 40_000);
    insertDaySession(db, '2026-05-15', 'cursor', 60_000, 30_000);

    const { dailyTotals } = queryCalendar(db, 2026);
    expect(dailyTotals).toHaveLength(1);
    expect(dailyTotals[0].total_tokens).toBe(360_000); // (100k+50k) + (80k+40k) + (60k+30k)
  });

  it('should compute monthly averages correctly', () => {
    // 3 days in May with different token counts
    insertDaySession(db, '2026-05-10', 'claude', 50_000, 50_000);   // 100k
    insertDaySession(db, '2026-05-20', 'claude', 100_000, 100_000); // 200k
    insertDaySession(db, '2026-05-30', 'claude', 150_000, 150_000); // 300k

    const { monthlyAvgs } = queryCalendar(db, 2026);
    expect(monthlyAvgs).toHaveLength(1);
    expect(monthlyAvgs[0].month).toBe('2026-05');
    expect(monthlyAvgs[0].avg_tokens).toBe(200_000); // (100k + 200k + 300k) / 3
  });

  it('should separate months correctly', () => {
    insertDaySession(db, '2026-03-01', 'claude', 50_000, 50_000);
    insertDaySession(db, '2026-05-01', 'codex', 100_000, 100_000);
    insertDaySession(db, '2026-08-15', 'cursor', 200_000, 200_000);

    const { monthlyAvgs } = queryCalendar(db, 2026);
    expect(monthlyAvgs).toHaveLength(3);
    expect(monthlyAvgs.map(m => m.month)).toEqual(['2026-03', '2026-05', '2026-08']);
  });

  it('should only return data for the requested year', () => {
    insertDaySession(db, '2025-12-31', 'claude', 100_000, 100_000);
    insertDaySession(db, '2026-01-01', 'claude', 200_000, 200_000);
    insertDaySession(db, '2027-01-01', 'claude', 300_000, 300_000);

    const { dailyTotals } = queryCalendar(db, 2026);
    expect(dailyTotals).toHaveLength(1);
    expect(dailyTotals[0].date).toBe('2026-01-01');
  });
});

describe('Heatmap level calculation', () => {
  it('should return level 0 for zero tokens', () => {
    expect(getLevel(0, 200_000)).toBe(0);
  });

  it('should return level 1 when no monthly average', () => {
    expect(getLevel(50_000, 0)).toBe(1);
  });

  it('should map to 5 distinct levels based on ratio to monthly average', () => {
    const avg = 200_000;
    expect(getLevel(0, avg)).toBe(0);        // no data
    expect(getLevel(10_000, avg)).toBe(1);    // 5% < 25%
    expect(getLevel(49_000, avg)).toBe(1);    // 24.5% < 25%
    expect(getLevel(50_000, avg)).toBe(2);    // 25% exactly → level 2
    expect(getLevel(80_000, avg)).toBe(2);    // 40% < 50%
    expect(getLevel(100_000, avg)).toBe(3);   // 50% exactly → level 3
    expect(getLevel(150_000, avg)).toBe(3);   // 75% < 100%
    expect(getLevel(199_999, avg)).toBe(3);   // 99.9% < 100%
    expect(getLevel(200_000, avg)).toBe(4);   // 100% exactly → level 4
    expect(getLevel(500_000, avg)).toBe(4);   // 250% ≥ 100%
  });

  it('should produce consistent levels across different monthly averages', () => {
    for (const avg of [50_000, 200_000, 1_000_000]) {
      expect(getLevel(avg * 0.1, avg)).toBe(1);
      expect(getLevel(avg * 0.3, avg)).toBe(2);
      expect(getLevel(avg * 0.7, avg)).toBe(3);
      expect(getLevel(avg * 1.5, avg)).toBe(4);
    }
  });
});

describe('Heatmap with multi-product data', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(() => db.close());

  const products: Product[] = ['claude', 'codex', 'qwen', 'cursor', 'openclaw', 'harmes'];

  it('should aggregate all products into daily totals for heatmap', () => {
    const date = '2026-06-15';
    const perProduct = 100_000;
    for (const p of products) {
      insertDaySession(db, date, p, perProduct / 2, perProduct / 2);
    }

    const { dailyTotals } = queryCalendar(db, 2026);
    expect(dailyTotals).toHaveLength(1);
    expect(dailyTotals[0].total_tokens).toBe(perProduct * products.length);
  });

  it('should correctly level a day relative to its month average', () => {
    // Build a month where most days have ~100k tokens, but one day has 400k
    for (let d = 1; d <= 10; d++) {
      const date = `2026-04-${String(d).padStart(2, '0')}`;
      insertDaySession(db, date, 'claude', 50_000, 50_000); // 100k/day
    }
    // Spike day
    insertDaySession(db, '2026-04-15', 'claude', 200_000, 200_000); // 400k

    const { dailyTotals, monthlyAvgs } = queryCalendar(db, 2026);
    const aprilAvg = monthlyAvgs.find(m => m.month === '2026-04')!.avg_tokens;
    // avg = (100k*10 + 400k) / 11 ≈ 127,273
    expect(aprilAvg).toBeCloseTo(127_272.7, 0);

    const spike = dailyTotals.find(d => d.date === '2026-04-15')!;
    const normalDay = dailyTotals.find(d => d.date === '2026-04-01')!;

    expect(getLevel(spike.total_tokens, aprilAvg)).toBe(4);   // 400k/127k ≈ 3.14 → level 4
    expect(getLevel(normalDay.total_tokens, aprilAvg)).toBe(3); // 100k/127k ≈ 0.79 → level 3
  });

  it('should handle months with only one day of data', () => {
    insertDaySession(db, '2026-07-20', 'harmes', 300_000, 150_000);

    const { monthlyAvgs } = queryCalendar(db, 2026);
    const julyAvg = monthlyAvgs.find(m => m.month === '2026-07')!.avg_tokens;
    // Only one day, avg = that day's tokens
    expect(julyAvg).toBe(450_000);
    // That day's level: 450k / 450k = 1.0 → level 4
    expect(getLevel(450_000, julyAvg)).toBe(4);
  });

  it('should produce full year coverage with sparse data', () => {
    // Data in Jan, Jun, Dec only
    insertDaySession(db, '2026-01-15', 'openclaw', 100_000, 50_000);
    insertDaySession(db, '2026-06-10', 'cursor', 200_000, 100_000);
    insertDaySession(db, '2026-12-25', 'codex', 80_000, 40_000);

    const { dailyTotals, monthlyAvgs } = queryCalendar(db, 2026);
    expect(dailyTotals).toHaveLength(3);
    expect(monthlyAvgs).toHaveLength(3);
    expect(monthlyAvgs.map(m => m.month)).toEqual(['2026-01', '2026-06', '2026-12']);
  });
});
