# Agent Tracing

![Tests](https://img.shields.io/badge/tests-68%20passed-brightgreen)
![Coverage](https://img.shields.io/badge/coverage-core%20logic%20100%25-brightgreen)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-green)
![License](https://img.shields.io/badge/license-MIT-blue)

Unified usage statistics for AI coding agents. Tracks token consumption, conversation sessions, tool usage, and cost across multiple products — presented via CLI reports and a local Web Dashboard with calendar heatmap visualization.

<img width="2196" height="1394" alt="image" src="https://github.com/user-attachments/assets/2b3f9d52-b1d5-4efe-9214-eae74f34d867" />

## Supported Agents

| Agent | Data Source | Token Tracking |
|-------|------------|----------------|
| **Claude Code** | Session JSONL + Hooks | input/output/cache_read/cache_write |
| **Codex CLI** | SQLite + Hooks | aggregate tokens_used |
| **Qwen Code** | Session JSONL + Hooks | input/output/cache_read/cache_write |
| **Cursor** | Hooks | input/output |
| **OpenClaw** | Hooks | input/output |
| **Harmes** | Hooks | input/output |

## Features

- **Dual-path collection** — real-time hook capture + periodic backfill from native storage
- **Zero-impact hooks** — async, <5ms write to buffer file, never blocks the agent
- **Calendar heatmap** — GitHub-style daily activity visualization, levels based on per-month average
- **Cost estimation** — per-model pricing table with automatic model detection
- **CLI reports** — quick terminal stats with product breakdown
- **Web Dashboard** — Chart.js charts, session explorer, tool frequency analysis
- **Auto-sync** — background data ingestion every 30s while dashboard runs
- **Graceful shutdown** — `agent-tracing shutdown` stops the dashboard cleanly

## Architecture

```
┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐
│ Claude Code │  │  Codex CLI  │  │  Qwen Code  │  │  Cursor  │  │ OpenClaw │  │  Harmes  │
│  Hook 脚本   │  │  Hook 脚本   │  │  Hook 脚本   │  │  Hook    │  │  Hook    │  │  Hook    │
└──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘
       │                 │                 │              │             │             │
       ▼                 ▼                 ▼              ▼             ▼             ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│                          ~/.agent-tracing/buffer.jsonl                                       │
└────────────────────────────────────────────┬────────────────────────────────────────────────┘
                                             │
                                             ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│  Ingestor                                                                                   │
│  ├── Parse buffer.jsonl → SQLite (tool events, prompts, sessions)                           │
│  ├── Backfill: Claude session JSONL (token usage with cache breakdown)                      │
│  ├── Backfill: Codex state_5.sqlite (per-thread token totals)                              │
│  └── Backfill: Qwen session JSONL                                                          │
└────────────────────────────────────────────┬────────────────────────────────────────────────┘
                                             │
                                             ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────┐
│                         ~/.agent-tracing/tracing.db (SQLite WAL)                             │
│  ├── sessions       — per-session token totals, cost, duration                              │
│  ├── token_events   — per-API-call token breakdown                                         │
│  ├── tool_events    — tool name, type, success/failure                                     │
│  ├── prompt_events  — user prompt timestamps and lengths                                   │
│  └── daily_stats    — materialized daily aggregation                                       │
└───────────────────────────────┬─────────────────────────────┬───────────────────────────────┘
                                │                             │
                                ▼                             ▼
                     ┌──────────────────┐          ┌──────────────────────┐
                     │   CLI Reports    │          │    Web Dashboard     │
                     │  agent-tracing   │          │  localhost:3847      │
                     │  report/sessions │          │  Chart.js + SVG      │
                     └──────────────────┘          └──────────────────────┘
```

## Project Structure

```
src/
├── index.ts                 # CLI entry (commander.js)
├── hooks/                   # Lightweight hook scripts per product
│   ├── claude-hook.mts
│   ├── codex-hook.mts
│   └── qwen-hook.mts
├── collectors/              # Backfill adapters (read native storage)
│   ├── types.ts             # Product type, TraceEvent, pricing table
│   ├── claude-collector.ts
│   ├── codex-collector.ts
│   └── qwen-collector.ts
├── ingestion/               # buffer.jsonl → SQLite pipeline
│   ├── buffer.ts
│   ├── ingestor.ts
│   └── schema.ts
├── storage/                 # Database layer
│   ├── db.ts               # better-sqlite3 connection (WAL mode)
│   └── queries.ts          # Prepared queries + calendar heatmap
├── cli/                     # Terminal reporting
│   ├── report.ts
│   ├── sessions.ts
│   ├── tools.ts
│   ├── shutdown.ts
│   └── formatters.ts
├── dashboard/               # Web UI
│   ├── server.ts           # Fastify + auto-sync interval
│   ├── api/                # REST endpoints
│   └── public/             # Vanilla JS + Chart.js (no build step)
└── setup/                   # Hook injection
    ├── install.ts
    └── uninstall.ts
tests/
├── hooks.test.ts            # Hook event capture & format validation
├── tokens.test.ts           # Token stats & cost for all 6 products
└── heatmap.test.ts          # Calendar heatmap level calculation
```

## Installation

```bash
git clone <repo-url>
cd agent-tracing
npm install          # auto-triggers build via `prepare` script
npm link             # registers global `agent-tracing` command
```

### Requirements

- Node.js >= 22
- npm >= 10

## Usage

### 1. Install hooks into your AI tools

```bash
agent-tracing install
```

This will:
- Create `~/.agent-tracing/` data directory
- Copy hook scripts
- Inject hook config into `~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.qwen/settings.json`
- Run initial historical data import

### 2. View reports

```bash
# Today's usage summary
agent-tracing report

# This week
agent-tracing report --period week

# Filter by product
agent-tracing report --product claude

# Recent sessions
agent-tracing sessions --limit 10
```

### 3. Web Dashboard

```bash
agent-tracing dashboard              # starts at http://127.0.0.1:3847
agent-tracing dashboard --port 8080  # custom port
```

The dashboard features:
- Summary stat cards (sessions, tokens, cost, duration)
- **Calendar heatmap** — daily token usage, color-coded by 5 levels relative to monthly average
- Token usage time-series chart
- Cost breakdown by product/day
- Tool frequency bar chart
- Model distribution donut chart
- Recent sessions table

### 4. Manual sync

```bash
agent-tracing sync
```

### 5. Stop dashboard

```bash
agent-tracing shutdown
```

### 6. Uninstall hooks

```bash
agent-tracing uninstall
```

## Calendar Heatmap Logic

The heatmap divides token usage into 5 intensity levels. Each month's **daily average** serves as the baseline — making the visualization adaptive to varying activity levels month to month.

| Level | Condition | Color |
|-------|-----------|-------|
| 0 | No data | `#1a1a2e` |
| 1 | < 25% of monthly avg | `#0e4429` |
| 2 | 25% – 50% of monthly avg | `#006d32` |
| 3 | 50% – 100% of monthly avg | `#26a641` |
| 4 | ≥ 100% of monthly avg | `#39d353` |

## Development

```bash
# Run in dev mode (no build needed)
npm run dev -- report --period all

# Build
npm run build

# Run tests
npx vitest run

# Run tests with coverage
npx vitest run --coverage
```

## Tech Stack

| Component | Technology | Version |
|-----------|-----------|---------|
| Language | TypeScript | 5.9 |
| Runtime | Node.js | >= 22 |
| Database | better-sqlite3 | 11.x |
| CLI framework | Commander.js | 13.x |
| Web server | Fastify | 5.x |
| Charts | Chart.js (CDN) | 4.x |
| Testing | Vitest | 4.x |
| Terminal formatting | chalk + cli-table3 | 5.x / 0.6.x |

## License

[MIT](LICENSE)
