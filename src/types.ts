export type NodeStatus = 'healthy' | 'degraded' | 'critical';

export type NodeKind =
  | 'gateway'
  | 'service'
  | 'database'
  | 'queue'
  | 'ai'
  | 'cache';

export interface ServiceNode {
  id: string;
  name: string;
  kind: NodeKind;
  status: NodeStatus;
  rps: number;
  latencyMs: number;
  errorRate: number;
  position?: [number, number, number];
  region?: string;
  replicas?: number;
  description?: string;
}

export interface ServiceEdge {
  id?: string;
  source: string;
  target: string;
  rps: number;
  latencyMs?: number;
  protocol?: string;
}

export interface ClusterPreset {
  id: string;
  name: string;
  description: string;
  nodes: ServiceNode[];
  edges: ServiceEdge[];
}

export interface ClusterStats {
  activeNodes: number;
  healthyNodes: number;
  degradedNodes: number;
  criticalNodes: number;
  totalRps: number;
  avgLatencyMs: number;
  avgErrorRate: number;
  healthPercent: number;
}

export interface ShaderConfig {
  pulseSpeed: number;
  glowIntensity: number;
}
