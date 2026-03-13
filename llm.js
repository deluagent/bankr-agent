/**
 * llm.js — Bankr LLM Gateway client
 *
 * OpenAI-compatible API via https://llm.bankr.bot
 * Auth: X-API-Key header with BANKR_LLM_KEY env var
 *
 * Docs: https://docs.bankr.bot/llm-gateway/overview
 */

const BANKR_LLM_BASE = 'https://llm.bankr.bot';
const DEFAULT_MODEL = 'claude-haiku-4.5';

/**
 * Check if we have a real API key configured
 */
export function hasApiKey() {
  return !!process.env.BANKR_LLM_KEY;
}

/**
 * Get the configured model name
 */
export function getModel() {
  return process.env.BANKR_LLM_MODEL || DEFAULT_MODEL;
}

/**
 * Call the Bankr LLM Gateway (OpenAI-compatible format)
 * Falls back to mock mode if no API key is set.
 *
 * @param {Array<{role: string, content: string}>} messages
 * @param {object} options
 * @param {string} [options.model]
 * @param {number} [options.max_tokens]
 * @param {number} [options.temperature]
 * @returns {Promise<string>} The assistant's reply text
 */
export async function callLLM(messages, options = {}) {
  const apiKey = process.env.BANKR_LLM_KEY;

  if (!apiKey) {
    console.warn('[llm] No BANKR_LLM_KEY set — running in mock mode');
    return mockLLMResponse(messages);
  }

  const model = options.model || getModel();
  const body = {
    model,
    messages,
    max_tokens: options.max_tokens ?? 2048,
    temperature: options.temperature ?? 0.3,
  };

  const res = await fetch(`${BANKR_LLM_BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`Bankr LLM Gateway error ${res.status}: ${err}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Unexpected LLM response shape: ' + JSON.stringify(data));

  return content;
}

/**
 * Mock LLM response — realistic-looking JSON for demo/dev without API key.
 * Generates plausible risk analysis output.
 */
function mockLLMResponse(messages) {
  // Extract any service data from user message for context-aware mock
  const userMsg = messages.find((m) => m.role === 'user')?.content ?? '';
  const serviceCount = (userMsg.match(/"serviceId"/g) || []).length || 4;

  const mock = {
    risks: [
      {
        severity: 'HIGH',
        serviceId: '0xd3ad...beef',
        type: 'reputation_drop',
        description: 'Service reputation score fell 34% in 24h — 7 bad responses recorded',
        badResponses: 7,
        reputationScore: 42,
        stakeAtRisk: '0.5 ETH',
      },
      {
        severity: 'MEDIUM',
        serviceId: '0xca11...ab1e',
        type: 'low_stake',
        description: 'Stake below minimum threshold — service may be under-collateralized',
        reputationScore: 71,
        stake: '0.02 ETH',
        minimumRequired: '0.05 ETH',
      },
      {
        severity: 'LOW',
        serviceId: '0xbeef...cafe',
        type: 'inactivity',
        description: 'Service has not responded to any jobs in the last 6 hours',
        lastActivity: '6h ago',
        reputationScore: 85,
      },
    ],
    actions: [
      {
        priority: 1,
        action: 'FLAG_FOR_SLASH',
        targetService: '0xd3ad...beef',
        reason: 'Repeated bad responses exceed slash threshold (>5 in 24h)',
        humanReviewRequired: true,
        estimatedSlash: '0.1 ETH (20% of stake)',
      },
      {
        priority: 2,
        action: 'NOTIFY_OPERATOR',
        targetService: '0xca11...ab1e',
        reason: 'Stake top-up required within 48h to remain in registry',
        humanReviewRequired: false,
        message: 'Service stake below minimum. Top up to 0.05 ETH to avoid deregistration.',
      },
      {
        priority: 3,
        action: 'MONITOR_CLOSELY',
        targetService: '0xbeef...cafe',
        reason: 'Inactivity may indicate service degradation',
        humanReviewRequired: false,
      },
    ],
    summary: `Analyzed ${serviceCount} active services on ServiceRegistry. Found 1 HIGH severity risk requiring immediate slash review, 1 MEDIUM requiring operator action, and 1 LOW risk under observation. Protocol health: moderate. Recommend human review of slash proposal before execution.`,
    analyzedAt: new Date().toISOString(),
    modelUsed: '(mock-mode)',
    mockMode: true,
  };

  return JSON.stringify(mock, null, 2);
}
