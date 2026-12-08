import { describe, expect, it } from 'vitest';
import { PRESETS, getPresetById } from '../src/data/presets.ts';
import {
  computeClusterStats,
  injectFault,
  parseTopologyJson,
  simulateTrafficSpike,
} from '../src/engine/graphUtils.ts';
import {
  CYBER_GRID_FRAGMENT,
  CYBER_GRID_VERTEX,
  NODE_HALO_FRAGMENT,
  NODE_HALO_VERTEX,
  createCyberGridMaterial,
  createNodeHaloMaterial,
} from '../src/shaders/pulseShader.ts';
import type { ClusterPreset, NodeKind, NodeStatus } from '../src/types.ts';

const VALID_KINDS = new Set<NodeKind>([
  'gateway',
  'service',
  'database',
  'queue',
  'ai',
  'cache',
]);
const VALID_STATUSES = new Set<NodeStatus>(['healthy', 'degraded', 'critical']);

describe('PRESETS topology integrity', () => {
  it('defines all 3 expected enterprise presets', () => {
    expect(PRESETS).toHaveLength(3);
    const ids = PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'fintech-payment-mesh',
      'iouring-edge-mesh',
      'k8s-ai-inference',
    ]);

    for (const id of ids) {
      expect(getPresetById(id)?.id).toBe(id);
    }
    expect(getPresetById('non-existent-preset')).toBeUndefined();
  });

  it.each(PRESETS)(
    'preset "$id" has valid nodes, non-empty edges, and valid source/target references',
    (preset) => {
      expect(preset.name.trim().length).toBeGreaterThan(0);
      expect(preset.description.trim().length).toBeGreaterThan(0);
      expect(preset.nodes.length).toBeGreaterThan(0);
      expect(preset.edges.length).toBeGreaterThan(0);

      const nodeIds = new Set<string>();
      for (const node of preset.nodes) {
        expect(node.id.trim().length).toBeGreaterThan(0);
        expect(nodeIds.has(node.id)).toBe(false);
        nodeIds.add(node.id);

        expect(node.name.trim().length).toBeGreaterThan(0);
        expect(VALID_KINDS.has(node.kind)).toBe(true);
        expect(VALID_STATUSES.has(node.status)).toBe(true);
        expect(Number.isFinite(node.rps) && node.rps >= 0).toBe(true);
        expect(Number.isFinite(node.latencyMs) && node.latencyMs >= 0).toBe(true);
        expect(
          Number.isFinite(node.errorRate) && node.errorRate >= 0 && node.errorRate <= 100,
        ).toBe(true);
      }

      for (const edge of preset.edges) {
        expect(nodeIds.has(edge.source)).toBe(true);
        expect(nodeIds.has(edge.target)).toBe(true);
        expect(Number.isFinite(edge.rps) && edge.rps >= 0).toBe(true);
      }
    },
  );
});

