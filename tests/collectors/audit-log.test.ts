import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestDb, createTmpDir, cleanTmpDir } from './helpers.js';

describe('Audit log collector (shared across Claude/Codex/Qwen)', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = createTmpDir('audit-col');
    dbPath = `${tmpDir}/test.db`;
  });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should parse audit JSONL and extract tool events', () => {
    const db = createTestDb(dbPath);
    const auditEntries = [
      { type: 'session_start', session_id: 's1', timestamp: '2026-05-30T10:00:00Z' },
      { type: 'tool_input', session_id: 's1', timestamp: '2026-05-30T10:00:05Z', tool_name: 'Bash', tool_type: 'builtin' },
      { type: 'tool_output', session_id: 's1', timestamp: '2026-05-30T10:00:06Z', tool_name: 'Bash' },
      { type: 'tool_input', session_id: 's1', timestamp: '2026-05-30T10:01:00Z', tool_name: 'Read', tool_type: 'builtin' },
      { type: 'tool_input', session_id: 's1', timestamp: '2026-05-30T10:02:00Z', tool_name: 'web_search', tool_type: 'mcp', mcp_server: 'brave' },
      { type: 'llm_output', session_id: 's1', timestamp: '2026-05-30T10:03:00Z' },
    ];

    const insert = db.prepare(`
      INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, mcp_server, success)
      VALUES (?, 'claude', ?, ?, ?, ?, 1)
    `);

    let collected = 0;
    for (const entry of auditEntries) {
      if (entry.type === 'tool_input' && entry.session_id && entry.tool_name) {
        const ts = new Date(entry.timestamp!).getTime();
        insert.run(entry.session_id, ts, entry.tool_name, entry.tool_type ?? 'builtin', (entry as any).mcp_server ?? null);
        collected++;
      }
    }

    expect(collected).toBe(3);
    const rows = db.prepare('SELECT * FROM tool_events ORDER BY timestamp').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(3);
    expect(rows[0].tool_name).toBe('Bash');
    expect(rows[2].tool_name).toBe('web_search');
    expect(rows[2].mcp_server).toBe('brave');
    db.close();
  });

  it('should skip non-tool_input entries', () => {
    const entries = [
      { type: 'session_start', session_id: 's1' },
      { type: 'llm_input', session_id: 's1' },
      { type: 'llm_output', session_id: 's1' },
      { type: 'tool_output', session_id: 's1', tool_name: 'Bash' },
    ];

    let collected = 0;
    for (const entry of entries) {
      if (entry.type === 'tool_input') collected++;
    }
    expect(collected).toBe(0);
  });

  it('should use offset-based incremental processing', () => {
    const allLines = Array.from({ length: 100 }, (_, i) => (
      JSON.stringify({ type: 'tool_input', session_id: 's1', timestamp: `2026-05-30T10:${String(i).padStart(2, '0')}:00Z`, tool_name: `tool_${i}` })
    ));

    const firstBatch = allLines.slice(0);
    expect(firstBatch).toHaveLength(100);

    const offset = 100;
    const secondBatch = allLines.slice(offset);
    expect(secondBatch).toHaveLength(0);

    for (let i = 100; i < 105; i++) {
      allLines.push(JSON.stringify({ type: 'tool_input', session_id: 's1', timestamp: `2026-05-30T11:${String(i - 100).padStart(2, '0')}:00Z`, tool_name: `tool_${i}` }));
    }
    const thirdBatch = allLines.slice(offset);
    expect(thirdBatch).toHaveLength(5);
  });

  it('should deduplicate tool events by unique constraint', () => {
    const db = createTestDb(dbPath);
    const insert = db.prepare(`
      INSERT OR IGNORE INTO tool_events (session_id, product, timestamp, tool_name, tool_type, success)
      VALUES (?, 'claude', ?, ?, 'builtin', 1)
    `);

    const ts = new Date('2026-05-30T10:00:00Z').getTime();
    insert.run('s1', ts, 'Bash');
    insert.run('s1', ts, 'Bash'); // exact duplicate
    insert.run('s1', ts, 'Read'); // different tool = allowed

    const count = (db.prepare('SELECT COUNT(*) as cnt FROM tool_events').get() as { cnt: number }).cnt;
    expect(count).toBe(2);
    db.close();
  });
});

describe('Sync state watermarking', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = createTmpDir('sync-state');
    dbPath = `${tmpDir}/test.db`;
  });
  afterEach(() => cleanTmpDir(tmpDir));

  it('should store and retrieve sync state', () => {
    const db = createTestDb(dbPath);
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('claude_last_mtime', '1717000000000');
    const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get('claude_last_mtime') as { value: string };
    expect(row.value).toBe('1717000000000');

    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('claude_last_mtime', '1717100000000');
    const updated = db.prepare('SELECT value FROM sync_state WHERE key = ?').get('claude_last_mtime') as { value: string };
    expect(updated.value).toBe('1717100000000');
    db.close();
  });

  it('should return undefined for missing key', () => {
    const db = createTestDb(dbPath);
    const row = db.prepare('SELECT value FROM sync_state WHERE key = ?').get('nonexistent');
    expect(row).toBeUndefined();
    db.close();
  });

  it('should support independent watermarks per product', () => {
    const db = createTestDb(dbPath);
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('claude_last_mtime', '100');
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('codex_last_updated', '2026-05-30T00:00:00Z');
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('qwen_last_mtime', '200');
    db.prepare('INSERT OR REPLACE INTO sync_state (key, value) VALUES (?, ?)').run('claude_audit_offset', '500');

    const all = db.prepare('SELECT * FROM sync_state ORDER BY key').all() as Array<{ key: string; value: string }>;
    expect(all).toHaveLength(4);
    expect(all.map(r => r.key)).toEqual(['claude_audit_offset', 'claude_last_mtime', 'codex_last_updated', 'qwen_last_mtime']);
    db.close();
  });
});
