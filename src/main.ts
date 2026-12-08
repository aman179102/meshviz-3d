import './style.css';
import { PRESETS } from './data/presets.ts';
import { TopologyScene } from './engine/TopologyScene.ts';
import {
  computeClusterStats,
  injectFault,
  parseTopologyJson,
  simulateTrafficSpike,
} from './engine/graphUtils.ts';
import type { ClusterPreset, ServiceNode } from './types.ts';

const SIDEBAR_STORAGE_KEY = 'meshviz_sidebar_collapsed';

interface MeshEventItem {
  id: number;
  level: 'healthy' | 'degraded' | 'critical';
  message: string;
  timeAgo: string;
}

const SAMPLE_CUSTOM_JSON = JSON.stringify(
  {
    id: 'custom-zero-trust-mesh',
    name: 'Zero-Trust Edge Mesh',
    description: 'Custom imported microservice mesh with mTLS ingress and vector cache.',
    nodes: [
      {
        id: 'edge-envoy',
        name: 'Edge Envoy',
        kind: 'gateway',
        status: 'healthy',
        rps: 9400,
        latencyMs: 11,
        errorRate: 0.02,
        region: 'eu-central-1',
        replicas: 4,
        description: 'TLS 1.3 terminating edge proxy with rate limiting.',
      },
      {
        id: 'policy-opa',
        name: 'OPA Policy Engine',
        kind: 'service',
        status: 'healthy',
        rps: 8100,
        latencyMs: 14,
        errorRate: 0.05,
        region: 'eu-central-1',
        replicas: 3,
        description: 'Rego RBAC authorization and JWT claim verification.',
      },
      {
        id: 'inference-core',
        name: 'Inference Core',
        kind: 'ai',
        status: 'degraded',
        rps: 3200,
        latencyMs: 78,
        errorRate: 1.4,
        region: 'eu-central-1',
        replicas: 2,
        description: 'GPU-backed anomaly scoring worker.',
      },
      {
        id: 'valkey-cache',
        name: 'Valkey Cache',
        kind: 'cache',
        status: 'healthy',
        rps: 12500,
        latencyMs: 3,
        errorRate: 0.01,
        region: 'eu-central-1',
        replicas: 3,
        description: 'In-memory session and feature vector cache.',
      },
    ],
    edges: [
      { source: 'edge-envoy', target: 'policy-opa', rps: 8100, protocol: 'gRPC' },
      { source: 'edge-envoy', target: 'inference-core', rps: 3200, protocol: 'HTTP/2' },
      { source: 'policy-opa', target: 'valkey-cache', rps: 7600, protocol: 'RESP3' },
      { source: 'inference-core', target: 'valkey-cache', rps: 4900, protocol: 'RESP3' },
    ],
  },
  null,
  2,
);

function clonePreset(preset: ClusterPreset): ClusterPreset {
  return {
    ...preset,
    nodes: preset.nodes.map((n) => ({
      ...n,
      position: n.position ? ([...n.position] as [number, number, number]) : undefined,
    })),
    edges: preset.edges.map((e) => ({ ...e })),
  };
}

function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(n));
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

