import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import gsap from 'gsap';
import type {
  ClusterPreset,
  NodeKind,
  NodeStatus,
  ServiceNode,
  ShaderConfig,
} from '../types.ts';
import {
  createCyberGridMaterial,
  createNodeHaloMaterial,
} from '../shaders/pulseShader.ts';

export interface TopologySceneOptions {
  onNodeSelect?: (node: ServiceNode | null) => void;
  shaderConfig?: Partial<ShaderConfig>;
}

interface NodeVisual {
  node: ServiceNode;
  group: THREE.Group;
  coreMesh: THREE.Object3D;
  haloMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  selectionRing: THREE.Mesh;
  baseY: number;
  phase: number;
}

interface EdgeVisual {
  curve: THREE.QuadraticBezierCurve3;
  packets: Array<{
    mesh: THREE.Mesh;
    progress: number;
    speed: number;
  }>;
}

const DEFAULT_CAMERA_POS = new THREE.Vector3(0, 15, 24);
const DEFAULT_TARGET_POS = new THREE.Vector3(0, 0, 0);

const STATUS_COLORS: Record<NodeStatus, number> = {
  healthy: 0x10b981,
  degraded: 0xf59e0b,
  critical: 0xef4444,
};

const KIND_ACCENT_COLORS: Record<NodeKind, number> = {
  gateway: 0x38bdf8,
  service: 0x22d3ee,
  database: 0x818cf8,
  queue: 0xa78bfa,
  ai: 0x34d399,
  cache: 0xfbbf24,
};

