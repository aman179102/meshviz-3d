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

function init(): void {
  const canvasContainer = getEl<HTMLDivElement>('canvas-container');
  const leftSidebar = getEl<HTMLElement>('left-sidebar');
  const sidebarToggle = getEl<HTMLButtonElement>('sidebar-toggle');
  const sidebarBackdrop = getEl<HTMLDivElement>('sidebar-backdrop');
  const inspectorToggle = getEl<HTMLButtonElement>('inspector-toggle');
  const rightInspector = getEl<HTMLElement>('right-inspector');

  const presetListEl = getEl<HTMLDivElement>('preset-list');
  const activeClusterNameEl = getEl<HTMLSpanElement>('active-cluster-name');

  const btnSpike = getEl<HTMLButtonElement>('btn-spike');
  const btnFault = getEl<HTMLButtonElement>('btn-fault');
  const btnResetHealthy = getEl<HTMLButtonElement>('btn-reset-healthy');
  const btnImportJson = getEl<HTMLButtonElement>('btn-import-json');
  const btnResetCamera = getEl<HTMLButtonElement>('btn-reset-camera');

  const kpiNodes = getEl<HTMLDivElement>('kpi-nodes');
  const kpiNodesSub = getEl<HTMLDivElement>('kpi-nodes-sub');
  const kpiRps = getEl<HTMLDivElement>('kpi-rps');
  const kpiLatency = getEl<HTMLDivElement>('kpi-latency');
  const kpiErrorSub = getEl<HTMLDivElement>('kpi-error-sub');
  const kpiHealth = getEl<HTMLDivElement>('kpi-health');
  const kpiHealthBar = getEl<HTMLDivElement>('kpi-health-bar');

  const nodeStatusBadge = getEl<HTMLSpanElement>('node-status-badge');
  const nodeEmptyState = getEl<HTMLDivElement>('node-empty-state');
  const nodeDetailBody = getEl<HTMLDivElement>('node-detail-body');
  const nodeNameEl = getEl<HTMLSpanElement>('node-name');
  const nodeKindBadge = getEl<HTMLSpanElement>('node-kind-badge');
  const nodeDescEl = getEl<HTMLParagraphElement>('node-description');
  const nodeMetaChips = getEl<HTMLDivElement>('node-meta-chips');
  const nodeRpsEl = getEl<HTMLSpanElement>('node-rps');
  const nodeLatencyEl = getEl<HTMLSpanElement>('node-latency');
  const nodeErrorEl = getEl<HTMLSpanElement>('node-error');
  const nodeEdgesEl = getEl<HTMLSpanElement>('node-edges');
  const btnFlyNode = getEl<HTMLButtonElement>('btn-fly-node');

  const sliderPulse = getEl<HTMLInputElement>('slider-pulse');
  const valPulse = getEl<HTMLSpanElement>('val-pulse');
  const sliderGlow = getEl<HTMLInputElement>('slider-glow');
  const valGlow = getEl<HTMLSpanElement>('val-glow');

  const directoryCountEl = getEl<HTMLSpanElement>('directory-count');
  const nodeDirectoryEl = getEl<HTMLUListElement>('node-directory');

  const importModal = getEl<HTMLDivElement>('import-modal');
  const modalCloseBtn = getEl<HTMLButtonElement>('modal-close-btn');
  const btnLoadSample = getEl<HTMLButtonElement>('btn-load-sample');
  const btnCancelImport = getEl<HTMLButtonElement>('btn-cancel-import');
  const btnApplyImport = getEl<HTMLButtonElement>('btn-apply-import');
  const jsonTextarea = getEl<HTMLTextAreaElement>('json-import-textarea');
  const jsonValidationStatus = getEl<HTMLSpanElement>('json-validation-status');
  const jsonErrorBox = getEl<HTMLDivElement>('json-error-box');

  // State
  let baseTopology: ClusterPreset = clonePreset(PRESETS[0]);
  let currentTopology: ClusterPreset = clonePreset(PRESETS[0]);
  let selectedNodeId: string | null = currentTopology.nodes[0]?.id ?? null;
  let parsedCustomPreset: ClusterPreset | null = null;

  // Sidebar collapse persistence
  const savedCollapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  if (savedCollapsed && window.innerWidth > 900) {
    leftSidebar.classList.add('collapsed');
    sidebarToggle.setAttribute('aria-expanded', 'false');
  }

  function closeMobileDrawers(): void {
    leftSidebar.classList.remove('mobile-open');
    rightInspector.classList.remove('mobile-open');
    sidebarBackdrop.classList.remove('visible');
  }

  sidebarToggle.addEventListener('click', () => {
    if (window.innerWidth <= 900) {
      const opening = !leftSidebar.classList.contains('mobile-open');
      closeMobileDrawers();
      if (opening) {
        leftSidebar.classList.add('mobile-open');
        sidebarBackdrop.classList.add('visible');
      }
      return;
    }

    const isCollapsed = leftSidebar.classList.toggle('collapsed');
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(isCollapsed));
    sidebarToggle.setAttribute('aria-expanded', String(!isCollapsed));
    window.setTimeout(() => scene.resize(), 200);
  });

  inspectorToggle.addEventListener('click', () => {
    const opening = !rightInspector.classList.contains('mobile-open');
    closeMobileDrawers();
    if (opening) {
      rightInspector.classList.add('mobile-open');
      sidebarBackdrop.classList.add('visible');
    }
  });

  sidebarBackdrop.addEventListener('click', closeMobileDrawers);

  // Initialize 3D Topology Scene
  const scene = new TopologyScene(canvasContainer, {
    shaderConfig: {
      pulseSpeed: Number(sliderPulse.value),
      glowIntensity: Number(sliderGlow.value),
    },
    onNodeSelect: (node: ServiceNode | null) => {
      selectedNodeId = node ? node.id : null;
      renderInspector();
      renderNodeDirectory();
    },
  });

  function renderPresetList(): void {
    presetListEl.innerHTML = '';
    PRESETS.forEach((preset, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `preset-btn${currentTopology.id === preset.id ? ' active' : ''}`;
      btn.title = preset.name;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(currentTopology.id === preset.id));

      const icon = document.createElement('span');
      icon.className = 'preset-icon';
      icon.textContent = `0${idx + 1}`;

      const meta = document.createElement('span');
      meta.className = 'preset-meta';

      const name = document.createElement('span');
      name.className = 'preset-name';
      name.textContent = preset.name;

      const count = document.createElement('span');
      count.className = 'preset-count';
      count.textContent = `${preset.nodes.length} nodes · ${preset.edges.length} edges`;

      meta.append(name, count);
      btn.append(icon, meta);

      btn.addEventListener('click', () => {
        applyNewTopology(preset, true);
        if (window.innerWidth <= 900) {
          closeMobileDrawers();
        }
      });

      presetListEl.appendChild(btn);
    });
  }

  function renderHud(): void {
    const stats = computeClusterStats(currentTopology);
    activeClusterNameEl.textContent = currentTopology.name;

    kpiNodes.textContent = String(stats.activeNodes);
    kpiNodesSub.textContent = `${stats.healthyNodes} ok · ${stats.degradedNodes} deg · ${stats.criticalNodes} crit`;

    kpiRps.textContent = `${formatNumber(stats.totalRps)}/s`;
    kpiLatency.textContent = `${stats.avgLatencyMs.toFixed(1)} ms`;
    kpiErrorSub.textContent = `${stats.avgErrorRate.toFixed(2)}% avg err`;

    kpiHealth.textContent = `${stats.healthPercent.toFixed(1)}%`;
    kpiHealthBar.style.width = `${Math.max(4, Math.min(100, stats.healthPercent))}%`;
    if (stats.healthPercent >= 85) {
      kpiHealthBar.style.backgroundColor = 'var(--status-healthy)';
    } else if (stats.healthPercent >= 60) {
      kpiHealthBar.style.backgroundColor = 'var(--status-degraded)';
    } else {
      kpiHealthBar.style.backgroundColor = 'var(--status-critical)';
    }
  }

  function renderInspector(): void {
    const node = currentTopology.nodes.find((n) => n.id === selectedNodeId) ?? null;

    if (!node) {
      nodeEmptyState.hidden = false;
      nodeDetailBody.hidden = true;
      nodeStatusBadge.textContent = 'idle';
      nodeStatusBadge.className = 'status-badge status-healthy';
      btnFlyNode.disabled = true;
      return;
    }

    nodeEmptyState.hidden = true;
    nodeDetailBody.hidden = false;
    btnFlyNode.disabled = false;

    nodeStatusBadge.textContent = node.status;
    nodeStatusBadge.className = `status-badge status-${node.status}`;

    nodeNameEl.textContent = node.name;
    nodeKindBadge.textContent = node.kind;
    nodeDescEl.textContent = node.description ?? 'Active microservice mesh node.';

    nodeMetaChips.innerHTML = '';
    if (node.region) {
      const chip = document.createElement('span');
      chip.className = 'meta-chip';
      chip.textContent = node.region;
      nodeMetaChips.appendChild(chip);
    }
    if (node.replicas !== undefined) {
      const chip = document.createElement('span');
      chip.className = 'meta-chip';
      chip.textContent = `${node.replicas} replicas`;
      nodeMetaChips.appendChild(chip);
    }

    const connectedEdges = currentTopology.edges.filter(
      (e) => e.source === node.id || e.target === node.id,
    ).length;

    nodeRpsEl.textContent = `${formatNumber(node.rps)}/s`;
    nodeLatencyEl.textContent = `${node.latencyMs.toFixed(1)} ms`;
    nodeErrorEl.textContent = `${node.errorRate.toFixed(2)}%`;
    nodeEdgesEl.textContent = String(connectedEdges);
  }

  function renderNodeDirectory(): void {
    directoryCountEl.textContent = String(currentTopology.nodes.length);
    nodeDirectoryEl.innerHTML = '';

    currentTopology.nodes.forEach((node) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dir-item${node.id === selectedNodeId ? ' active' : ''}`;

      const left = document.createElement('span');
      left.className = 'dir-item-left';

      const dot = document.createElement('span');
      dot.className = `status-dot status-${node.status}`;

      const name = document.createElement('span');
      name.className = 'dir-item-name';
      name.textContent = node.name;

      left.append(dot, name);

      const metrics = document.createElement('span');
      metrics.className = 'dir-item-metrics';
      metrics.textContent = `${formatNumber(node.rps)} rps · ${Math.round(node.latencyMs)}ms`;

      btn.append(left, metrics);
      btn.addEventListener('click', () => {
        selectedNodeId = node.id;
        scene.selectNode(node.id);
        renderInspector();
        renderNodeDirectory();
      });

      li.appendChild(btn);
      nodeDirectoryEl.appendChild(li);
    });
  }

  function refreshUI(): void {
    renderPresetList();
    renderHud();
    renderInspector();
    renderNodeDirectory();
  }

  function applyNewTopology(preset: ClusterPreset, resetBase: boolean): void {
    if (resetBase) {
      baseTopology = clonePreset(preset);
    }
    currentTopology = clonePreset(preset);
    if (!currentTopology.nodes.some((n) => n.id === selectedNodeId)) {
      selectedNodeId = currentTopology.nodes[0]?.id ?? null;
    }
    scene.loadPreset(currentTopology);
    if (selectedNodeId) {
      scene.selectNode(selectedNodeId);
    }
    refreshUI();
  }

  // Simulation actions
  btnSpike.addEventListener('click', () => {
    const spiked = simulateTrafficSpike(currentTopology);
    applyNewTopology(spiked, false);
  });

  btnFault.addEventListener('click', () => {
    const faulted = injectFault(currentTopology, selectedNodeId ?? undefined);
    applyNewTopology(faulted, false);
  });

  btnResetHealthy.addEventListener('click', () => {
    applyNewTopology(baseTopology, true);
  });

  // Camera controls
  btnResetCamera.addEventListener('click', () => {
    scene.resetCamera();
  });

  btnFlyNode.addEventListener('click', () => {
    if (selectedNodeId) {
      scene.flyToNode(selectedNodeId);
    }
  });

  // Live GLSL shader uniform sliders
  function updateShaderUniforms(): void {
    const pulseSpeed = Number(sliderPulse.value);
    const glowIntensity = Number(sliderGlow.value);
    valPulse.textContent = `${pulseSpeed.toFixed(2)}×`;
    valGlow.textContent = glowIntensity.toFixed(2);
    scene.setShaderConfig({ pulseSpeed, glowIntensity });
  }

  sliderPulse.addEventListener('input', updateShaderUniforms);
  sliderGlow.addEventListener('input', updateShaderUniforms);

  // Custom JSON Import Modal
  function validateModalJson(): void {
    const raw = jsonTextarea.value.trim();
    if (!raw) {
      parsedCustomPreset = null;
      btnApplyImport.disabled = true;
      jsonValidationStatus.textContent = 'Waiting for JSON…';
      jsonValidationStatus.className = 'validation-pill validation-neutral';
      jsonErrorBox.hidden = true;
      return;
    }

    try {
      const parsed = parseTopologyJson(raw);
      parsedCustomPreset = parsed;
      btnApplyImport.disabled = false;
      jsonValidationStatus.textContent = `Valid · ${parsed.nodes.length} nodes, ${parsed.edges.length} edges`;
      jsonValidationStatus.className = 'validation-pill validation-valid';
      jsonErrorBox.hidden = true;
    } catch (err) {
      parsedCustomPreset = null;
      btnApplyImport.disabled = true;
      jsonValidationStatus.textContent = 'Invalid Topology';
      jsonValidationStatus.className = 'validation-pill validation-invalid';
      jsonErrorBox.textContent = err instanceof Error ? err.message : String(err);
      jsonErrorBox.hidden = false;
    }
  }

  function openImportModal(): void {
    if (!jsonTextarea.value.trim()) {
      jsonTextarea.value = SAMPLE_CUSTOM_JSON;
    }
    validateModalJson();
    importModal.hidden = false;
    jsonTextarea.focus();
  }

  function closeImportModal(): void {
    importModal.hidden = true;
  }

  btnImportJson.addEventListener('click', openImportModal);
  modalCloseBtn.addEventListener('click', closeImportModal);
  btnCancelImport.addEventListener('click', closeImportModal);
  importModal.addEventListener('click', (e) => {
    if (e.target === importModal) {
      closeImportModal();
    }
  });

  btnLoadSample.addEventListener('click', () => {
    jsonTextarea.value = SAMPLE_CUSTOM_JSON;
    validateModalJson();
  });

  jsonTextarea.addEventListener('input', validateModalJson);

  btnApplyImport.addEventListener('click', () => {
    if (!parsedCustomPreset) return;
    applyNewTopology(parsedCustomPreset, true);
    closeImportModal();
    if (window.innerWidth <= 900) {
      closeMobileDrawers();
    }
  });

  // Initial load
  applyNewTopology(PRESETS[0], true);
}

init();
