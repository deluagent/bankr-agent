/**
 * decisions.js — Structured decision engine
 *
 * Builds prompts for the LLM, parses JSON responses,
 * and writes structured decision logs.
 */

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { callLLM, getModel, hasApiKey } from './llm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_FILE = path.join(__dirname, 'decisions.log');
const MAX_LOG_ENTRIES = 1000;

/**
 * System prompt — enforces structured JSON output from the LLM
 */
const SYSTEM_PROMPT = `You are an autonomous onchain protocol risk manager for ServiceRegistry on Base mainnet.

You receive the current state of all registered services including:
- Reputation scores (0-100)
- Stake amounts in ETH
- Bad response counts
- Active/inactive status

Your job is to analyze risks and recommend protocol actions.

CRITICAL: You MUST respond with ONLY valid JSON. No markdown, no explanation, no code blocks.
The JSON must match this exact schema:

{
  "risks": [
    {
      "severity": "HIGH|MEDIUM|LOW",
      "serviceId": "0x...",
      "type": "reputation_drop|low_stake|inactivity|bad_responses|sybil_risk",
      "description": "string",
      "metrics": {}
    }
  ],
  "actions": [
    {
      "priority": 1,
      "action": "FLAG_FOR_SLASH|NOTIFY_OPERATOR|MONITOR_CLOSELY|DEREGISTER|INCREASE_STAKE_REQUIREMENT",
      "targetService": "0x...",
      "reason": "string",
      "humanReviewRequired": true|false,
      "estimatedImpact": "string"
    }
  ],
  "summary": "string",
  "protocolHealth": "HEALTHY|DEGRADED|AT_RISK|CRITICAL",
  "analyzedAt": "ISO timestamp",
  "servicesAnalyzed": number,
  "highRiskCount": number
}

Slash threshold: >5 bad responses in 24h = FLAG_FOR_SLASH.
Low stake threshold: <0.05 ETH = NOTIFY_OPERATOR.
Reputation drop: score <50 = HIGH risk.
Inactive service: no recent activity = MONITOR_CLOSELY.`;

/**
 * Build the user message for the LLM from registry state
 */
function buildUserMessage(registryState) {
  const { services, serviceCount, blockNumber, fetchedAt, fallbackMode, recentEvents } =
    registryState;

  const servicesSummary = services.map((s) => ({
    serviceId: s.serviceId?.slice(0, 18) + '...',
    provider: s.provider?.slice(0, 10) + '...',
    stakeEth: s.stakeEth,
    reputationScore: s.reputationScore,
    badResponses: s.badResponses,
    active: s.active,
    dataSource: s.dataSource,
  }));

  return `Analyze the current ServiceRegistry state on Base mainnet:

Contract: 0xc6922DD8681B3d57A2955a5951E649EF38Ea1192
Block: ${blockNumber}
Fetched: ${fetchedAt}
Total services registered: ${serviceCount ?? 'unknown'}
Data mode: ${fallbackMode ? 'FALLBACK (mock)' : 'LIVE ONCHAIN'}
Recent registrations (24h): ${recentEvents?.length ?? 0}

Active services to analyze:
${JSON.stringify(servicesSummary, null, 2)}

Thresholds:
- Slash: >5 bad responses
- Low stake warning: <0.05 ETH  
- High risk reputation: score <50
- Inactive: no response in 6+ hours

Output your risk analysis and recommended actions as JSON.`;
}

/**
 * Parse LLM JSON response — strips any accidental markdown fencing
 */
function parseDecision(rawResponse) {
  let text = rawResponse.trim();

  // Strip markdown code blocks if present
  text = text.replace(/^```(?:json)?\n?/i, '').replace(/\n?```$/i, '');

  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`Failed to parse LLM response as JSON: ${err.message}\n\nRaw: ${text.slice(0, 500)}`);
  }
}

/**
 * Run one full decision cycle:
 * 1. Build prompt from registry state
 * 2. Call LLM
 * 3. Parse JSON response
 * 4. Log decision
 * 5. Return result
 */
export async function runDecisionCycle(registryState) {
  const startedAt = new Date().toISOString();
  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: buildUserMessage(registryState) },
  ];

  let rawResponse;
  let decision;

  try {
    rawResponse = await callLLM(messages, {
      max_tokens: 2048,
      temperature: 0.2, // Low temp for structured output
    });

    decision = parseDecision(rawResponse);
  } catch (err) {
    // Log error decision
    const errorDecision = {
      error: err.message,
      rawResponse: rawResponse?.slice(0, 500),
      startedAt,
      completedAt: new Date().toISOString(),
      registrySnapshot: {
        serviceCount: registryState.serviceCount,
        blockNumber: registryState.blockNumber,
        fallbackMode: registryState.fallbackMode,
      },
    };
    await appendLog(errorDecision);
    throw err;
  }

  // Enrich decision with metadata
  const enriched = {
    ...decision,
    _meta: {
      startedAt,
      completedAt: new Date().toISOString(),
      modelUsed: getModel(),
      mockMode: !hasApiKey(),
      registrySnapshot: {
        serviceCount: registryState.serviceCount,
        blockNumber: registryState.blockNumber,
        fallbackMode: registryState.fallbackMode,
        servicesRead: registryState.services.length,
      },
    },
  };

  await appendLog(enriched);
  return enriched;
}

/**
 * Append a decision to the log file (JSONL format)
 */
async function appendLog(entry) {
  const line = JSON.stringify(entry) + '\n';
  await fs.appendFile(LOG_FILE, line, 'utf8');
}

/**
 * Read last N decisions from log
 */
export async function readRecentDecisions(n = 10) {
  try {
    const content = await fs.readFile(LOG_FILE, 'utf8');
    const lines = content.trim().split('\n').filter(Boolean);
    const recent = lines.slice(-n);
    return recent.map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { parseError: true, raw: line.slice(0, 200) };
      }
    });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}
