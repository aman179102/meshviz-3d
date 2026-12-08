# MeshViz 3D

**Interactive 3D Cloud & Microservice Topology Visualizer** built with **Three.js**, **custom GLSL shaders**, **GSAP camera choreography**, and **TypeScript**.

Explore live microservice meshes in full WebGL 3D, inject cascading latency faults, simulate traffic spikes, inspect per-node telemetry, and fly the camera smoothly to any service — with zero backend dependencies.

<p align="center">
  <img src="assets/demo.gif" alt="MeshViz 3D Interactive Demo — Preset Switching, GSAP Fly-To, GLSL Fault Glow & Sidebar Collapse" width="900" />
</p>

---

## Visual Tour

### Healthy Cluster Topology (`dashboard-3d.png`)
Full-bleed Three.js WebGL canvas with procedural node geometries, GLSL Fresnel energy halos, animated Bezier traffic packets, top KPI HUD, collapsible left control rail, and live right telemetry inspector.

<p align="center">
  <img src="assets/dashboard-3d.png" alt="MeshViz 3D Healthy Cluster View" width="900" />
</p>

### Fault Injection & GSAP Camera Focus (`fault-view.png`)
Clicking **Inject Latency Fault** transitions the highest-load node to `critical` (`#ef4444`) and cascades `degraded` (`#f59e0b`) state to downstream dependencies, triggering high-frequency GLSL error-shimmer while **GSAP** flies the camera cleanly onto the selected service.

<p align="center">
  <img src="assets/fault-view.png" alt="MeshViz 3D Fault Injection & GSAP Camera Focus View" width="900" />
</p>

---

## Key Capabilities

- **3 Production-Grade Cluster Presets**:
  - **Fintech Payment Mesh** (`fintech-payment-mesh`) — Envoy mTLS API Gateway, Auth/JWT, AegisLLM Guard, Fraud ML, Kafka Bus, Raft Ledger DB, and Notification Worker.
  - **io_uring Edge Mesh** (`iouring-edge-mesh`) — Ultra-low-latency Linux `io_uring` ingress plane with eBPF kernel telemetry and sharded storage.
  - **Kubernetes AI Inference Cluster** (`k8s-ai-inference`) — Multi-node GPU inference routing, vector cache, and async orchestration.
- **Custom GLSL Shaders (`src/shaders/pulseShader.ts`)**:
  - `NODE_HALO_VERTEX` & `NODE_HALO_FRAGMENT`: View-dependent Fresnel rim glow, RPS-scaled horizontal energy rings, breathing vertex displacement, and `uErrorRate`-driven instability shimmer.
  - `CYBER_GRID_VERTEX` & `CYBER_GRID_FRAGMENT`: Dual-scale world-space floor grid with radial falloff and an outward-sweeping radar energy ring.
  - Real-time **Pulse Speed** and **Glow Intensity** sliders bound directly to shader uniforms.
- **GSAP Camera Choreography (`src/engine/TopologyScene.ts`)**:
  - Paired `gsap.to` tweens on `camera.position` and `OrbitControls.target` using `power3.inOut` easing (`1.15s` fly-to, `1.0s` camera reset) with `gsap.killTweensOf` interruption safety.
- **Fault & Load Simulation (`src/engine/graphUtils.ts`)**:
  - **Simulate Traffic Spike** & **Inject Latency Fault** with cascading downstream impact and live KPI recalculation (`Active Nodes`, `Throughput RPS`, `Avg p99 Latency`, `Cluster Health %`).
- **Custom JSON Topology Import**:
  - Client-side schema & referential-integrity validation (`parseTopologyJson`) with sample loader and automatic orbital fallback positioning for nodes without explicit `[x, y, z]` coordinates.

---

## Architecture

```mermaid
flowchart LR
    UI["UI Controller<br/>(index.html + src/main.ts)"] -->|loadPreset / flyToNode / setShaderConfig| Scene["TopologyScene<br/>(src/engine/TopologyScene.ts)"]
    UI -->|parseTopologyJson / injectFault / simulateTrafficSpike| Graph["Graph Engine<br/>(src/engine/graphUtils.ts)"]
    Presets["Cluster Presets<br/>(src/data/presets.ts)"] --> UI
    Scene -->|createNodeHaloMaterial / createCyberGridMaterial| Shaders["GLSL Shaders<br/>(src/shaders/pulseShader.ts)"]
    Scene -->|power3.inOut Tweens| GSAP["GSAP"]
    Scene -->|WebGLRenderer + Raycaster| Canvas["3D WebGL Canvas"]
    Canvas -->|onNodeSelect| UI
```

For a deep dive into the procedural geometry builders, shader uniforms, and validation rules, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Quickstart

```bash
# 1. Install dependencies
npm install

# 2. Start Vite dev server
npm run dev

# 3. Run Vitest unit & shader tests
npm test

# 4. Type-check and build production bundle
npm run build

# 5. Preview production build locally
npm run preview
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **3D Engine** | [Three.js](https://threejs.org/) (`WebGLRenderer`, `OrbitControls`, `Raycaster`, `ACESFilmicToneMapping`) |
| **Shaders** | Custom GLSL (`NODE_HALO_*`, `CYBER_GRID_*` via `THREE.ShaderMaterial`) |
| **Animation** | [GSAP](https://gsap.com/) (`power3.inOut` camera & target choreography) |
| **Language & Build** | TypeScript 5.7, Vite 6.1 |
| **Testing & CI** | Vitest 3.0, GitHub Actions (`.github/workflows/ci.yml`) |

---

## Security & Documentation

- Architecture & Rendering Pipeline: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Security Policy & Threat Model: [`SECURITY.md`](SECURITY.md)

---

## Author

Built by **Aman Kumar** (`@aman179102`)
- Portfolio: [https://aman179102.netlify.app/](https://aman179102.netlify.app/)
- GitHub: [https://github.com/aman179102](https://github.com/aman179102)
