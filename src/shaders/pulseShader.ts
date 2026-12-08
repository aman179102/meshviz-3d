import * as THREE from 'three';

export const NODE_HALO_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPulseSpeed;
  uniform float uRpsFactor;

  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vLocalPos = position;

    float breathe = 1.0 + 0.03 * sin(uTime * uPulseSpeed * 2.0 + uRpsFactor * 2.0);
    vec3 displaced = position * breathe;

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);

    gl_Position = projectionMatrix * mvPosition;
  }
`;

export const NODE_HALO_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uPulseSpeed;
  uniform float uGlowIntensity;
  uniform float uErrorRate;
  uniform float uRpsFactor;

  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  varying vec2 vUv;

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(vViewDir);

    // Fresnel rim glow
    float ndotv = clamp(abs(dot(normal, viewDir)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.35);

    // Animated horizontal energy rings reacting to RPS & pulseSpeed
    float speed = uPulseSpeed * (1.1 + clamp(uRpsFactor, 0.0, 2.0) * 0.65);
    float wave = sin(vLocalPos.y * 6.5 - uTime * speed);
    float rings = smoothstep(0.62, 1.0, wave) * 0.55;

    // Secondary subtle pulse
    float pulse = 0.74 + 0.26 * sin(uTime * speed * 1.6 + vUv.x * 3.14159);

    // High-frequency instability shimmer when errorRate > 0
    float errNorm = clamp(uErrorRate / 25.0, 0.0, 1.0);
    float errShimmer = 1.0 + errNorm * 0.4 * sin(uTime * 16.0 + vLocalPos.x * 8.0);

    float intensity = (fresnel * 0.9 + rings * (0.3 + fresnel * 0.7)) * pulse * uGlowIntensity * errShimmer;
    float alpha = clamp(intensity, 0.0, 0.92);

    vec3 finalColor = uColor * (1.05 + rings * 0.65 + fresnel * 0.45);
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

export const CYBER_GRID_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const CYBER_GRID_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uGridColor;
  uniform vec3 uAccentColor;
  uniform float uOpacity;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  float gridLine(vec2 coord, float spacing, float thickness) {
    vec2 p = abs(fract(coord / spacing - 0.5) - 0.5) * spacing;
    float d = min(p.x, p.y);
    return 1.0 - smoothstep(0.0, thickness, d);
  }

  void main() {
    float minor = gridLine(vWorldPos.xz, 2.0, 0.055) * 0.45;
    float major = gridLine(vWorldPos.xz, 10.0, 0.09) * 0.95;
    float grid = max(minor, major);

    float dist = length(vWorldPos.xz);
    float radialFade = 1.0 - smoothstep(14.0, 56.0, dist);

    // Sweeping radar energy ring
    float sweep = smoothstep(0.75, 1.0, sin(dist * 0.32 - uTime * 1.4));
    vec3 color = mix(uGridColor, uAccentColor, sweep * 0.65 + major * 0.25);

    float alpha = (grid * 0.75 + sweep * 0.09) * radialFade * uOpacity;
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.85));
  }
`;

export function createNodeHaloMaterial(
  colorHex: number | string,
  pulseSpeed = 1.4,
  glowIntensity = 1.2,
  errorRate = 0,
  rpsFactor = 0.5,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: NODE_HALO_VERTEX,
    fragmentShader: NODE_HALO_FRAGMENT,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uPulseSpeed: { value: pulseSpeed },
      uGlowIntensity: { value: glowIntensity },
      uErrorRate: { value: errorRate },
      uRpsFactor: { value: rpsFactor },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

export function createCyberGridMaterial(
  gridColor: number | string = '#1e3a5f',
  accentColor: number | string = '#06b6d4',
  opacity = 0.75,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CYBER_GRID_VERTEX,
    fragmentShader: CYBER_GRID_FRAGMENT,
    uniforms: {
      uTime: { value: 0 },
      uGridColor: { value: new THREE.Color(gridColor) },
      uAccentColor: { value: new THREE.Color(accentColor) },
      uOpacity: { value: opacity },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