describe('parseTopologyJson', () => {
  it('parses a valid topology JSON payload and applies sensible defaults', () => {
    const raw = JSON.stringify({
      id: 'custom-mesh',
      name: 'Custom Mesh',
      nodes: [
        {
          id: 'gw',
          name: 'Edge Gateway',
          kind: 'gateway',
          rps: 5000,
          latencyMs: 8,
          errorRate: 0.05,
          position: [0, 2, 4],
        },
        {
          id: 'db',
          name: 'Primary DB',
          kind: 'database',
          status: 'degraded',
          rps: 2500,
          latencyMs: 32,
          errorRate: 1.2,
        },
      ],
      edges: [{ source: 'gw', target: 'db', protocol: 'gRPC' }],
    });

    const parsed = parseTopologyJson(raw);
    expect(parsed.id).toBe('custom-mesh');
    expect(parsed.name).toBe('Custom Mesh');
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.nodes[0].status).toBe('healthy');
    expect(parsed.nodes[0].position).toEqual([0, 2, 4]);
    expect(parsed.nodes[1].status).toBe('degraded');
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.edges[0].rps).toBe(1000);
    expect(parsed.edges[0].protocol).toBe('gRPC');
  });

  it('rejects malformed JSON syntax', () => {
    expect(() => parseTopologyJson('{ invalid json')).toThrow(/Invalid topology JSON/i);
  });

  it('rejects non-object root values and missing required arrays', () => {
    expect(() => parseTopologyJson('[]')).toThrow(/JSON object/i);
    expect(() => parseTopologyJson(JSON.stringify({ nodes: [], edges: [] }))).toThrow(
      /non-empty "nodes" array/i,
    );
    expect(() =>
      parseTopologyJson(
        JSON.stringify({
          nodes: [
            { id: 'a', name: 'A', kind: 'service', rps: 10, latencyMs: 5, errorRate: 0 },
          ],
        }),
      ),
    ).toThrow(/"edges" array/i);
  });

  it('rejects duplicate node IDs, invalid fields, and dangling edge references', () => {
    const duplicateNodes = JSON.stringify({
      nodes: [
        { id: 'dup', name: 'One', kind: 'service', rps: 10, latencyMs: 5, errorRate: 0 },
        { id: 'dup', name: 'Two', kind: 'service', rps: 10, latencyMs: 5, errorRate: 0 },
      ],
      edges: [],
    });
    expect(() => parseTopologyJson(duplicateNodes)).toThrow(/Duplicate node id/i);

    const invalidKind = JSON.stringify({
      nodes: [
        { id: 'a', name: 'A', kind: 'unknown', rps: 10, latencyMs: 5, errorRate: 0 },
      ],
      edges: [],
    });
    expect(() => parseTopologyJson(invalidKind)).toThrow(/invalid "kind"/i);

    const danglingEdge = JSON.stringify({
      nodes: [
        { id: 'a', name: 'A', kind: 'service', rps: 10, latencyMs: 5, errorRate: 0 },
      ],
      edges: [{ source: 'a', target: 'missing-node', rps: 100 }],
    });
    expect(() => parseTopologyJson(danglingEdge)).toThrow(/unknown target node/i);
  });
});

describe('computeClusterStats, injectFault, and simulateTrafficSpike', () => {
  it('computes accurate cluster stats for healthy, mixed, and empty topologies', () => {
    const fintech = PRESETS[0];
    const healthyStats = computeClusterStats(fintech);
    expect(healthyStats.activeNodes).toBe(fintech.nodes.length);
    expect(healthyStats.healthyNodes).toBe(fintech.nodes.length);
    expect(healthyStats.degradedNodes).toBe(0);
    expect(healthyStats.criticalNodes).toBe(0);
    expect(healthyStats.healthPercent).toBe(100);
    expect(healthyStats.totalRps).toBeGreaterThan(0);

    const emptyCluster: ClusterPreset = {
      id: 'empty',
      name: 'Empty',
      description: 'Empty',
      nodes: [],
      edges: [],
    };
    expect(computeClusterStats(emptyCluster)).toEqual({
      activeNodes: 0,
      healthyNodes: 0,
      degradedNodes: 0,
      criticalNodes: 0,
      totalRps: 0,
      avgLatencyMs: 0,
      avgErrorRate: 0,
      healthPercent: 100,
    });
  });

  it('injectFault mutates a cloned topology without modifying the original preset', () => {
    const original = PRESETS[0];
    const targetId = original.nodes[1].id;
    const originalLatency = original.nodes[1].latencyMs;
    const originalError = original.nodes[1].errorRate;

    const faulted = injectFault(original, targetId);
    expect(original.nodes[1].status).toBe('healthy');
    expect(original.nodes[1].latencyMs).toBe(originalLatency);

    const faultedNode = faulted.nodes.find((n) => n.id === targetId);
    expect(faultedNode).toBeDefined();
    expect(faultedNode?.status).toBe('critical');
    expect(faultedNode!.latencyMs).toBeGreaterThan(originalLatency);
    expect(faultedNode!.errorRate).toBeGreaterThan(originalError);

    const faultedStats = computeClusterStats(faulted);
    expect(faultedStats.criticalNodes).toBe(1);
    expect(faultedStats.healthPercent).toBeLessThan(100);
  });

  it('simulateTrafficSpike scales RPS, increases latency/errorRate, and degrades stressed nodes', () => {
    const original = PRESETS[1];
    const spiked = simulateTrafficSpike(original);

    expect(spiked).not.toBe(original);
    for (let i = 0; i < original.nodes.length; i += 1) {
      expect(spiked.nodes[i].rps).toBe(Math.round(original.nodes[i].rps * 2.1));
      expect(spiked.nodes[i].latencyMs).toBeGreaterThan(original.nodes[i].latencyMs);
      expect(spiked.nodes[i].errorRate).toBeGreaterThan(original.nodes[i].errorRate);
    }

    const spikedStats = computeClusterStats(spiked);
    const originalStats = computeClusterStats(original);
    expect(spikedStats.totalRps).toBeGreaterThan(originalStats.totalRps * 2);
    expect(spikedStats.degradedNodes).toBeGreaterThan(0);
  });
});

