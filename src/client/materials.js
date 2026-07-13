/**
 * Chunk materials: a custom shader combines the baked per-vertex voxel light
 * (block channel + sky channel) with the time-of-day sun level:
 *   brightness = max(blockLight, skyLight * sunLevel)
 * plus per-vertex shade (face direction x ambient occlusion), tint colors
 * (grass/foliage/redstone power) and classic distance fog.
 */
import * as THREE from 'three';

const VERT = /* glsl */ `
  attribute vec2 lightAttr;
  attribute float shade;
  attribute vec3 tint;
  varying vec2 vUv;
  varying vec2 vLight;
  varying float vShade;
  varying vec3 vTint;
  varying float vFogDepth;
  void main() {
    vUv = uv;
    vLight = lightAttr;
    vShade = shade;
    vTint = tint;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vFogDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D map;
  uniform float sunLevel;
  uniform vec3 fogColor;
  uniform float fogNear;
  uniform float fogFar;
  uniform float alphaTest;
  uniform float opacity;
  varying vec2 vUv;
  varying vec2 vLight;
  varying float vShade;
  varying vec3 vTint;
  varying float vFogDepth;
  void main() {
    vec4 tex = texture2D(map, vUv);
    if (tex.a < alphaTest) discard;
    float lum = max(vLight.x, vLight.y * sunLevel);
    float brightness = 0.03 + 0.97 * pow(lum, 1.45);
    vec3 color = tex.rgb * vTint * brightness * vShade;
    float fogF = smoothstep(fogNear, fogFar, vFogDepth);
    color = mix(color, fogColor, fogF);
    gl_FragColor = vec4(color, tex.a * opacity);
  }
`;

export function createMaterials(atlasCanvas, viewDistanceBlocks) {
  const texture = new THREE.CanvasTexture(atlasCanvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;

  const uniforms = {
    map: { value: texture },
    sunLevel: { value: 1 },
    fogColor: { value: new THREE.Color(0x9fc8ec) },
    fogNear: { value: viewDistanceBlocks * 0.55 },
    fogFar: { value: viewDistanceBlocks * 0.98 }
  };

  const opaque = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { ...uniforms, alphaTest: { value: 0.5 }, opacity: { value: 1 } },
    side: THREE.FrontSide
  });

  const water = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { ...uniforms, alphaTest: { value: 0.01 }, opacity: { value: 0.82 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  return { opaque, water, texture, uniforms };
}