function renderAreaSparkline(
  points: number[],
  strokeColor: string,
  fillId: string,
  yLabels?: [string, string],
): string {
  const w = 240;
  const h = 76;
  const padTop = 8;
  const padBot = 16;
  const plotH = h - padTop - padBot;

  const min = Math.min(...points) * 0.82;
  const max = Math.max(...points, 1) * 1.1;
  const span = Math.max(max - min, 1);

  const coords = points.map((val, i) => {
    const x = points.length === 1 ? w / 2 : (i / (points.length - 1)) * w;
    const y = padTop + plotH - ((val - min) / span) * plotH;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
  });

  const linePath = coords
    .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'} ${x} ${y}`)
    .join(' ');
  const areaPath = `${linePath} L ${w} ${padTop + plotH} L 0 ${padTop + plotH} Z`;
  const last = coords[coords.length - 1];

  return `
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.38" />
          <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line x1="0" y1="${padTop}" x2="${w}" y2="${padTop}" stroke="rgba(148,163,184,0.1)" stroke-dasharray="3 3" />
      <line x1="0" y1="${padTop + plotH * 0.5}" x2="${w}" y2="${padTop + plotH * 0.5}" stroke="rgba(148,163,184,0.1)" stroke-dasharray="3 3" />
      <path d="${areaPath}" fill="url(#${fillId})" />
      <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="${last[0]}" cy="${last[1]}" r="3" fill="${strokeColor}" />
      ${
        yLabels
          ? `<text x="2" y="${padTop + 9}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono">${yLabels[1]}</text>
             <text x="2" y="${padTop + plotH - 2}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono">${yLabels[0]}</text>`
          : ''
      }
      <text x="2" y="${h - 2}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono">18:00</text>
      <text x="78" y="${h - 2}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono">18:15</text>
      <text x="150" y="${h - 2}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono">18:45</text>
      <text x="210" y="${h - 2}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono">19:00</text>
    </svg>
  `;
}

function renderDonutSvg(healthy: number, degraded: number, critical: number): string {
  const total = Math.max(healthy + degraded + critical, 1);
  const pct = ((healthy / total) * 100).toFixed(1);
  const r = 36;
  const c = 2 * Math.PI * r;

  const hLen = (healthy / total) * c;
  const dLen = (degraded / total) * c;
  const cLen = (critical / total) * c;

  return `
    <svg viewBox="0 0 96 96">
      <circle cx="48" cy="48" r="${r}" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="10" />
      ${
        healthy > 0
          ? `<circle cx="48" cy="48" r="${r}" fill="none" stroke="#10b981" stroke-width="10"
              stroke-dasharray="${hLen.toFixed(2)} ${c.toFixed(2)}"
              transform="rotate(-90 48 48)" />`
          : ''
      }
      ${
        degraded > 0
          ? `<circle cx="48" cy="48" r="${r}" fill="none" stroke="#f59e0b" stroke-width="10"
              stroke-dasharray="${dLen.toFixed(2)} ${c.toFixed(2)}"
              stroke-dashoffset="${(-hLen).toFixed(2)}"
              transform="rotate(-90 48 48)" />`
          : ''
      }
      ${
        critical > 0
          ? `<circle cx="48" cy="48" r="${r}" fill="none" stroke="#ef4444" stroke-width="10"
              stroke-dasharray="${cLen.toFixed(2)} ${c.toFixed(2)}"
              stroke-dashoffset="${(-(hLen + dLen)).toFixed(2)}"
              transform="rotate(-90 48 48)" />`
          : ''
      }
      <text x="48" y="45" text-anchor="middle" fill="#f1f5f9" font-size="14" font-weight="700" font-family="Inter">${pct}%</text>
      <text x="48" y="59" text-anchor="middle" fill="#94a3b8" font-size="9" font-family="Inter">Healthy</text>
    </svg>
  `;
}

