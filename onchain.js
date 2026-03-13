/**
 * onchain.js — Read ServiceRegistry state from Base mainnet via viem
 *
 * ServiceRegistry: 0xc6922DD8681B3d57A2955a5951E649EF38Ea1192
 * Network: Base mainnet (chainId 8453)
 */

import { createPublicClient, http, formatEther } from 'viem';
import { base } from 'viem/chains';

const SERVICE_REGISTRY_ADDRESS = '0xc6922DD8681B3d57A2955a5951E649EF38Ea1192';

// Minimal ABI — covers read functions for ServiceRegistry
// We use a broad ABI + graceful fallback for unknown function signatures
const SERVICE_REGISTRY_ABI = [
  // Service enumeration
  {
    name: 'serviceCount',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256', name: '' }],
  },
  {
    name: 'getServiceCount',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256', name: '' }],
  },
  // Service by index
  {
    name: 'serviceIds',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ type: 'uint256', name: 'index' }],
    outputs: [{ type: 'bytes32', name: '' }],
  },
  {
    name: 'getServiceAtIndex',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ type: 'uint256', name: 'index' }],
    outputs: [{ type: 'address', name: '' }],
  },
  // Service info
  {
    name: 'getService',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ type: 'bytes32', name: 'serviceId' }],
    outputs: [
      {
        type: 'tuple',
        name: 'service',
        components: [
          { type: 'address', name: 'provider' },
          { type: 'uint256', name: 'stake' },
          { type: 'uint256', name: 'reputation' },
          { type: 'uint256', name: 'badResponses' },
          { type: 'bool', name: 'active' },
          { type: 'uint256', name: 'registeredAt' },
        ],
      },
    ],
  },
  {
    name: 'services',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ type: 'bytes32', name: 'serviceId' }],
    outputs: [
      { type: 'address', name: 'provider' },
      { type: 'uint256', name: 'stake' },
      { type: 'uint256', name: 'reputation' },
      { type: 'uint256', name: 'badResponses' },
      { type: 'bool', name: 'active' },
      { type: 'uint256', name: 'registeredAt' },
    ],
  },
  // Reputation
  {
    name: 'getReputation',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ type: 'address', name: 'provider' }],
    outputs: [{ type: 'uint256', name: '' }],
  },
  {
    name: 'getStake',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ type: 'address', name: 'provider' }],
    outputs: [{ type: 'uint256', name: '' }],
  },
  // Events for log scanning
  {
    name: 'ServiceRegistered',
    type: 'event',
    inputs: [
      { type: 'bytes32', name: 'serviceId', indexed: true },
      { type: 'address', name: 'provider', indexed: true },
      { type: 'uint256', name: 'stake', indexed: false },
    ],
  },
  {
    name: 'ServiceSlashed',
    type: 'event',
    inputs: [
      { type: 'bytes32', name: 'serviceId', indexed: true },
      { type: 'address', name: 'provider', indexed: true },
      { type: 'uint256', name: 'amount', indexed: false },
    ],
  },
  {
    name: 'ReputationUpdated',
    type: 'event',
    inputs: [
      { type: 'bytes32', name: 'serviceId', indexed: true },
      { type: 'uint256', name: 'oldScore', indexed: false },
      { type: 'uint256', name: 'newScore', indexed: false },
    ],
  },
];

let client = null;

function getClient() {
  if (!client) {
    const rpcUrl = process.env.BASE_RPC_URL || 'https://mainnet.base.org';
    client = createPublicClient({
      chain: base,
      transport: http(rpcUrl),
    });
  }
  return client;
}

/**
 * Try to read the number of registered services
 */