describe('GLSL shader source validation', () => {
  it('NODE_HALO_VERTEX contains void main(), gl_Position, and required uniforms', () => {
    expect(NODE_HALO_VERTEX).toContain('void main()');
    expect(NODE_HALO_VERTEX).toContain('gl_Position');
    expect(NODE_HALO_VERTEX).toMatch(/uniform\s+float\s+uTime\s*;/);
    expect(NODE_HALO_VERTEX).toMatch(/uniform\s+float\s+uPulseSpeed\s*;/);
    expect(NODE_HALO_VERTEX).toMatch(/uniform\s+float\s+uRpsFactor\s*;/);
  });

  it('NODE_HALO_FRAGMENT contains void main(), gl_FragColor, and required uniforms', () => {
    expect(NODE_HALO_FRAGMENT).toContain('void main()');
    expect(NODE_HALO_FRAGMENT).toContain('gl_FragColor');
    expect(NODE_HALO_FRAGMENT).toMatch(/uniform\s+float\s+uTime\s*;/);
    expect(NODE_HALO_FRAGMENT).toMatch(/uniform\s+vec3\s+uColor\s*;/);
    expect(NODE_HALO_FRAGMENT).toMatch(/uniform\s+float\s+uPulseSpeed\s*;/);
    expect(NODE_HALO_FRAGMENT).toMatch(/uniform\s+float\s+uGlowIntensity\s*;/);
    expect(NODE_HALO_FRAGMENT).toMatch(/uniform\s+float\s+uErrorRate\s*;/);
    expect(NODE_HALO_FRAGMENT).toMatch(/uniform\s+float\s+uRpsFactor\s*;/);
  });

  it('CYBER_GRID_VERTEX and CYBER_GRID_FRAGMENT contain void main(), outputs, and required uniforms', () => {
    expect(CYBER_GRID_VERTEX).toContain('void main()');
    expect(CYBER_GRID_VERTEX).toContain('gl_Position');

    expect(CYBER_GRID_FRAGMENT).toContain('void main()');
    expect(CYBER_GRID_FRAGMENT).toContain('gl_FragColor');
    expect(CYBER_GRID_FRAGMENT).toMatch(/uniform\s+float\s+uTime\s*;/);
    expect(CYBER_GRID_FRAGMENT).toMatch(/uniform\s+vec3\s+uGridColor\s*;/);
    expect(CYBER_GRID_FRAGMENT).toMatch(/uniform\s+vec3\s+uAccentColor\s*;/);
    expect(CYBER_GRID_FRAGMENT).toMatch(/uniform\s+float\s+uOpacity\s*;/);
  });

  it('creates Three.js ShaderMaterials with initialized uniforms', () => {
    const haloMat = createNodeHaloMaterial('#22d3ee', 1.8, 1.5, 2.5, 0.9);
    expect(haloMat.uniforms.uPulseSpeed.value).toBe(1.8);
    expect(haloMat.uniforms.uGlowIntensity.value).toBe(1.5);
    expect(haloMat.uniforms.uErrorRate.value).toBe(2.5);
    expect(haloMat.uniforms.uRpsFactor.value).toBe(0.9);
    haloMat.dispose();

    const gridMat = createCyberGridMaterial('#1e3a5f', '#06b6d4', 0.8);
    expect(gridMat.uniforms.uOpacity.value).toBe(0.8);
    expect(gridMat.uniforms.uTime.value).toBe(0);
    gridMat.dispose();
  });
});
