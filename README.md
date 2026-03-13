# 🤖 Bankr Agent

**Self-sustaining autonomous onchain intelligence — powered by Bankr LLM Gateway**

> Built for [The Synthesis hackathon](https://thesynthesis.xyz) — Bankr bounty ($3,000 first place)

---

## What Is This?

**Bankr Agent** is an autonomous AI agent that reads live onchain state from the ServiceRegistry on Base mainnet, analyzes risks using the Bankr LLM Gateway, and outputs structured decisions for human review — all funded by protocol fees.

The core innovation: **the protocol pays for its own intelligence.**

---

## Self-Sustaining Economics

```
ServiceRegistry earns:
  → 5% registration fee on each new service
  → 20% slash of bad service stakes

AgentCommerceHub earns:
  → 1% of every completed job

These fees flow to treasury
  → treasury funds Bankr wallet
  → Bankr wallet pays for LLM inference
  → AI analyzes and protects the protocol
  → Better protection attracts more agents
  → More agents generate more fees
  → The loop sustains itself
```

The more agents use the protocol, the more intelligence the protocol can buy. **Self-sustaining economics.**

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│              Bankr Agent (port 4030)             │
│                                                  │
│  ┌──────────┐    ┌──────────┐    ┌───────────┐  │
│  │ onchain  │───▶│decisions │───▶│   log     │  │
│  │  .js     │    │   .js    │    │decisions  │  │
│  └──────────┘    └──────────┘    │   .log    │  │
│       │               │          └───────────┘  │
│       │               │                         │
│  ServiceRegistry   ┌──┴──────┐                  │
│  Base Mainnet      │  llm.js  │                 │
│  (viem)            └──┬──────┘                  │
│                       │                         │
└───────────────────────┼─────────────────────────┘
                        │
                        ▼
              ┌──────────────────┐
              │ Bankr LLM Gateway│
              │  llm.bankr.bot   │
              │                  │
              │  claude-haiku-4.5│
              │  (or any model)  │
              └──────────────────┘
```

### Decision Loop

Every cycle (triggered via `POST /run` or auto-loop):

1. **Observe** — Read ServiceRegistry: services, reputation scores, stakes, bad response counts
2. **Analyze** — Send structured data to Bankr LLM Gateway with system prompt enforcing JSON output
3. **Decide** — Parse LLM response into typed action recommendations
4. **Act** — Flag high-priority actions for human review (no auto-execution)
5. **Log** — Write structured decision to `decisions.log` (JSONL)

---

## Quick Start

### Prerequisites
- Node.js 18+
- A Bankr wallet (for LLM credits)

### Install

```bash
npm install
```

### Run (mock mode — no API key needed)

```bash
node index.js
```

### Run (live mode with Bankr LLM Gateway)

```bash
# Get your API key at bankr.bot/api
export BANKR_LLM_KEY=bk_your_key_here
node index.js
```

### Add LLM credits

```bash
bankr llm credits        # Check balance
bankr llm credits add 10 # Add $10 in USDC
```

---

## API Endpoints

### `GET /health`
Liveness check. Always returns 200.

```json
{
  "status": "ok",
  "agent": "bankr-agent",
  "version": "1.0.0",
  "uptime": 42,
  "timestamp": "2026-03-13T16:43:00.000Z"
}
```

### `POST /run`
Trigger one full analysis cycle. Returns the complete decision JSON.

```bash
curl -X POST http://localhost:4030/run
```

```json
{
  "success": true,
  "durationMs": 1823,
  "decision": {
    "risks": [
      {
        "severity": "HIGH",
        "serviceId": "0xa1b2...",
        "type": "bad_responses",
        "description": "7 bad responses in 24h — exceeds slash threshold",
        "metrics": { "badResponses": 7, "threshold": 5 }
      }
    ],
    "actions": [
      {
        "priority": 1,
        "action": "FLAG_FOR_SLASH",
        "targetService": "0xa1b2...",
        "reason": "Repeated bad responses exceed slash threshold",
        "humanReviewRequired": true,
        "estimatedImpact": "0.1 ETH slashed (20% of 0.5 ETH stake)"
      }
    ],
    "summary": "Analyzed 4 services. 1 HIGH risk requiring immediate review.",
    "protocolHealth": "DEGRADED",
    "analyzedAt": "2026-03-13T16:43:00.000Z",
    "servicesAnalyzed": 4,
    "highRiskCount": 1,
    "_meta": {
      "modelUsed": "claude-haiku-4.5",
      "mockMode": false
    }
  }
}
```

### `GET /decisions`
Last 10 decisions from the persistent log.

```bash
curl http://localhost:4030/decisions
curl http://localhost:4030/decisions?limit=5
```

### `GET /status`
Agent status including wallet balance and economics info.

```bash
curl http://localhost:4030/status
```

---

## Configuration

| Env Var | Default | Description |
|---|---|---|
| `BANKR_LLM_KEY` | _(none)_ | Bankr LLM API key (`bk_...`). Get at [bankr.bot/api](https://bankr.bot/api). If unset: mock mode. |
| `BANKR_LLM_MODEL` | `claude-haiku-4.5` | Model to use. Options: `claude-haiku-4.5`, `claude-sonnet-4.6`, `claude-opus-4.6`, `gemini-3-flash`, `gpt-5-mini` |
| `BASE_RPC_URL` | `https://mainnet.base.org` | Base mainnet RPC URL |
| `AUTO_RUN_MINUTES` | `0` | If >0, auto-trigger analysis every N minutes |
| `PORT` | `4030` | HTTP server port |

---

## Supported Models (via Bankr LLM Gateway)

| Model | Speed | Cost | Best For |
|---|---|---|---|
| `claude-haiku-4.5` | Fast | Low | Default — good enough for structured analysis |
| `claude-sonnet-4.6` | Balanced | Medium | Complex multi-service analysis |
| `claude-opus-4.6` | Slow | High | Deep reasoning on edge cases |
| `gemini-3-flash` | Very fast | Low | High-frequency monitoring |
| `gpt-5-mini` | Fast | Low | Alternative provider |

---

## Onchain Integration

**ServiceRegistry**: `0xc6922DD8681B3d57A2955a5951E649EF38Ea1192`  
**Network**: Base Mainnet (chainId 8453)

The agent reads:
- Total service count
- Per-service: stake, reputation score (0-100), bad response count, active status
- Recent `ServiceRegistered`, `ServiceSlashed`, `ReputationUpdated` events

If onchain reads fail (RPC issue, ABI mismatch), the agent gracefully falls back to realistic mock data so the decision loop keeps running.

---

## Decision Log Format

Decisions are stored in `decisions.log` as JSONL (one JSON object per line):

```jsonl
{"risks":[...],"actions":[...],"summary":"...","_meta":{"startedAt":"...","completedAt":"...","modelUsed":"claude-haiku-4.5","mockMode":false}}
```

---

## Why Bankr LLM Gateway?

- **Single API** for 20+ models (Claude, Gemini, GPT, Kimi, Qwen)
- **Pay with crypto** — USDC, ETH, BNKR on Base
- **OpenAI-compatible** — swap in with one env var
- **Self-funded from protocol fees** — the agent earns its own inference budget
- **High availability** — automatic failover between Vertex AI and OpenRouter

---

## Hackathon Context

Built for **The Synthesis** (March 13–22, 2026) — Bankr bounty.

Category: **Agents that pay** — scoped spending, onchain settlement, auditable history.

Key thesis: *An agent that can earn its own inference budget is fundamentally more autonomous than one that requires human top-ups.*

---

## License

MIT
