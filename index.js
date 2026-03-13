/**
 * index.js — Bankr Agent: self-sustaining onchain intelligence
 *
 * HTTP server (port 4030) + autonomous decision loop
 *
 * Routes:
 *   GET  /health     — liveness check
 *   POST /run        — trigger one analysis cycle
 *   GET  /decisions  — last 10 decisions
 *   GET  /status     — agent status + wallet info
 */

import http from 'http';
import { readRegistryState } from './onchain.js';
import { runDecisionCycle, readRecentDecisions } from './decisions.js';
import { hasApiKey, getModel } from './llm.js';

const PORT = process.env.PORT || 4030;

// Agent state
let lastRunAt = null;
let lastDecision = null;
let isRunning = false;
let runCount = 0;

// ─── HTTP Server ──────────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // CORS headers (helpful for dashboard UIs)
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (url.pathname === '/health' && req.method === 'GET') {
      return respond(res, 200, {
        status: 'ok',
        agent: 'bankr-agent',
        version: '1.0.0',
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === '/run' && req.method === 'POST') {
      if (isRunning) {
        return respond(res, 409, {
          error: 'cycle_in_progress',
          message: 'An analysis cycle is already running. Try again shortly.',
        });
      }
      return handleRun(res);
    }

    if (url.pathname === '/decisions' && req.method === 'GET') {
      const n = parseInt(url.searchParams.get('limit') || '10', 10);
      const decisions = await readRecentDecisions(Math.min(n, 50));
      return respond(res, 200, {
        count: decisions.length,
        decisions,
      });
    }

    if (url.pathname === '/status' && req.method === 'GET') {
      return respond(res, 200, await buildStatus());
    }

    respond(res, 404, { error: 'not_found', path: url.pathname });
  } catch (err) {
    console.error('[server] Unhandled error:', err);
    respond(res, 500, { error: 'internal_error', message: err.message });
  }
});

// ─── Route handlers ───────────────────────────────────────────────────────────

async function handleRun(res) {
  isRunning = true;
  const startedAt = Date.now();
  console.log('[agent] Starting analysis cycle...');

  try {
    // 1. Observe — read onchain state
    console.log('[agent] Reading ServiceRegistry state...');
    const registryState = await readRegistryState();
    console.log(
      `[agent] Registry: ${registryState.serviceCount ?? '?'} services, block ${registryState.blockNumber}`
    );

    // 2. Analyze + Decide — call LLM
    console.log(`[agent] Calling Bankr LLM Gateway (${getModel()})...`);
    const decision = await runDecisionCycle(registryState);

    // 3. Update state
    lastRunAt = new Date().toISOString();
    lastDecision = decision;
    runCount++;

    const durationMs = Date.now() - startedAt;
    console.log(`[agent] Cycle complete in ${durationMs}ms — ${decision.highRiskCount ?? 0} HIGH risks found`);

    // Log any actions flagged for human review
    const reviewItems = (decision.actions || []).filter((a) => a.humanReviewRequired);
    if (reviewItems.length > 0) {
      console.log(`[agent] ⚠️  ${reviewItems.length} action(s) require human review`);
    }

    respond(res, 200, {
      success: true,
      durationMs,
      decision,
    });
  } catch (err) {
    console.error('[agent] Cycle failed:', err.message);
    respond(res, 500, {
      success: false,
      error: err.message,
      durationMs: Date.now() - startedAt,
    });
  } finally {
    isRunning = false;
  }
}

async function buildStatus() {
  let walletBalance = null;
  let walletError = null;

  // Try to read wallet balance from Bankr CLI
  try {
    const { execSync } = await import('child_process');
    const output = execSync(`${process.env.HOME}/.local/bin/bankr llm credits 2>&1`, {
      timeout: 5000,
      encoding: 'utf8',
    });
    walletBalance = output.trim();
  } catch {
    walletError = 'bankr CLI unavailable';
  }

  return {
    agent: 'bankr-agent',
    version: '1.0.0',
    uptime: Math.floor(process.uptime()),
    contractAddress: '0xc6922DD8681B3d57A2955a5951E649EF38Ea1192',
    network: 'base-mainnet',
    llm: {
      model: getModel(),
      gatewayUrl: 'https://llm.bankr.bot',
      hasApiKey: hasApiKey(),
      mockMode: !hasApiKey(),
    },
    lastRunAt,
    runCount,
    isRunning,
    bankrWallet: {
      address: process.env.BANKR_WALLET || '0xed2ceca9de162c4f2337d7c1ab44ee9c427709da',
      balance: walletBalance,
      error: walletError,
    },
    economics: {
      fundingSource: 'ServiceRegistry fees + AgentCommerceHub commissions',
      registrationFee: '5% of service stake',
      slashFee: '20% of bad service stake',
      tradingCommission: '1% of completed jobs',
      description:
        'Protocol fees flow to treasury → fund Bankr LLM credits → power AI inference → protect the protocol',
    },
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function respond(res, status, body) {
  res.writeHead(status);
  res.end(JSON.stringify(body, null, 2));
}

// ─── Auto-loop (optional) ─────────────────────────────────────────────────────

const AUTO_RUN_INTERVAL = parseInt(process.env.AUTO_RUN_MINUTES || '0', 10);

if (AUTO_RUN_INTERVAL > 0) {
  const intervalMs = AUTO_RUN_INTERVAL * 60 * 1000;
  console.log(`[agent] Auto-loop enabled: every ${AUTO_RUN_INTERVAL} minutes`);
  setInterval(async () => {
    if (isRunning) return;
    console.log('[agent] Auto-loop triggering analysis cycle...');
    try {
      const state = await readRegistryState();
      const decision = await runDecisionCycle(state);
      lastRunAt = new Date().toISOString();
      lastDecision = decision;
      runCount++;
    } catch (err) {
      console.error('[agent] Auto-loop error:', err.message);
    }
  }, intervalMs);
}

// ─── Start ────────────────────────────────────────────────────────────────────

server.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════╗
║           🤖 Bankr Agent — Onchain Intelligence          ║
╠══════════════════════════════════════════════════════════╣
║  Port:     ${PORT}                                          ║
║  Model:    ${getModel().padEnd(44)}║
║  Mode:     ${(hasApiKey() ? 'LIVE (Bankr LLM Gateway)' : 'MOCK (no API key set)').padEnd(44)}║
║  Contract: 0xc6922DD8681B3d57A2955a5951E649EF38Ea1192   ║
║  Network:  Base Mainnet                                  ║
╠══════════════════════════════════════════════════════════╣
║  GET  /health     — liveness                             ║
║  POST /run        — trigger analysis                     ║
║  GET  /decisions  — last 10 decisions                    ║
║  GET  /status     — agent status                         ║
╠══════════════════════════════════════════════════════════╣
║  Set BANKR_LLM_KEY=bk_... to enable live LLM calls      ║
╚══════════════════════════════════════════════════════════╝
`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[agent] SIGTERM received — shutting down');
  server.close(() => process.exit(0));
});

process.on('SIGINT', () => {
  console.log('[agent] SIGINT received — shutting down');
  server.close(() => process.exit(0));
});
