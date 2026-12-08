# MeshViz 3D — Architecture & Rendering Pipeline

`MeshViz 3D` is a zero-backend, browser-native 3D cloud & microservice topology visualizer built with **TypeScript**, **Three.js**, **custom GLSL shaders**, and **GSAP** camera choreography.

---

## 1. System Overview

```mermaid
flowchart LR
    UI["UI Layer<br/>(index.html + src/main.ts)"] -->|loadPreset / flyToNode / setShaderConfig| Scene["TopologyScene<br/>(src/engine/TopologyScene.ts)"]
    UI -->|parseTopologyJson / injectFault / simulateTrafficSpike| Graph["Graph Utilities<br/>(src/engine/graphUtils.ts)"]
    Graph -->|ClusterStats + Mutated ClusterPreset| UI
    Presets["Built-in Presets<br/>(src/data/presets.ts)"] --> UI
    Scene -->|createNodeHaloMaterial / createCyberGridMaterial| Shaders["GLSL Shaders<br/>(src/shaders/pulseShader.ts)"]
    Scene -->|gsap.to camera.position & controls.target| GSAP["GSAP Tweens<br/>(power3.inOut)"]
    Scene -->|WebGLRenderer + OrbitControls + Raycaster| Canvas["HTML5 WebGL Canvas"]
    Canvas -->|Pointer Click Event| Scene
    Scene -->|onNodeSelect callback| UI
```

---

## 2. Module Responsibilities

| Module | File | Responsibility |
| :--- | :--- | :--- |
| **Domain Types** | `src/types.ts` | Defines `NodeStatus`, `NodeKind`, `ServiceNode`, `ServiceEdge`, `ClusterPreset`, `ClusterStats`, and `ShaderConfig`. |
| **Cluster Presets** | `src/data/presets.ts` | Ships 3 realistic production topologies: `fintech-payment-mesh`, `iouring-edge-mesh`, and `k8s-ai-inference`. |
| **Graph Engine** | `src/engine/graphUtils.ts` | Pure functions for strict JSON topology validation (`parseTopologyJson`), KPI aggregation (`computeClusterStats`), fault injection (`injectFault`), and traffic spike simulation (`simulateTrafficSpike`). |
| **GLSL Shaders** | `src/shaders/pulseShader.ts` | Exports `NODE_HALO_VERTEX`, `NODE_HALO_FRAGMENT`, `CYBER_GRID_VERTEX`, `CYBER_GRID_FRAGMENT`, and `THREE.ShaderMaterial` factories. |
| **3D Scene Engine** | `src/engine/TopologyScene.ts` | Manages `WebGLRenderer`, `PerspectiveCamera`, `OrbitControls`, procedural node geometries, Bezier edge curves + animated traffic packets, raycasting, and GSAP camera transitions. |
| **UI Controller** | `src/main.ts` | Binds the collapsible left sidebar (`242px` ↔ `70px`, `localStorage`-persisted), top HUD KPI cards, right inspector rail, live GLSL uniform sliders, and custom JSON import modal. |

---

## 3. Procedural 3D Node Geometries

Every `NodeKind` is rendered with a distinct procedural Three.js geometry in `TopologyScene.createProceduralGeometry()` using `MeshStandardMaterial` (`metalness: 0.65`, `roughness: 0.25`) paired with status-driven `emissive` tinting:

- **`gateway`**: `THREE.TorusKnotGeometry(0.88, 0.26, 96, 16)`
- **`service`**: `THREE.IcosahedronGeometry(1.08, 1)`
- **`database`**: Stacked 3-disc `THREE.CylinderGeometry` cylinder array with `THREE.TorusGeometry` separator rings
- **`queue`**: `THREE.BoxGeometry(1.55, 1.0, 1.55)` with wireframe/frame accents
- **`ai`**: Octahedral/polyhedral neural core
- **`cache`**: Compact crystalline/octahedral memory core