async function readServiceCount(c) {
  // Try multiple possible function names
  for (const fnName of ['serviceCount', 'getServiceCount']) {
    try {
      const count = await c.readContract({
        address: SERVICE_REGISTRY_ADDRESS,
        abi: SERVICE_REGISTRY_ABI,
        functionName: fnName,
      });
      return Number(count);
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Read recent ServiceRegistered events to get known service IDs
 */
async function readRecentServiceEvents(c) {
  try {
    const blockNumber = await c.getBlockNumber();
    const fromBlock = blockNumber - 2000n; // ~1 hour on Base (~1 block/2s)

    const logs = await c.getLogs({
      address: SERVICE_REGISTRY_ADDRESS,
      event: {
        name: 'ServiceRegistered',
        type: 'event',
        inputs: [
          { type: 'bytes32', name: 'serviceId', indexed: true },
          { type: 'address', name: 'provider', indexed: true },
          { type: 'uint256', name: 'stake', indexed: false },
        ],
      },
      fromBlock,
      toBlock: 'latest',
    });

    return logs.map((log) => ({
      serviceId: log.args.serviceId,
      provider: log.args.provider,
      stake: log.args.stake,
      blockNumber: log.blockNumber,
      txHash: log.transactionHash,
    }));
  } catch (err) {
    console.warn('[onchain] Could not read ServiceRegistered events:', err.message);
    return [];
  }
}

/**
 * Try to read service details for a given serviceId
 */
async function readServiceDetails(c, serviceId) {
  for (const fnName of ['getService', 'services']) {
    try {
      const result = await c.readContract({
        address: SERVICE_REGISTRY_ADDRESS,
        abi: SERVICE_REGISTRY_ABI,
        functionName: fnName,
        args: [serviceId],
      });

      // Normalize output (could be tuple or separate fields)
      if (typeof result === 'object' && result !== null) {
        if (Array.isArray(result)) {
          return {
            provider: result[0],
            stake: result[1],
            reputation: result[2],
            badResponses: result[3],
            active: result[4],
            registeredAt: result[5],
          };
        }
        return result;
      }
    } catch {
      // try next
    }
  }
  return null;
}

/**
 * Read full ServiceRegistry state.
 * Returns an object suitable for passing to the LLM.
 * Gracefully falls back to mock data if onchain reads fail.
 */
export async function readRegistryState() {
  const c = getClient();
  const result = {
    contractAddress: SERVICE_REGISTRY_ADDRESS,
    network: 'base-mainnet',
    fetchedAt: new Date().toISOString(),
    blockNumber: null,
    serviceCount: null,
    services: [],
    recentEvents: [],
    fallbackMode: false,
    error: null,
  };

  try {
    // Get current block
    result.blockNumber = String(await c.getBlockNumber());

    // Try to get service count
    result.serviceCount = await readServiceCount(c);

    // Read recent registration events
    const events = await readRecentServiceEvents(c);
    result.recentEvents = events.slice(0, 20).map((e) => ({
      serviceId: e.serviceId,
      provider: e.provider,
      stakeEth: formatEther(e.stake || 0n),
      blockNumber: String(e.blockNumber),
      txHash: e.txHash,
    }));

    // Attempt to read details for each service from events
    const seen = new Set();
    for (const ev of events.slice(0, 10)) {
      if (!ev.serviceId || seen.has(ev.serviceId)) continue;
      seen.add(ev.serviceId);

      const details = await readServiceDetails(c, ev.serviceId);
      if (details) {
        result.services.push({
          serviceId: ev.serviceId,
          provider: details.provider || ev.provider,
          stakeEth: formatEther(details.stake || ev.stake || 0n),
          reputationScore: Number(details.reputation || 0),
          badResponses: Number(details.badResponses || 0),
          active: details.active ?? true,
          registeredAt: Number(details.registeredAt || 0),
        });
      } else {
        // Use event data only
        result.services.push({
          serviceId: ev.serviceId,
          provider: ev.provider,
          stakeEth: formatEther(ev.stake || 0n),
          reputationScore: null,
          badResponses: null,
          active: null,
          registeredAt: null,
          dataSource: 'event-only',
        });
      }
    }

    // If we got a service count but no events, try reading by index
    if (result.services.length === 0 && result.serviceCount && result.serviceCount > 0) {
      console.log(`[onchain] Trying index-based read for ${result.serviceCount} services...`);
      const limit = Math.min(result.serviceCount, 10);
      for (let i = 0; i < limit; i++) {
        try {
          const serviceId = await c.readContract({
            address: SERVICE_REGISTRY_ADDRESS,
            abi: SERVICE_REGISTRY_ABI,
            functionName: 'serviceIds',
            args: [BigInt(i)],
          });
          if (serviceId) {
            const details = await readServiceDetails(c, serviceId);
            result.services.push({
              serviceId,
              provider: details?.provider || null,
              stakeEth: details?.stake ? formatEther(details.stake) : null,
              reputationScore: details?.reputation ? Number(details.reputation) : null,
              badResponses: details?.badResponses ? Number(details.badResponses) : null,
              active: details?.active ?? null,
              registeredAt: details?.registeredAt ? Number(details.registeredAt) : null,
              dataSource: details ? 'index-read' : 'index-only',
            });
          }
        } catch {
          // Index read failed for this item — skip
        }
      }
    }

    if (result.services.length === 0 && result.recentEvents.length === 0) {
      console.warn('[onchain] No services readable — using protocol mock data for analysis');
      result.services = generateMockServices();
      result.fallbackMode = true;
    }
  } catch (err) {
    console.error('[onchain] Failed to read registry state:', err.message);
    result.error = err.message;
    result.fallbackMode = true;
    result.services = generateMockServices();
    result.serviceCount = result.services.length;
    result.blockNumber = 'unavailable';
  }

  return result;
}

/**
 * Generate realistic mock service data for testing/demo
 */
function generateMockServices() {
  return [
    {
      serviceId: '0xa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
      provider: '0x1234567890abcdef1234567890abcdef12345678',
      stakeEth: '0.5',
      reputationScore: 42,
      badResponses: 7,
      active: true,
      registeredAt: Math.floor(Date.now() / 1000) - 7 * 86400,
      dataSource: 'mock',
    },
    {
      serviceId: '0xb2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3',
      provider: '0xabcdef1234567890abcdef1234567890abcdef12',
      stakeEth: '0.02',
      reputationScore: 71,
      badResponses: 2,
      active: true,
      registeredAt: Math.floor(Date.now() / 1000) - 3 * 86400,
      dataSource: 'mock',
    },
    {
      serviceId: '0xc3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4',
      provider: '0x9876543210fedcba9876543210fedcba98765432',
      stakeEth: '1.2',
      reputationScore: 95,
      badResponses: 0,
      active: true,
      registeredAt: Math.floor(Date.now() / 1000) - 30 * 86400,
      dataSource: 'mock',
    },
    {
      serviceId: '0xd4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5',
      provider: '0xfedcba9876543210fedcba9876543210fedcba98',
      stakeEth: '0.08',
      reputationScore: 85,
      badResponses: 1,
      active: false,
      registeredAt: Math.floor(Date.now() / 1000) - 14 * 86400,
      dataSource: 'mock',
    },
  ];
}
