#!/usr/bin/env node
/**
 * Cursor Hook - captures session events and writes to buffer.
 * Cursor uses a similar hook system, receiving JSON on stdin.
 * Tagged with product: 'cursor'.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const BUFFER_DIR = join(homedir(), '.agent-tracing');
const BUFFER_FILE = join(BUFFER_DIR, 'buffer.jsonl');

interface HookInput {
  hook_event_name: string;
  session_id: string;
  cwd?: string;
  model?: string;
  tool_name?: string;
  tool_type?: string;
  input?: unknown;
  output?: unknown;
  error?: string;
  prompt?: string;
  // Cursor-specific: token usage included in Stop events
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
}

function main() {
  const chunks: Buffer[] = [];

  process.stdin.on('data', (chunk) => chunks.push(chunk));
  process.stdin.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf-8');
    try {
      const input: HookInput = JSON.parse(raw);
      processEvent(input);
    } catch {
      // Silent failure
    }
  });

  setTimeout(() => process.exit(0), 4000);
}

function processEvent(input: HookInput) {
  const event: Record<string, unknown> = {
    product: 'cursor',
    sessionId: input.session_id,
    timestamp: Date.now(),
  };

  switch (input.hook_event_name) {
    case 'SessionStart':
      event.eventType = 'session_start';
      event.cwd = input.cwd;
      event.model = input.model;
      break;

    case 'UserPromptSubmit':
      event.eventType = 'prompt';
      event.promptLength = typeof input.prompt === 'string' ? input.prompt.length : 0;
      break;

    case 'PostToolUse':
      event.eventType = 'tool_use';
      event.toolName = input.tool_name;
      event.toolType = input.tool_type ?? 'builtin';
      event.success = true;
      break;

    case 'PostToolUseFailure':
      event.eventType = 'tool_error';
      event.toolName = input.tool_name;
      event.toolType = input.tool_type ?? 'builtin';
      event.success = false;
      break;

    case 'Stop':
      event.eventType = 'session_end';
      event.endReason = 'stop';
      if (input.usage) {
        event.inputTokens = input.usage.input_tokens ?? 0;
        event.outputTokens = input.usage.output_tokens ?? 0;
      }
      break;

    default:
      return;
  }

  writeEvent(event);
}

function writeEvent(event: Record<string, unknown>) {
  try {
    mkdirSync(BUFFER_DIR, { recursive: true });
    appendFileSync(BUFFER_FILE, JSON.stringify(event) + '\n', 'utf-8');
  } catch {
    // Silent failure
  }
}

main();
