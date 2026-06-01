import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../src/ingestion/schema.js';
import { estimateCost, PRICING, type Product } from '../src/collectors/types.js';

function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

function insertSession(db: Database.Database, opts: {
  id: string;
  product: Product;
  model?: string;
  startedAt: number;
  endedAt?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  promptCount?: number;
}) {
  const duration = opts.endedAt ? Math.round((opts.endedAt - opts.startedAt) / 1000) : null;
  const cost = estimateCost(opts.model, {
    input: opts.inputTokens, output: opts.outputTokens,
    cacheRead: opts.cacheReadTokens, cacheWrite: opts.cacheWriteTokens,
  });
  db.prepare(`
    INSERT INTO sessions (id, product, model, started_at, ended_at, duration_seconds,
      turns, total_input_tokens, total_output_tokens,
      total_cache_read_tokens, total_cache_write_tokens, estimated_cost_usd)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    opts.id, opts.product, opts.model ?? null, opts.startedAt, opts.endedAt ?? null,
    duration, opts.promptCount ?? 0, opts.inputTokens ?? 0, opts.outputTokens ?? 0,
    opts.cacheReadTokens ?? 0, opts.cacheWriteTokens ?? 0, cost
  );
}

function insertToolEvent(db: Database.Database, opts: {
  sessionId: string;
  product: Product;
  timestamp: number;
  toolName: string;
  success?: boolean;
}) {
  db.prepare(`
    INSERT INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success)
    VALUES (?, ?, ?, ?, 'builtin', ?)
  `).run(opts.sessionId, opts.product, opts.timestamp, opts.toolName, opts.success !== false ? 1 : 0);
}

// === Per-product token statistics ===

const PRODUCT_FIXTURES: Array<{
  product: Product;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}> = [
  { product: 'claude', model: 'claude-opus-4-6', input: 100_000, output: 50_000, cacheRead: 200_000, cacheWrite: 80_000 },
  { product: 'codex', model: 'gpt-4.1', input: 80_000, output: 40_000, cacheRead: 0, cacheWrite: 0 },
  { product: 'qwen', model: 'qwen3-coder', input: 120_000, output: 60_000, cacheRead: 50_000, cacheWrite: 20_000 },
  { product: 'cursor', model: 'cursor-large', input: 90_000, output: 45_000, cacheRead: 30_000, cacheWrite: 10_000 },
  { product: 'openclaw', model: 'openclaw-1', input: 60_000, output: 30_000, cacheRead: 10_000, cacheWrite: 5_000 },
  { product: 'harmes', model: 'harmes-v1', input: 70_000, output: 35_000, cacheRead: 20_000, cacheWrite: 8_000 },
];

describe('Token statistics per product', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(() => db.close());

  for (const fixture of PRODUCT_FIXTURES) {
    describe(`${fixture.product} (${fixture.model})`, () => {
      it('should store and retrieve token counts correctly', () => {
        const ts = Date.now();
        insertSession(db, {
          id: `${fixture.product}-session-1`,
          product: fixture.product,
          model: fixture.model,
          startedAt: ts - 3600_000,
          endedAt: ts,
          inputTokens: fixture.input,
          outputTokens: fixture.output,
          cacheReadTokens: fixture.cacheRead,
          cacheWriteTokens: fixture.cacheWrite,
          promptCount: 10,
        });

        const row = db.prepare('SELECT * FROM sessions WHERE product = ?').get(fixture.product) as Record<string, number>;
        expect(row.total_input_tokens).toBe(fixture.input);
        expect(row.total_output_tokens).toBe(fixture.output);
        expect(row.total_cache_read_tokens).toBe(fixture.cacheRead);
        expect(row.total_cache_write_tokens).toBe(fixture.cacheWrite);
        expect(row.turns).toBe(10);
        expect(row.duration_seconds).toBe(3600);
      });

      it('should compute cost correctly', () => {
        const cost = estimateCost(fixture.model, {
          input: fixture.input,
          output: fixture.output,
          cacheRead: fixture.cacheRead,
          cacheWrite: fixture.cacheWrite,
        });
        expect(cost).toBeGreaterThan(0);

        const pricing = PRICING[fixture.model];
        const expected =
          (fixture.input / 1e6) * pricing.inputPerMillion +
          (fixture.output / 1e6) * pricing.outputPerMillion +
          (fixture.cacheRead / 1e6) * pricing.cacheReadPerMillion +
          (fixture.cacheWrite / 1e6) * pricing.cacheWritePerMillion;
        expect(cost).toBeCloseTo(expected, 6);
      });

      it('should aggregate multiple sessions', () => {
        const ts = Date.now();
        for (let i = 0; i < 3; i++) {
          insertSession(db, {
            id: `${fixture.product}-multi-${i}`,
            product: fixture.product,
            model: fixture.model,
            startedAt: ts - (3 - i) * 3600_000,
            inputTokens: fixture.input,
            outputTokens: fixture.output,
            promptCount: 5,
          });
        }

        const agg = db.prepare(`
          SELECT COUNT(*) as cnt, SUM(total_input_tokens) as sum_in, SUM(total_output_tokens) as sum_out,
                 SUM(turns) as sum_prompts
          FROM sessions WHERE product = ?
        `).get(fixture.product) as Record<string, number>;

        expect(agg.cnt).toBe(3);
        expect(agg.sum_in).toBe(fixture.input * 3);
        expect(agg.sum_out).toBe(fixture.output * 3);
        expect(agg.sum_prompts).toBe(15);
      });
    });
  }

  it('should handle all products in the same database', () => {
    const ts = Date.now();
    for (const f of PRODUCT_FIXTURES) {
      insertSession(db, {
        id: `${f.product}-cross-1`,
        product: f.product,
        model: f.model,
        startedAt: ts,
        inputTokens: f.input,
        outputTokens: f.output,
      });
    }

    const products = db.prepare('SELECT DISTINCT product FROM sessions ORDER BY product').all() as Array<{ product: string }>;
    expect(products.map(p => p.product).sort()).toEqual(
      [...PRODUCT_FIXTURES.map(f => f.product)].sort()
    );
  });

  it('should return 0 cost for unknown model', () => {
    expect(estimateCost('unknown-model-xyz', { input: 100_000, output: 50_000 })).toBe(0);
  });

  it('should return 0 cost for undefined model', () => {
    expect(estimateCost(undefined, { input: 100_000, output: 50_000 })).toBe(0);
  });
});

describe('Tool event statistics', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(() => db.close());

  for (const product of ['claude', 'codex', 'qwen', 'cursor', 'openclaw', 'harmes'] as const) {
    it(`should track tool usage for ${product}`, () => {
      const ts = Date.now();
      const tools = ['Bash', 'Read', 'Edit', 'WebSearch', 'Write'];
      for (let i = 0; i < tools.length; i++) {
        insertToolEvent(db, {
          sessionId: `${product}-tools-1`,
          product,
          timestamp: ts + i * 1000,
          toolName: tools[i],
          success: i !== 3, // WebSearch fails
        });
      }

      const rows = db.prepare(
        'SELECT tool_name, success FROM tool_events WHERE product = ? ORDER BY timestamp'
      ).all(product) as Array<{ tool_name: string; success: number }>;

      expect(rows).toHaveLength(5);
      expect(rows.map(r => r.tool_name)).toEqual(tools);
      expect(rows[3].success).toBe(0); // WebSearch failed
      expect(rows[0].success).toBe(1);
    });
  }

  it('should compute tool frequency across products', () => {
    const ts = Date.now();
    const data: Array<{ product: Product; tool: string; count: number }> = [
      { product: 'claude', tool: 'Bash', count: 10 },
      { product: 'codex', tool: 'Bash', count: 5 },
      { product: 'cursor', tool: 'Bash', count: 8 },
      { product: 'openclaw', tool: 'Read', count: 7 },
      { product: 'harmes', tool: 'Edit', count: 3 },
    ];

    for (const d of data) {
      for (let i = 0; i < d.count; i++) {
        insertToolEvent(db, {
          sessionId: `${d.product}-freq`,
          product: d.product,
          timestamp: ts + i,
          toolName: d.tool,
        });
      }
    }

    const freq = db.prepare(`
      SELECT tool_name, COUNT(*) as cnt
      FROM tool_events GROUP BY tool_name ORDER BY cnt DESC
    `).all() as Array<{ tool_name: string; cnt: number }>;

    expect(freq[0].tool_name).toBe('Bash');
    expect(freq[0].cnt).toBe(23); // 10+5+8
  });
});