export class TopologyScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly graphGroup: THREE.Group;
  private readonly cyberGridMaterial: THREE.ShaderMaterial;
  private readonly starfield: THREE.Points;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver;

  private readonly nodeVisuals = new Map<string, NodeVisual>();
  private readonly edgeVisuals: EdgeVisual[] = [];
  private clickableTargets: THREE.Object3D[] = [];

  private currentPreset: ClusterPreset | null = null;
  private selectedNodeId: string | null = null;
  private onNodeSelect?: (node: ServiceNode | null) => void;
  private shaderConfig: ShaderConfig;

  private rafId = 0;
  private clock = new THREE.Clock();
  private pointerDownPos = { x: 0, y: 0 };
  private disposed = false;

  constructor(container: HTMLElement, options: TopologySceneOptions = {}) {
    this.container = container;
    this.onNodeSelect = options.onNodeSelect;
    this.shaderConfig = {
      pulseSpeed: options.shaderConfig?.pulseSpeed ?? 1.4,
      glowIntensity: options.shaderConfig?.glowIntensity ?? 1.2,
    };

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x060b16, 0.014);

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 300);
    this.camera.position.copy(DEFAULT_CAMERA_POS);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 70;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.target.copy(DEFAULT_TARGET_POS);
    this.controls.update();

    this.setupLighting();

    // GLSL Cyber Grid floor
    this.cyberGridMaterial = createCyberGridMaterial('#1e3a5f', '#06b6d4', 0.78);
    const gridGeo = new THREE.PlaneGeometry(120, 120, 1, 1);
    const gridMesh = new THREE.Mesh(gridGeo, this.cyberGridMaterial);
    gridMesh.rotation.x = -Math.PI / 2;
    gridMesh.position.y = -4.2;
    this.scene.add(gridMesh);

    // Ambient starfield particles
    this.starfield = this.createStarfield();
    this.scene.add(this.starfield);

    this.graphGroup = new THREE.Group();
    this.scene.add(this.graphGroup);

    // Event listeners
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);

    this.animate();
  }

  private setupLighting(): void {
    const ambient = new THREE.AmbientLight(0x94a3b8, 0.85);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xe2e8f0, 1.6);
    keyLight.position.set(14, 24, 16);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x06b6d4, 1.1);
    rimLight.position.set(-16, 12, -14);
    this.scene.add(rimLight);

    const accentPoint = new THREE.PointLight(0x38bdf8, 1.4, 55);
    accentPoint.position.set(0, 8, 0);
    this.scene.add(accentPoint);
  }

  private createStarfield(): THREE.Points {
    const count = 420;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 90;
      positions[i * 3 + 1] = Math.random() * 34 - 3;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      size: 0.14,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    return new THREE.Points(geo, mat);
  }

  public loadPreset(preset: ClusterPreset): void {
    if (this.disposed) return;

    this.clearGraph();
    this.currentPreset = preset;

    const positions = new Map<string, THREE.Vector3>();
    const total = preset.nodes.length;

    preset.nodes.forEach((node, index) => {
      const pos = node.position
        ? new THREE.Vector3(node.position[0], node.position[1], node.position[2])
        : this.computeFallbackPosition(index, total);
      positions.set(node.id, pos);
      this.createNodeVisual(node, pos, index);
    });

    for (const edge of preset.edges) {
      const srcPos = positions.get(edge.source);
      const dstPos = positions.get(edge.target);
      if (!srcPos || !dstPos) continue;

      const srcNode = preset.nodes.find((n) => n.id === edge.source);
      const dstNode = preset.nodes.find((n) => n.id === edge.target);
      this.createEdgeVisual(srcPos, dstPos, edge.rps, srcNode?.status, dstNode?.status);
    }

    // Re-apply selection highlight if node still exists
    if (this.selectedNodeId && this.nodeVisuals.has(this.selectedNodeId)) {
      this.updateSelectionVisuals();
    } else {
      this.selectedNodeId = null;
    }
  }

  private computeFallbackPosition(index: number, total: number): THREE.Vector3 {
    const angle = (index / Math.max(total, 1)) * Math.PI * 2;
    const radius = 6.5 + (index % 2) * 2.2;
    const y = Math.sin(angle * 2) * 1.8 + 0.8;
    return new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
  }

  private createNodeVisual(
    node: ServiceNode,
    position: THREE.Vector3,
    index: number,
  ): void {
    const group = new THREE.Group();
    group.position.copy(position);
    group.userData.nodeId = node.id;

    const statusColor = STATUS_COLORS[node.status];
    const kindColor = KIND_ACCENT_COLORS[node.kind];

    const coreMesh = this.createProceduralGeometry(node.kind, statusColor, kindColor);
    coreMesh.traverse((child) => {
      child.userData.nodeId = node.id;
    });
    group.add(coreMesh);
    this.clickableTargets.push(coreMesh);

    // Glowing layered cyber-pedestal base beneath each 3D service node
    const pedestalGroup = new THREE.Group();
    pedestalGroup.position.y = -1.16;

    const baseGeo = new THREE.BoxGeometry(2.5, 0.24, 2.5);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0b1222,
      metalness: 0.78,
      roughness: 0.25,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    pedestalGroup.add(baseMesh);

    const trimGeo = new THREE.BoxGeometry(2.62, 0.08, 2.62);
    const trimMat = new THREE.MeshStandardMaterial({
      color: statusColor,
      emissive: statusColor,
      emissiveIntensity: 1.4,
      metalness: 0.3,
      roughness: 0.2,
      transparent: true,
      opacity: 0.92,
    });
    const trimMesh = new THREE.Mesh(trimGeo, trimMat);
    trimMesh.position.y = 0.04;
    pedestalGroup.add(trimMesh);

    const deckGeo = new THREE.BoxGeometry(2.05, 0.06, 2.05);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x111a2e,
      emissive: kindColor,
      emissiveIntensity: 0.22,
      metalness: 0.65,
      roughness: 0.35,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.position.y = 0.14;
    pedestalGroup.add(deckMesh);

    pedestalGroup.traverse((child) => {
      child.userData.nodeId = node.id;
    });
    group.add(pedestalGroup);
    this.clickableTargets.push(pedestalGroup);

    // GLSL Fresnel + energy ring halo
    const rpsFactor = Math.min(2.0, node.rps / 15000);
    const haloGeo = new THREE.SphereGeometry(1.92, 32, 32);
    const haloMat = createNodeHaloMaterial(
      statusColor,
      this.shaderConfig.pulseSpeed,
      this.shaderConfig.glowIntensity,
      node.errorRate,
      rpsFactor,
    );
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.userData.nodeId = node.id;
    group.add(haloMesh);

    // Selection indicator ring
    const ringGeo = new THREE.RingGeometry(1.75, 1.94, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const selectionRing = new THREE.Mesh(ringGeo, ringMat);
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.position.y = -1.36;
    group.add(selectionRing);

    // Floating sprite label
    const label = this.createLabelSprite(node.name, statusColor);
    label.position.set(0, 2.35, 0);
    group.add(label);

    this.graphGroup.add(group);
    this.nodeVisuals.set(node.id, {
      node,
      group,
      coreMesh,
      haloMesh,
      selectionRing,
      baseY: position.y,
      phase: index * 0.85,
    });
  }

  private createProceduralGeometry(
    kind: NodeKind,
    statusColor: number,
    kindColor: number,
  ): THREE.Object3D {
    const baseMat = new THREE.MeshStandardMaterial({
      color: kindColor,
      emissive: statusColor,
      emissiveIntensity: 0.42,
      metalness: 0.65,
      roughness: 0.25,
    });

    switch (kind) {
      case 'gateway': {
        const geo = new THREE.TorusKnotGeometry(0.88, 0.26, 96, 16);
        return new THREE.Mesh(geo, baseMat);
      }
      case 'service': {
        const geo = new THREE.IcosahedronGeometry(1.08, 1);
        return new THREE.Mesh(geo, baseMat);
      }
      case 'database': {
        const dbGroup = new THREE.Group();
        const discGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.34, 32);
        const ringGeo = new THREE.TorusGeometry(0.97, 0.04, 12, 32);
        const ringMat = new THREE.MeshBasicMaterial({ color: statusColor });

        [-0.48, 0, 0.48].forEach((yOffset, i) => {
          const disc = new THREE.Mesh(discGeo, baseMat);
          disc.position.y = yOffset;
          dbGroup.add(disc);
          if (i < 2) {
            const sep = new THREE.Mesh(ringGeo, ringMat);
            sep.rotation.x = Math.PI / 2;
            sep.position.y = yOffset + 0.24;
            dbGroup.add(sep);
          }
        });
        return dbGroup;
      }
      case 'queue': {
        const queueGroup = new THREE.Group();
        const boxGeo = new THREE.BoxGeometry(1.55, 1.0, 1.55);
        const box = new THREE.Mesh(boxGeo, baseMat);
        queueGroup.add(box);

        const edgesGeo = new THREE.EdgesGeometry(boxGeo);
        const edgesMat = new THREE.LineBasicMaterial({
          color: statusColor,
          transparent: true,
          opacity: 0.85,
        });
        queueGroup.add(new THREE.LineSegments(edgesGeo, edgesMat));
        return queueGroup;
      }
      case 'ai': {
        const aiGroup = new THREE.Group();
        const octGeo = new THREE.OctahedronGeometry(1.22, 0);
        const oct = new THREE.Mesh(octGeo, baseMat);
        aiGroup.add(oct);

        const wireGeo = new THREE.OctahedronGeometry(1.38, 0);
        const wireMat = new THREE.MeshBasicMaterial({
          color: statusColor,
          wireframe: true,
          transparent: true,
          opacity: 0.4,
        });
        aiGroup.add(new THREE.Mesh(wireGeo, wireMat));
        return aiGroup;
      }
      case 'cache':
      default: {
        const geo = new THREE.DodecahedronGeometry(1.02, 0);
        return new THREE.Mesh(geo, baseMat);
      }
    }
  }

  private createLabelSprite(text: string, statusColor: number): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 112;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Pill background
      ctx.fillStyle = 'rgba(10, 16, 30, 0.82)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
      ctx.lineWidth = 3;
      this.roundRect(ctx, 16, 18, 480, 76, 22);
      ctx.fill();
      ctx.stroke();

      // Status dot
      const hex = `#${statusColor.toString(16).padStart(6, '0')}`;
      ctx.fillStyle = hex;
      ctx.beginPath();
      ctx.arc(54, 56, 11, 0, Math.PI * 2);
      ctx.fill();

      // Node name
      ctx.fillStyle = '#f1f5f9';
      ctx.font = '600 32px Inter, system-ui, -apple-system, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(text.slice(0, 22), 82, 57);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(4.6, 1.0, 1);
    return sprite;
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  private createEdgeVisual(
    srcPos: THREE.Vector3,
    dstPos: THREE.Vector3,
    rps: number,
    srcStatus: NodeStatus = 'healthy',
    dstStatus: NodeStatus = 'healthy',
  ): void {
    const mid = srcPos.clone().add(dstPos).multiplyScalar(0.5);
    const distance = srcPos.distanceTo(dstPos);
    mid.y += Math.min(4.0, distance * 0.22 + 0.9);

    const curve = new THREE.QuadraticBezierCurve3(srcPos, mid, dstPos);

    let edgeColor = 0x38bdf8;
    if (srcStatus === 'critical' || dstStatus === 'critical') {
      edgeColor = STATUS_COLORS.critical;
    } else if (srcStatus === 'degraded' || dstStatus === 'degraded') {
      edgeColor = STATUS_COLORS.degraded;
    }

    const tubeGeo = new THREE.TubeGeometry(curve, 28, 0.042, 8, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    this.graphGroup.add(tubeMesh);

    // Animated 3D packet flow spheres along the Bezier curve
    const packetGeo = new THREE.SphereGeometry(0.14, 12, 12);
    const packetMat = new THREE.MeshBasicMaterial({
      color: edgeColor === 0x38bdf8 ? 0x67e8f9 : edgeColor,
    });

    const speed = Math.min(0.65, 0.16 + (rps / 40000) * 0.35);
    const packets = [0, 0.5].map((offset) => {
      const mesh = new THREE.Mesh(packetGeo, packetMat);
      mesh.position.copy(curve.getPointAt(offset));
      this.graphGroup.add(mesh);
      return { mesh, progress: offset, speed };
    });

    this.edgeVisuals.push({ curve, packets });
  }

  public flyToNode(nodeId: string): void {
    const visual = this.nodeVisuals.get(nodeId);
    if (!visual) return;

    this.selectNode(nodeId);

    const targetPos = visual.group.position.clone();
    const cameraDest = targetPos.clone().add(new THREE.Vector3(0, 3.6, 7.8));

    gsap.killTweensOf(this.camera.position);
    gsap.killTweensOf(this.controls.target);

    gsap.to(this.camera.position, {
      x: cameraDest.x,
      y: cameraDest.y,
      z: cameraDest.z,
      duration: 1.15,
      ease: 'power3.inOut',
    });

    gsap.to(this.controls.target, {
      x: targetPos.x,
      y: targetPos.y,
      z: targetPos.z,
      duration: 1.15,
      ease: 'power3.inOut',
      onUpdate: () => this.controls.update(),
    });
  }

  public resetCamera(): void {
    gsap.killTweensOf(this.camera.position);
    gsap.killTweensOf(this.controls.target);

    gsap.to(this.camera.position, {
      x: DEFAULT_CAMERA_POS.x,
      y: DEFAULT_CAMERA_POS.y,
      z: DEFAULT_CAMERA_POS.z,
      duration: 1.0,
      ease: 'power3.inOut',
    });

    gsap.to(this.controls.target, {
      x: DEFAULT_TARGET_POS.x,
      y: DEFAULT_TARGET_POS.y,
      z: DEFAULT_TARGET_POS.z,
      duration: 1.0,
      ease: 'power3.inOut',
      onUpdate: () => this.controls.update(),
    });
  }

  public setControlMode(mode: 'orbit' | 'pan' | 'zoom'): void {
    this.controls.enableRotate = true;
    this.controls.enablePan = true;
    this.controls.enableZoom = true;

    if (mode === 'orbit') {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    } else if (mode === 'pan') {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    } else {
      this.controls.mouseButtons.LEFT = THREE.MOUSE.DOLLY;
    }
    this.controls.update();
  }

  public setShaderConfig(cfg: Partial<ShaderConfig>): void {
    if (typeof cfg.pulseSpeed === 'number') {
      this.shaderConfig.pulseSpeed = cfg.pulseSpeed;
    }
    if (typeof cfg.glowIntensity === 'number') {
      this.shaderConfig.glowIntensity = cfg.glowIntensity;
    }

    for (const visual of this.nodeVisuals.values()) {
      const { uniforms } = visual.haloMesh.material;
      uniforms.uPulseSpeed.value = this.shaderConfig.pulseSpeed;
      uniforms.uGlowIntensity.value = this.shaderConfig.glowIntensity;
    }
  }

  public selectNode(nodeId: string | null): void {
    this.selectedNodeId = nodeId;
    this.updateSelectionVisuals();

    if (!this.onNodeSelect) return;
    if (!nodeId || !this.currentPreset) {
      this.onNodeSelect(null);
      return;
    }
    const found = this.currentPreset.nodes.find((n) => n.id === nodeId) ?? null;
    this.onNodeSelect(found);
  }

  public getSelectedNodeId(): string | null {
    return this.selectedNodeId;
  }

  private updateSelectionVisuals(): void {
    for (const [id, visual] of this.nodeVisuals.entries()) {
      const mat = visual.selectionRing.material as THREE.MeshBasicMaterial;
      mat.opacity = id === this.selectedNodeId ? 0.9 : 0.0;
    }
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 6) return; // Ignore orbit drags

    const nodeId = this.raycastNodeId(event);
    this.selectNode(nodeId);
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const nodeId = this.raycastNodeId(event);
    this.renderer.domElement.style.cursor = nodeId ? 'pointer' : 'grab';
  };

  private raycastNodeId(event: PointerEvent): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.clickableTargets, true);
    if (hits.length === 0) return null;

    const hitId = hits[0].object.userData.nodeId;
    return typeof hitId === 'string' ? hitId : null;
  }

  public resize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const delta = Math.min(this.clock.getDelta(), 0.1);
    const elapsed = this.clock.elapsedTime;

    this.cyberGridMaterial.uniforms.uTime.value = elapsed;
    this.starfield.rotation.y = elapsed * 0.015;

    for (const visual of this.nodeVisuals.values()) {
      visual.haloMesh.material.uniforms.uTime.value = elapsed;
      visual.coreMesh.rotation.y += delta * 0.42;
      visual.group.position.y =
        visual.baseY + Math.sin(elapsed * 1.4 + visual.phase) * 0.14;
      if (visual.node.id === this.selectedNodeId) {
        visual.selectionRing.rotation.z += delta * 0.9;
      }
    }

    for (const edge of this.edgeVisuals) {
      for (const packet of edge.packets) {
        packet.progress = (packet.progress + delta * packet.speed) % 1;
        packet.mesh.position.copy(edge.curve.getPointAt(packet.progress));
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private clearGraph(): void {
    this.nodeVisuals.clear();
    this.edgeVisuals.length = 0;
    this.clickableTargets = [];

    this.disposeObjectTree(this.graphGroup);
    while (this.graphGroup.children.length > 0) {
      this.graphGroup.remove(this.graphGroup.children[0]);
    }
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Points) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => this.disposeMaterial(m));
        } else if (obj.material) {
          this.disposeMaterial(obj.material);
        }
      } else if (obj instanceof THREE.Sprite) {
        this.disposeMaterial(obj.material);
      }
    });
  }

  private disposeMaterial(mat: THREE.Material): void {
    if ('map' in mat && mat.map instanceof THREE.Texture) {
      mat.map.dispose();
    }
    mat.dispose();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    cancelAnimationFrame(this.rafId);
    gsap.killTweensOf(this.camera.position);
    gsap.killTweensOf(this.controls.target);

    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);

    this.clearGraph();
    this.disposeObjectTree(this.scene);
    this.controls.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
