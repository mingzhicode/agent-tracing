export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  model TEXT,
  model_provider TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  duration_seconds INTEGER,
  cwd TEXT,
  turns INTEGER DEFAULT 0,
  total_prompt_chars INTEGER DEFAULT 0,
  total_input_tokens INTEGER DEFAULT 0,
  total_output_tokens INTEGER DEFAULT 0,
  total_cache_read_tokens INTEGER DEFAULT 0,
  total_cache_write_tokens INTEGER DEFAULT 0,
  estimated_cost_usd REAL DEFAULT 0.0
);

CREATE TABLE IF NOT EXISTS token_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  product TEXT NOT NULL,
  model TEXT,
  timestamp INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  input_tokens INTEGER DEFAULT 0,
  output_tokens INTEGER DEFAULT 0,
  cache_read_tokens INTEGER DEFAULT 0,
  cache_write_tokens INTEGER DEFAULT 0,
  estimated_cost_usd REAL DEFAULT 0.0,
  UNIQUE(session_id, timestamp, input_tokens, output_tokens)
);

CREATE TABLE IF NOT EXISTS tool_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  product TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  tool_name TEXT NOT NULL,
  tool_type TEXT,
  mcp_server TEXT,
  success INTEGER DEFAULT 1,
  duration_ms INTEGER,
  UNIQUE(session_id, timestamp, tool_name)
);

CREATE TABLE IF NOT EXISTS prompt_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  product TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  prompt_length INTEGER,
  response_length INTEGER,
  UNIQUE(session_id, timestamp)
);

CREATE TABLE IF NOT EXISTS daily_stats (
  date TEXT NOT NULL,
  product TEXT NOT NULL,
  model TEXT DEFAULT '',
  session_count INTEGER DEFAULT 0,
  turns INTEGER DEFAULT 0,
  total_prompt_chars INTEGER DEFAULT 0,
  total_input_tokens INTEGER DEFAULT 0,
  total_output_tokens INTEGER DEFAULT 0,
  total_cache_read_tokens INTEGER DEFAULT 0,
  total_cache_write_tokens INTEGER DEFAULT 0,
  estimated_cost_usd REAL DEFAULT 0.0,
  total_duration_seconds INTEGER DEFAULT 0,
  tool_use_count INTEGER DEFAULT 0,
  PRIMARY KEY (date, product, model)
);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_product ON sessions(product, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_token_events_ts ON token_events(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_token_events_session ON token_events(session_id);
CREATE INDEX IF NOT EXISTS idx_tool_events_session ON tool_events(session_id);
CREATE INDEX IF NOT EXISTS idx_tool_events_name ON tool_events(tool_name, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_prompt_events_session ON prompt_events(session_id);
`;
