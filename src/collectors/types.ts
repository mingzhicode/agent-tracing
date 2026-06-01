export type Product = 'claude' | 'codex' | 'qwen' | 'cursor' | 'openclaw' | 'harmes';

export type EventType = 'session_start' | 'session_end' | 'completion' | 'tool_use' | 'tool_error' | 'prompt';

export interface TraceEvent {
  product: Product;
  sessionId: string;
  timestamp: number;
  eventType: EventType;
  model?: string;
  modelProvider?: string;
  cwd?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolName?: string;
  toolType?: string;
  mcpServer?: string;
  success?: boolean;
  durationMs?: number;
  promptLength?: number;
  responseLength?: number;
  endReason?: string;
}

export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

export const PRICING: Record<string, ModelPricing> = {
  'claude-opus-4-6': { inputPerMillion: 15, outputPerMillion: 75, cacheReadPerMillion: 1.5, cacheWritePerMillion: 18.75 },
  'claude-opus-4-5-20250219': { inputPerMillion: 15, outputPerMillion: 75, cacheReadPerMillion: 1.5, cacheWritePerMillion: 18.75 },
  'claude-sonnet-4-5-20250514': { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3, cacheWritePerMillion: 3.75 },
  'claude-sonnet-4-6': { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3, cacheWritePerMillion: 3.75 },
  'claude-haiku-4-5-20251001': { inputPerMillion: 0.8, outputPerMillion: 4, cacheReadPerMillion: 0.08, cacheWritePerMillion: 1 },
  'gpt-4.1': { inputPerMillion: 2, outputPerMillion: 8, cacheReadPerMillion: 0.5, cacheWritePerMillion: 2 },
  'gpt-4.1-mini': { inputPerMillion: 0.4, outputPerMillion: 1.6, cacheReadPerMillion: 0.1, cacheWritePerMillion: 0.4 },
  'gpt-4o': { inputPerMillion: 2.5, outputPerMillion: 10, cacheReadPerMillion: 1.25, cacheWritePerMillion: 2.5 },
  'o3': { inputPerMillion: 10, outputPerMillion: 40, cacheReadPerMillion: 2.5, cacheWritePerMillion: 10 },
  'o3-mini': { inputPerMillion: 1.1, outputPerMillion: 4.4, cacheReadPerMillion: 0.55, cacheWritePerMillion: 1.1 },
  'qwen3-coder': { inputPerMillion: 0.8, outputPerMillion: 3.2, cacheReadPerMillion: 0.16, cacheWritePerMillion: 0.8 },
  'qwen3-235b': { inputPerMillion: 1.2, outputPerMillion: 4.8, cacheReadPerMillion: 0.24, cacheWritePerMillion: 1.2 },
  // Cursor (uses various models behind its API)
  'cursor-small': { inputPerMillion: 0.5, outputPerMillion: 2, cacheReadPerMillion: 0.1, cacheWritePerMillion: 0.5 },
  'cursor-large': { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.6, cacheWritePerMillion: 3 },
  // OpenClaw
  'openclaw-1': { inputPerMillion: 1, outputPerMillion: 5, cacheReadPerMillion: 0.2, cacheWritePerMillion: 1 },
  // Harmes
  'harmes-v1': { inputPerMillion: 2, outputPerMillion: 8, cacheReadPerMillion: 0.4, cacheWritePerMillion: 2 },
};

export function estimateCost(model: string | undefined, tokens: {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}): number {
  if (!model) return 0;

  const pricing = findPricing(model);
  if (!pricing) return 0;

  const inputCost = ((tokens.input ?? 0) / 1_000_000) * pricing.inputPerMillion;
  const outputCost = ((tokens.output ?? 0) / 1_000_000) * pricing.outputPerMillion;
  const cacheReadCost = ((tokens.cacheRead ?? 0) / 1_000_000) * pricing.cacheReadPerMillion;
  const cacheWriteCost = ((tokens.cacheWrite ?? 0) / 1_000_000) * pricing.cacheWritePerMillion;

  return inputCost + outputCost + cacheReadCost + cacheWriteCost;
}

function findPricing(model: string): ModelPricing | undefined {
  if (PRICING[model]) return PRICING[model];
  for (const [key, pricing] of Object.entries(PRICING)) {
    if (model.includes(key) || key.includes(model)) return pricing;
  }
  if (model.includes('opus')) return PRICING['claude-opus-4-6'];
  if (model.includes('sonnet')) return PRICING['claude-sonnet-4-6'];
  if (model.includes('haiku')) return PRICING['claude-haiku-4-5-20251001'];
  if (model.includes('gpt-4o')) return PRICING['gpt-4o'];
  if (model.includes('qwen')) return PRICING['qwen3-coder'];
  if (model.includes('cursor')) return PRICING['cursor-large'];
  if (model.includes('openclaw')) return PRICING['openclaw-1'];
  if (model.includes('harmes')) return PRICING['harmes-v1'];
  return undefined;
}
