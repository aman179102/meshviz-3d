import type {
  ClusterPreset,
  ClusterStats,
  NodeKind,
  NodeStatus,
  ServiceEdge,
  ServiceNode,
} from '../types.ts';

const VALID_NODE_KINDS: ReadonlySet<NodeKind> = new Set([
  'gateway',
  'service',
  'database',
  'queue',
  'ai',
  'cache',
]);

const VALID_NODE_STATUSES: ReadonlySet<NodeStatus> = new Set([
  'healthy',
  'degraded',
  'critical',
]);

function clonePreset(preset: ClusterPreset): ClusterPreset {
  return {
    ...preset,
    nodes: preset.nodes.map((node) => ({
      ...node,
      position: node.position ? ([...node.position] as [number, number, number]) : undefined,
    })),
    edges: preset.edges.map((edge) => ({ ...edge })),
  };
}

export function parseTopologyJson(raw: string): ClusterPreset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax';
    throw new Error(`Invalid topology JSON: ${message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Topology JSON must be a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;

  if (!Array.isArray(obj.nodes) || obj.nodes.length === 0) {
    throw new Error('Topology JSON must include a non-empty "nodes" array.');
  }

  if (!Array.isArray(obj.edges)) {
    throw new Error('Topology JSON must include an "edges" array.');
  }

  const nodeIds = new Set<string>();
  const nodes: ServiceNode[] = obj.nodes.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Node at index ${idx} must be an object.`);
    }
    const n = item as Record<string, unknown>;

    if (typeof n.id !== 'string' || n.id.trim().length === 0) {
      throw new Error(`Node at index ${idx} is missing a valid string "id".`);
    }
    if (nodeIds.has(n.id)) {
      throw new Error(`Duplicate node id "${n.id}".`);
    }
    nodeIds.add(n.id);

    if (typeof n.name !== 'string' || n.name.trim().length === 0) {
      throw new Error(`Node "${n.id}" is missing a valid string "name".`);
    }

    if (typeof n.kind !== 'string' || !VALID_NODE_KINDS.has(n.kind as NodeKind)) {
      throw new Error(
        `Node "${n.id}" has invalid "kind" (${String(n.kind)}). Expected one of: ${Array.from(VALID_NODE_KINDS).join(', ')}.`,
      );
    }

    const status: NodeStatus =
      n.status === undefined ? 'healthy' : (n.status as NodeStatus);
    if (!VALID_NODE_STATUSES.has(status)) {
      throw new Error(
        `Node "${n.id}" has invalid "status" (${String(n.status)}). Expected one of: healthy, degraded, critical.`,
      );
    }

    if (typeof n.rps !== 'number' || !Number.isFinite(n.rps) || n.rps < 0) {
      throw new Error(`Node "${n.id}" must have a non-negative finite number "rps".`);
    }

    if (
      typeof n.latencyMs !== 'number' ||
      !Number.isFinite(n.latencyMs) ||
      n.latencyMs < 0
    ) {
      throw new Error(`Node "${n.id}" must have a non-negative finite number "latencyMs".`);
    }

    if (
      typeof n.errorRate !== 'number' ||
      !Number.isFinite(n.errorRate) ||
      n.errorRate < 0 ||
      n.errorRate > 100
    ) {
      throw new Error(
        `Node "${n.id}" must have a finite number "errorRate" between 0 and 100.`,
      );
    }

    let position: [number, number, number] | undefined;
    if (n.position !== undefined) {
      if (
        !Array.isArray(n.position) ||
        n.position.length !== 3 ||
        n.position.some((v) => typeof v !== 'number' || !Number.isFinite(v))
      ) {
        throw new Error(`Node "${n.id}" has invalid "position"; expected [x, y, z].`);
      }
      position = [n.position[0], n.position[1], n.position[2]];
    }

    return {
      id: n.id.trim(),
      name: n.name.trim(),
      kind: n.kind as NodeKind,
      status,
      rps: n.rps,
      latencyMs: n.latencyMs,
      errorRate: n.errorRate,
      position,
      region: typeof n.region === 'string' ? n.region : undefined,
      replicas: typeof n.replicas === 'number' ? n.replicas : undefined,
      description: typeof n.description === 'string' ? n.description : undefined,
    };
  });

  const edges: ServiceEdge[] = obj.edges.map((item, idx) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Edge at index ${idx} must be an object.`);
    }
    const e = item as Record<string, unknown>;

    if (typeof e.source !== 'string' || !nodeIds.has(e.source)) {
      throw new Error(
        `Edge at index ${idx} references unknown source node "${String(e.source)}".`,
      );
    }
    if (typeof e.target !== 'string' || !nodeIds.has(e.target)) {
      throw new Error(
        `Edge at index ${idx} references unknown target node "${String(e.target)}".`,
      );
    }

    const rps = e.rps === undefined ? 1000 : e.rps;
    if (typeof rps !== 'number' || !Number.isFinite(rps) || rps < 0) {
      throw new Error(`Edge at index ${idx} must have a non-negative finite number "rps".`);
    }

    return {
      id: typeof e.id === 'string' ? e.id : `edge-${e.source}-${e.target}-${idx}`,
      source: e.source,
      target: e.target,
      rps,
      latencyMs:
        typeof e.latencyMs === 'number' && Number.isFinite(e.latencyMs)
          ? e.latencyMs
          : undefined,
      protocol: typeof e.protocol === 'string' ? e.protocol : undefined,
    };
  });

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim()
        : 'custom-topology',
    name:
      typeof obj.name === 'string' && obj.name.trim().length > 0
        ? obj.name.trim()
        : 'Custom Topology',
    description:
      typeof obj.description === 'string'
        ? obj.description
        : 'User-imported custom microservice topology.',
    nodes,
    edges,
  };
}

export function computeClusterStats(preset: ClusterPreset): ClusterStats {
  const activeNodes = preset.nodes.length;
  if (activeNodes === 0) {
    return {
      activeNodes: 0,
      healthyNodes: 0,
      degradedNodes: 0,
      criticalNodes: 0,
      totalRps: 0,
      avgLatencyMs: 0,
      avgErrorRate: 0,
      healthPercent: 100,
    };
  }

  let healthyNodes = 0;
  let degradedNodes = 0;
  let criticalNodes = 0;
  let totalRps = 0;
  let totalLatency = 0;
  let totalErrorRate = 0;

  for (const node of preset.nodes) {
    if (node.status === 'healthy') healthyNodes += 1;
    else if (node.status === 'degraded') degradedNodes += 1;
    else criticalNodes += 1;

    totalRps += node.rps;
    totalLatency += node.latencyMs;
    totalErrorRate += node.errorRate;
  }

  const healthPercent = Number(
    (((healthyNodes * 100 + degradedNodes * 50) / activeNodes)).toFixed(1),
  );

  return {
    activeNodes,
    healthyNodes,
    degradedNodes,
    criticalNodes,
    totalRps: Math.round(totalRps),
    avgLatencyMs: Number((totalLatency / activeNodes).toFixed(1)),
    avgErrorRate: Number((totalErrorRate / activeNodes).toFixed(2)),
    healthPercent,
  };
}

export function injectFault(
  preset: ClusterPreset,
  nodeId?: string,
): ClusterPreset {
  const next = clonePreset(preset);
  if (next.nodes.length === 0) return next;

  let target =
    nodeId !== undefined
      ? next.nodes.find((n) => n.id === nodeId)
      : undefined;

  if (!target) {
    target =
      next.nodes.find((n) => n.status === 'healthy') ??
      next.nodes.find((n) => n.status === 'degraded') ??
      next.nodes[0];
  }

  target.status = 'critical';
  target.latencyMs = Math.round(target.latencyMs * 4.5 + 140);
  target.errorRate = Math.min(100, Number((target.errorRate + 14.5).toFixed(2)));

  for (const edge of next.edges) {
    if (edge.source === target.id || edge.target === target.id) {
      edge.latencyMs = Math.round((edge.latencyMs ?? 10) * 3.2 + 45);
    }
  }

  return next;
}

export function simulateTrafficSpike(preset: ClusterPreset): ClusterPreset {
  const next = clonePreset(preset);

  for (const node of next.nodes) {
    node.rps = Math.round(node.rps * 2.1);
    node.latencyMs = Math.round(node.latencyMs * 1.45 + 6);
    node.errorRate = Math.min(
      100,
      Number((node.errorRate * 1.4 + 0.35).toFixed(2)),
    );

    if (
      node.status === 'healthy' &&
      (node.latencyMs >= 45 || node.errorRate >= 0.8 || node.rps >= 25000)
    ) {
      node.status = 'degraded';
    }
  }

  for (const edge of next.edges) {
    edge.rps = Math.round(edge.rps * 2.1);
    if (edge.latencyMs !== undefined) {
      edge.latencyMs = Math.round(edge.latencyMs * 1.35 + 2);
    }
  }

  return next;
}