function main(): void {
  const appShell = getEl<HTMLDivElement>('app');
  const sidebarToggle = getEl<HTMLButtonElement>('sidebar-toggle');
  const sidebarBackdrop = getEl<HTMLDivElement>('sidebar-backdrop');
  const presetSelect = getEl<HTMLSelectElement>('preset-select');
  const canvasStage = getEl<HTMLDivElement>('canvas-stage');
  const topologyCard = getEl<HTMLElement>('topology-card');
  const analyticsRow = getEl<HTMLElement>('analytics-row');
  const shaderCard = getEl<HTMLElement>('shader-controls-card');

  const btnRunSimulation = getEl<HTMLButtonElement>('btn-run-simulation');
  const btnAlertsTop = getEl<HTMLButtonElement>('btn-alerts-top');
  const btnExpandTop = getEl<HTMLButtonElement>('btn-expand-top');
  const btnThemeToggle = getEl<HTMLButtonElement>('btn-theme-toggle');
  const topAlertDot = getEl<HTMLSpanElement>('top-alert-dot');
  const navAlertsBadge = getEl<HTMLSpanElement>('nav-alerts-badge');

  const statNodes = getEl<HTMLElement>('stat-nodes');
  const statNodesSub = getEl<HTMLElement>('stat-nodes-sub');
  const statRps = getEl<HTMLElement>('stat-rps');
  const statRpsDelta = getEl<HTMLElement>('stat-rps-delta');
  const statLatency = getEl<HTMLElement>('stat-latency');
  const statLatencyDelta = getEl<HTMLElement>('stat-latency-delta');
  const statHealth = getEl<HTMLElement>('stat-health');
  const healthProgressBar = getEl<HTMLDivElement>('health-progress-bar');

  const legendHealthy = getEl<HTMLSpanElement>('legend-healthy');
  const legendDegraded = getEl<HTMLSpanElement>('legend-degraded');
  const legendCritical = getEl<HTMLSpanElement>('legend-critical');

  const chartRpsVal = getEl<HTMLElement>('chart-rps-val');
  const chartRpsDelta = getEl<HTMLElement>('chart-rps-delta');
  const chartRpsSvg = getEl<HTMLDivElement>('chart-rps-svg');
  const chartLatVal = getEl<HTMLElement>('chart-lat-val');
  const chartLatDelta = getEl<HTMLElement>('chart-lat-delta');
  const chartLatSvg = getEl<HTMLDivElement>('chart-lat-svg');
  const healthDonutSvg = getEl<HTMLDivElement>('health-donut-svg');
  const donutHealthy = getEl<HTMLElement>('donut-healthy');
  const donutDegraded = getEl<HTMLElement>('donut-degraded');
  const donutCritical = getEl<HTMLElement>('donut-critical');
  const recentEventsList = getEl<HTMLDivElement>('recent-events-list');

  const nodeStatusBadge = getEl<HTMLSpanElement>('node-status-badge');
  const nodeName = getEl<HTMLHeadingElement>('node-name');
  const nodeDesc = getEl<HTMLParagraphElement>('node-desc');
  const nodeKindPill = getEl<HTMLSpanElement>('node-kind-pill');
  const nodeRegion = getEl<HTMLSpanElement>('node-region');
  const nodeReplicas = getEl<HTMLSpanElement>('node-replicas');
  const nodeRps = getEl<HTMLElement>('node-rps');
  const nodeLatency = getEl<HTMLElement>('node-latency');
  const nodeErrors = getEl<HTMLElement>('node-errors');
  const nodeEdges = getEl<HTMLElement>('node-edges');
  const nodeSparkLat = getEl<HTMLElement>('node-spark-lat');
  const nodeLatSparkSvg = getEl<HTMLDivElement>('node-lat-spark-svg');

  const btnFlyNode = getEl<HTMLButtonElement>('btn-fly-node');
  const btnInjectNodeFault = getEl<HTMLButtonElement>('btn-inject-node-fault');
  const btnCamFocus = getEl<HTMLButtonElement>('btn-cam-focus');
  const btnCamFault = getEl<HTMLButtonElement>('btn-cam-fault');
  const btnCamExpand = getEl<HTMLButtonElement>('btn-cam-expand');
  const btnResetCamera = getEl<HTMLButtonElement>('btn-reset-camera');
  const btnResetMesh = getEl<HTMLButtonElement>('btn-reset-mesh');
  const btnOpenImport = getEl<HTMLButtonElement>('btn-open-import');

  const sliderPulse = getEl<HTMLInputElement>('slider-pulse');
  const sliderGlow = getEl<HTMLInputElement>('slider-glow');
  const pulseVal = getEl<HTMLSpanElement>('pulse-val');
  const glowVal = getEl<HTMLSpanElement>('glow-val');

  const importModal = getEl<HTMLDivElement>('import-modal');
  const modalBackdrop = getEl<HTMLDivElement>('modal-backdrop');
  const btnCloseModal = getEl<HTMLButtonElement>('btn-close-modal');
  const btnLoadSample = getEl<HTMLButtonElement>('btn-load-sample');
  const btnApplyImport = getEl<HTMLButtonElement>('btn-apply-import');
  const jsonTextarea = getEl<HTMLTextAreaElement>('json-textarea');
  const importError = getEl<HTMLDivElement>('import-error');

  let basePreset: ClusterPreset = clonePreset(PRESETS[0]);
  let activeCluster: ClusterPreset = clonePreset(PRESETS[0]);
  let selectedNode: ServiceNode | null = activeCluster.nodes[0] ?? null;
  let baselineRps = computeClusterStats(basePreset).totalRps;
  let baselineLat = computeClusterStats(basePreset).avgLatencyMs;
  let eventSeq = 1;

  let rpsSeries = [38000, 44000, 41000, 51000, 49000, 58000, 62000, 64800];
  let latSeries = [42, 49, 46, 55, 51, 68, 74, 82];

  let events: MeshEventItem[] = [
    { id: eventSeq++, level: 'healthy', message: `${activeCluster.name} telemetry online`, timeAgo: 'just now' },
    { id: eventSeq++, level: 'degraded', message: 'Elevated p99 tail on edge ingress', timeAgo: '4 min ago' },
    { id: eventSeq++, level: 'healthy', message: 'Kafka Bus recovered', timeAgo: '8 min ago' },
  ];

  const scene = new TopologyScene(canvasStage, {
    shaderConfig: {
      pulseSpeed: Number(sliderPulse.value),
      glowIntensity: Number(sliderGlow.value),
    },
    onNodeSelect: (node) => {
      selectedNode = node;
      renderInspector();
    },
  });

  function pushEvent(level: MeshEventItem['level'], message: string): void {
    events = [{ id: eventSeq++, level, message, timeAgo: 'just now' }, ...events.slice(0, 7)];
    renderEvents();
  }

  function renderEvents(): void {
    recentEventsList.innerHTML = events
      .map(
        (ev) => `
        <div class="event-row">
          <div class="event-left">
            <i class="dot ${ev.level}"></i>
            <span class="event-text">${ev.message}</span>
          </div>
          <span class="event-time">${ev.timeAgo}</span>
        </div>
      `,
      )
      .join('');
  }

  function populatePresetSelect(): void {
    presetSelect.innerHTML = PRESETS.map(
      (p) => `<option value="${p.id}">${p.name}</option>`,
    ).join('');
    presetSelect.innerHTML += `<option value="__custom__">+ Import Custom JSON...</option>`;
    presetSelect.value = activeCluster.id;
  }

  function renderStats(): void {
    const stats = computeClusterStats(activeCluster);
    const healthPct = stats.healthPercent;

    const rpsDeltaPct = baselineRps > 0 ? ((stats.totalRps - baselineRps) / baselineRps) * 100 : 0;
    const latDeltaPct = baselineLat > 0 ? ((stats.avgLatencyMs - baselineLat) / baselineLat) * 100 : 0;

    statNodes.textContent = String(stats.activeNodes);
    statNodesSub.textContent = `${stats.healthyNodes} ok · ${stats.degradedNodes} deg · ${stats.criticalNodes} crit`;
    statRps.textContent = `${formatNumber(stats.totalRps)} /s`;

    const rpsSign = rpsDeltaPct >= 0 ? '+' : '';
    statRpsDelta.textContent = `${rpsDeltaPct >= 0 ? '▲' : '▼'} ${rpsSign}${rpsDeltaPct.toFixed(1)}%`;
    statRpsDelta.className = `kpi-delta ${rpsDeltaPct >= 0 ? 'positive' : 'negative'}`;

    statLatency.textContent = `${stats.avgLatencyMs.toFixed(1)} ms`;
    if (latDeltaPct > 10) {
      statLatencyDelta.textContent = `▲ +${latDeltaPct.toFixed(1)}%`;
      statLatencyDelta.className = 'kpi-delta negative';
    } else {
      statLatencyDelta.textContent = `● ${stats.criticalNodes > 0 ? 'Alerting' : 'Nominal'}`;
      statLatencyDelta.className = `kpi-delta ${stats.criticalNodes > 0 ? 'negative' : 'positive'}`;
    }

    statHealth.textContent = `${healthPct.toFixed(1)}%`;
    healthProgressBar.style.width = `${healthPct.toFixed(1)}%`;

    legendHealthy.textContent = String(stats.healthyNodes);
    legendDegraded.textContent = String(stats.degradedNodes);
    legendCritical.textContent = String(stats.criticalNodes);

    const alertCount = stats.degradedNodes + stats.criticalNodes;
    navAlertsBadge.textContent = String(alertCount);
    navAlertsBadge.classList.toggle('hidden', alertCount === 0);
    topAlertDot.classList.toggle('hidden', alertCount === 0);

    // Update bottom analytics charts
    chartRpsVal.textContent = `${formatNumber(stats.totalRps)} /s`;
    chartRpsDelta.textContent = statRpsDelta.textContent;
    chartRpsDelta.className = `analytics-delta ${rpsDeltaPct >= 0 ? 'positive' : 'negative'}`;

    chartLatVal.textContent = `${stats.avgLatencyMs.toFixed(1)} ms`;
    chartLatDelta.textContent = statLatencyDelta.textContent;
    chartLatDelta.className = `analytics-delta ${latDeltaPct > 10 || stats.criticalNodes > 0 ? 'negative' : 'positive'}`;

    rpsSeries = [...rpsSeries.slice(1), Math.max(1000, Math.round(stats.totalRps))];
    latSeries = [...latSeries.slice(1), Math.max(2, Number(stats.avgLatencyMs.toFixed(1)))];

    const maxRpsLabel = `${Math.max(1, Math.round((Math.max(...rpsSeries) * 1.1) / 1000))}K`;
    const maxLatLabel = `${Math.max(10, Math.round(Math.max(...latSeries) * 1.1))} ms`;

    chartRpsSvg.innerHTML = renderAreaSparkline(rpsSeries, '#8b5cf6', 'gradRps', ['0', maxRpsLabel]);
    chartLatSvg.innerHTML = renderAreaSparkline(
      latSeries,
      stats.criticalNodes > 0 ? '#f43f5e' : '#22d3ee',
      'gradLat',
      ['0', maxLatLabel],
    );

    healthDonutSvg.innerHTML = renderDonutSvg(
      stats.healthyNodes,
      stats.degradedNodes,
      stats.criticalNodes,
    );
    donutHealthy.textContent = String(stats.healthyNodes);
    donutDegraded.textContent = String(stats.degradedNodes);
    donutCritical.textContent = String(stats.criticalNodes);
  }

  function renderInspector(): void {
    const target = selectedNode ?? activeCluster.nodes[0] ?? null;
    if (!target) {
      nodeName.textContent = 'No Node Selected';
      nodeDesc.textContent = 'Click any 3D service node to inspect metrics.';
      nodeStatusBadge.textContent = 'IDLE';
      nodeStatusBadge.className = 'status-badge healthy';
      return;
    }

    const connectedEdges = activeCluster.edges.filter(
      (e) => e.source === target.id || e.target === target.id,
    ).length;

    nodeStatusBadge.textContent = target.status.toUpperCase();
    nodeStatusBadge.className = `status-badge ${target.status}`;
    nodeName.textContent = target.name;
    nodeDesc.textContent = target.description ?? 'Distributed mesh microservice node.';
    nodeKindPill.textContent = target.kind;
    nodeRegion.textContent = target.region ?? 'us-east-1a';
    nodeReplicas.textContent = `${target.replicas ?? 1} replicas`;

    nodeRps.textContent = `${formatNumber(target.rps)} /s`;
    nodeLatency.textContent = `${target.latencyMs.toFixed(1)} ms`;
    nodeErrors.textContent = `${target.errorRate.toFixed(2)}%`;
    nodeEdges.textContent = String(connectedEdges);
    nodeSparkLat.textContent = `${target.latencyMs.toFixed(1)} ms`;

    const base = Math.max(2, target.latencyMs);
    const nodeSparkPts = [
      base * 0.42,
      base * 0.56,
      base * 0.48,
      base * 0.65,
      base * 0.72,
      base * 0.88,
      base * 0.79,
      base,
    ];
    nodeLatSparkSvg.innerHTML = renderAreaSparkline(
      nodeSparkPts,
      target.status === 'critical' ? '#f43f5e' : target.status === 'degraded' ? '#f59e0b' : '#8b5cf6',
      'gradNodeLat',
    );
  }

  function applyCluster(cluster: ClusterPreset, preserveSelection = true): void {
    activeCluster = cluster;
    const prevId = preserveSelection ? selectedNode?.id : null;
    scene.loadPreset(activeCluster);
    const nextSelected =
      (prevId ? activeCluster.nodes.find((n) => n.id === prevId) : null) ??
      activeCluster.nodes[0] ??
      null;
    selectedNode = nextSelected;
    if (nextSelected) {
      scene.selectNode(nextSelected.id);
    }
    renderStats();
    renderInspector();
  }

  function switchPreset(presetId: string): void {
    const found = PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    basePreset = clonePreset(found);
    const stats = computeClusterStats(basePreset);
    baselineRps = stats.totalRps;
    baselineLat = stats.avgLatencyMs;
    rpsSeries = Array.from({ length: 8 }, (_, i) => Math.round(stats.totalRps * (0.62 + i * 0.055)));
    latSeries = Array.from({ length: 8 }, (_, i) => Number((stats.avgLatencyMs * (0.75 + i * 0.04)).toFixed(1)));
    applyCluster(clonePreset(basePreset), false);
    scene.resetCamera();
    pushEvent('healthy', `Loaded preset: ${found.name}`);
  }

  function triggerTrafficSimulation(): void {
    const next = simulateTrafficSpike(activeCluster);
    applyCluster(next, true);
    pushEvent('healthy', 'Traffic spike simulation executed (+RPS load)');
  }

  function triggerFaultInjection(): void {
    const targetId = selectedNode?.id ?? activeCluster.nodes[0]?.id;
    const next = injectFault(activeCluster, targetId);
    applyCluster(next, true);
    if (targetId) {
      scene.flyToNode(targetId);
      const impacted = next.nodes.find((n) => n.id === targetId);
      pushEvent('critical', `${impacted?.name ?? targetId} fault injected`);
    }
  }

  function toggleSidebar(forceCollapsed?: boolean): void {
    const isCollapsed =
      typeof forceCollapsed === 'boolean'
        ? forceCollapsed
        : !appShell.classList.contains('sidebar-collapsed');
    appShell.classList.toggle('sidebar-collapsed', isCollapsed);
    sidebarToggle.setAttribute('aria-expanded', String(!isCollapsed));
    sidebarBackdrop.classList.toggle('visible', !isCollapsed && window.innerWidth <= 960);
    localStorage.setItem(SIDEBAR_STORAGE_KEY, isCollapsed ? '1' : '0');
    window.setTimeout(() => scene.resize(), 240);
  }

  // Restore sidebar state
  if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1' && window.innerWidth > 960) {
    appShell.classList.add('sidebar-collapsed');
    sidebarToggle.setAttribute('aria-expanded', 'false');
  }

  sidebarToggle.addEventListener('click', () => toggleSidebar());
  sidebarBackdrop.addEventListener('click', () => toggleSidebar(true));

  // Sidebar navigation items
  const navButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.nav-item[data-nav]'));
  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      navButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.dataset.nav;
      if (target === 'topology') {
        topologyCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (target === 'simulation') {
        triggerTrafficSimulation();
      } else if (target === 'fault') {
        triggerFaultInjection();
      } else if (target === 'metrics') {
        analyticsRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (target === 'presets') {
        openImportModal();
      } else if (target === 'alerts') {
        recentEventsList.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (target === 'reports') {
        const blob = new Blob([JSON.stringify(activeCluster, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${activeCluster.id}-report.json`;
        a.click();
        URL.revokeObjectURL(url);
        pushEvent('healthy', `Exported ${activeCluster.id}-report.json`);
      } else if (target === 'settings') {
        shaderCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });

  // Topbar actions
  presetSelect.addEventListener('change', () => {
    if (presetSelect.value === '__custom__') {
      presetSelect.value = activeCluster.id;
      openImportModal();
      return;
    }
    switchPreset(presetSelect.value);
  });

  btnRunSimulation.addEventListener('click', triggerTrafficSimulation);
  btnAlertsTop.addEventListener('click', () => {
    recentEventsList.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  btnExpandTop.addEventListener('click', () => {
    topologyCard.classList.toggle('expanded');
    scene.resize();
  });
  btnCamExpand.addEventListener('click', () => {
    topologyCard.classList.toggle('expanded');
    scene.resize();
  });
  btnThemeToggle.addEventListener('click', () => {
    document.documentElement.classList.toggle('light-theme');
  });

  // Camera toolbar buttons
  const camModeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.cam-btn[data-cam-mode]'));
  camModeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      camModeButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.dataset.camMode as 'orbit' | 'pan' | 'zoom';
      scene.setControlMode(mode);
    });
  });

  btnCamFocus.addEventListener('click', () => {
    const id = selectedNode?.id ?? activeCluster.nodes[0]?.id;
    if (id) scene.flyToNode(id);
  });
  btnCamFault.addEventListener('click', triggerFaultInjection);
  btnResetCamera.addEventListener('click', () => scene.resetCamera());
  btnResetMesh.addEventListener('click', () => {
    applyCluster(clonePreset(basePreset), false);
    scene.resetCamera();
    pushEvent('healthy', `${basePreset.name} restored to baseline`);
  });

  btnFlyNode.addEventListener('click', () => {
    if (selectedNode) scene.flyToNode(selectedNode.id);
  });
  btnInjectNodeFault.addEventListener('click', triggerFaultInjection);

  // Shader controls
  sliderPulse.addEventListener('input', () => {
    const v = Number(sliderPulse.value);
    pulseVal.textContent = `${v.toFixed(2)}×`;
    scene.setShaderConfig({ pulseSpeed: v });
  });

  sliderGlow.addEventListener('input', () => {
    const v = Number(sliderGlow.value);
    glowVal.textContent = v.toFixed(2);
    scene.setShaderConfig({ glowIntensity: v });
  });

  // Custom JSON modal
  function openImportModal(): void {
    importError.classList.add('hidden');
    if (!jsonTextarea.value.trim()) {
      jsonTextarea.value = SAMPLE_CUSTOM_JSON;
    }
    importModal.classList.remove('hidden');
  }

  function closeImportModal(): void {
    importModal.classList.add('hidden');
  }

  btnOpenImport.addEventListener('click', openImportModal);
  btnCloseModal.addEventListener('click', closeImportModal);
  modalBackdrop.addEventListener('click', closeImportModal);
  btnLoadSample.addEventListener('click', () => {
    jsonTextarea.value = SAMPLE_CUSTOM_JSON;
    importError.classList.add('hidden');
  });

  btnApplyImport.addEventListener('click', () => {
    try {
      const parsed = parseTopologyJson(jsonTextarea.value);
      basePreset = clonePreset(parsed);
      const stats = computeClusterStats(basePreset);
      baselineRps = stats.totalRps;
      baselineLat = stats.avgLatencyMs;
      applyCluster(clonePreset(basePreset), false);
      scene.resetCamera();
      closeImportModal();
      pushEvent('healthy', `Imported custom mesh: ${parsed.name}`);
    } catch (err) {
      importError.textContent = err instanceof Error ? err.message : 'Invalid topology JSON.';
      importError.classList.remove('hidden');
    }
  });

  // Initial render
  populatePresetSelect();
  renderEvents();
  applyCluster(activeCluster, false);
}

main();
