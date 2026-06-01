import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { TraceEvent } from '../collectors/types.js';

const BUFFER_DIR = join(homedir(), '.agent-tracing');
const BUFFER_FILE = join(BUFFER_DIR, 'buffer.jsonl');

export function getBufferPath(): string {
  return BUFFER_FILE;
}

export function appendEvent(event: TraceEvent): void {
  mkdirSync(BUFFER_DIR, { recursive: true });
  appendFileSync(BUFFER_FILE, JSON.stringify(event) + '\n', 'utf-8');
}
