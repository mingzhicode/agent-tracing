import Database from 'better-sqlite3';
import { SCHEMA_SQL } from '../../src/ingestion/schema.js';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function createTestDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA_SQL);
  return db;
}

export function createMemoryDb(): Database.Database {
  return createTestDb(':memory:');
}

export function createTmpDir(prefix: string): string {
  const dir = join(tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanTmpDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function buildJsonl(entries: Array<Record<string, unknown>>): string {
  return entries.map(e => JSON.stringify(e)).join('\n');
}