Each node group also includes:
1. An outer `THREE.SphereGeometry(1.92, 32, 32)` halo mesh bound to `NODE_HALO_VERTEX` / `NODE_HALO_FRAGMENT` (`THREE.AdditiveBlending`, `depthWrite: false`).
2. A floor selection ring (`THREE.RingGeometry(1.55, 1.72, 48)`) revealed when `selectedNodeId` matches.
3. A floating canvas-rendered `THREE.Sprite` label positioned above the node (`y = 2.35`).

Nodes without explicit `[x, y, z]` coordinates in imported JSON are placed deterministically via `computeFallbackPosition(index, total)` along a dual-radius orbital ring.

---

## 4. Custom GLSL Shader Pipeline (`src/shaders/pulseShader.ts`)

### 4.1 Node Halo Shader (`NODE_HALO_VERTEX` / `NODE_HALO_FRAGMENT`)

- **Vertex Displacement**: Gently breathes the halo sphere radius using:
  ```glsl
  float breathe = 1.0 + 0.03 * sin(uTime * uPulseSpeed * 2.0 + uRpsFactor * 2.0);
  ```
- **Fresnel Rim Glow**: Computes view-dependent rim falloff via `pow(1.0 - abs(dot(normal, viewDir)), 2.35)`.
- **RPS-Driven Energy Rings**: Sweeps horizontal wave bands along `vLocalPos.y` scaled by `uPulseSpeed` and `uRpsFactor`.
- **Error-Rate Instability Shimmer**: When `uErrorRate > 0`, `errNorm = clamp(uErrorRate / 25.0, 0.0, 1.0)` injects a high-frequency `sin(uTime * 16.0 + vLocalPos.x * 8.0)` flicker into the halo intensity, visually signaling degraded (`#f59e0b`) or critical (`#ef4444`) nodes.

### 4.2 Cyber Grid Floor (`CYBER_GRID_VERTEX` / `CYBER_GRID_FRAGMENT`)

- Renders dual-scale anti-aliased world-space grid lines (`2.0` minor spacing, `10.0` major spacing) with radial distance fade (`smoothstep(14.0, 56.0, dist)`).
- Animates an outward-sweeping radar energy ring (`sin(dist * 0.32 - uTime * 1.4)`) blending `uGridColor` (`#1e3a5f`) and `uAccentColor` (`#06b6d4`).

---

## 5. GSAP Camera Choreography

`TopologyScene` coordinates `PerspectiveCamera` and `OrbitControls.target` simultaneously using `gsap.killTweensOf(...)` followed by paired `gsap.to(...)` tweens:

- **`flyToNode(nodeId)`**:
  - Selects the node and computes `cameraDest = targetPos + (0, 3.6, 7.8)`.
  - Animates both `camera.position` and `controls.target` over `1.15s` with `ease: 'power3.inOut'`, calling `this.controls.update()` on every frame.
- **`resetCamera()`**:
  - Smoothly returns `camera.position` to `(0, 15, 24)` and `controls.target` to `(0, 0, 0)` over `1.0s` (`ease: 'power3.inOut'`).

---

## 6. JSON Topology Validation & Fault Simulation (`src/engine/graphUtils.ts`)

- **`parseTopologyJson(raw)`**:
  - Enforces non-empty `nodes` array, valid `edges` array, unique string `id`s, valid `NodeKind` and `NodeStatus` enums, finite non-negative `rps` / `latencyMs` / `errorRate`, optional 3-element numeric `position` tuple, and strict referential integrity (`source` and `target` must exist in `nodes`, with self-loops rejected).
- **`injectFault(preset, nodeId?)`**:
  - Targets a specific node (or selects the highest-RPS healthy/non-critical node), transitions it to `critical` with elevated `latencyMs` and `errorRate`, and degrades downstream/adjacent nodes to model cascading microservice failure.
- **`simulateTrafficSpike(preset)`**:
  - Multiplies cluster RPS and latency under load and updates node statuses accordingly.
