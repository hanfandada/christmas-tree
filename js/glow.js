import * as THREE from 'three';

/**
 * "发光体"材质（#24 的统一语言）。
 *
 * 场景里的树是**光**——自发光、泛光、通体通透；礼物原来是 PBR 实体，
 * 被一盏方向光照亮、有暗面、有硬边。两套渲染语言摆在一起，就像两个场景拼的。
 *
 * 这里定一条风格锚点：**场景里没有"受光物"，只有"发光物"。**
 * 所以物体不再用真实光照，而是：
 *
 *   1. 自发光：材质颜色直接就是它发出来的光（不需要灯）
 *   2. 菲涅尔亮边：掠射角越亮，轮廓勾出一条亮边——和树上的光丝同一个语言
 *   3. 半透明：能隐约看到后面的东西，"光做的"才有通透感
 *   4. 外晕：同一份几何体沿法线撑开一圈、背面剔除、加法混合 → 一圈光晕
 *
 * 亮边会过曝（>1）送进泛光，所以不需要另画一层 glow。
 */

const VERTEX = /* glsl */ `
  uniform float uExpand;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying float vHeight;

  void main() {
    // 沿法线撑开：同一份几何体拉出一圈"外晕"的壳
    vec3 p = position + normal * uExpand;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    vHeight = position.y;
    gl_Position = projectionMatrix * mv;
  }
`;

/** 本体：自发光 + 菲涅尔亮边 + 半透明 */
const FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uCore;
  uniform float uRim;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uPulse;

  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float ndv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
    float rim = pow(1.0 - ndv, 2.2);

    // 极慢的呼吸，和整棵树一个节奏
    float breathe = 0.9 + 0.1 * sin(uTime * 1.1 + uPulse);

    vec3 col = uColor * (uCore + uRim * rim) * breathe;
    float alpha = clamp(uAlpha + rim * 0.3, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

/** 外晕壳：只有亮边，加法混合 */
const FRAGMENT_HALO = /* glsl */ `
  uniform vec3 uColor;
  uniform float uRim;
  uniform float uTime;
  uniform float uPulse;

  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float ndv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
    float rim = pow(1.0 - ndv, 2.0);
    float breathe = 0.9 + 0.1 * sin(uTime * 1.1 + uPulse);
    gl_FragColor = vec4(uColor * uRim * rim * breathe, rim * 0.45);
  }
`;

function shared(color) {
  return {
    uColor: { value: color.clone() },
    uCore: { value: 0.3 },
    uRim: { value: 1.7 },
    uAlpha: { value: 0.78 },
    uTime: { value: 0 },
    uPulse: { value: Math.random() * Math.PI * 2 },
    uExpand: { value: 0 },
  };
}

/**
 * 一个发光体（本体的材质）。
 * 颜色给的是"它发出来的光"，不是"它反射的颜色"。
 */
export function createGlowBody(color, { core = 0.3, rim = 1.7, alpha = 0.78, pulse } = {}) {
  const uniforms = shared(color);
  uniforms.uCore.value = core;
  uniforms.uRim.value = rim;
  uniforms.uAlpha.value = alpha;
  if (pulse !== undefined) uniforms.uPulse.value = pulse;

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: true,
    blending: THREE.NormalBlending,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  return { material, uniforms };
}

/** 同一个几何体的一圈外晕（背面剔除 + 加法混合 + 法线撑开） */
export function createGlowHalo(color, { rim = 0.3, expand = 0.018, pulse } = {}) {
  const uniforms = shared(color);
  uniforms.uRim.value = rim;
  uniforms.uExpand.value = expand;
  if (pulse !== undefined) uniforms.uPulse.value = pulse;

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT_HALO,
  });
  return { material, uniforms };
}

/** 给一组 (geometry, color) 建出"本体 + 外晕"两套网格，并登记要统一更新的 uniform */
export function createGlowPair(geometry, color, options = {}) {
  const body = createGlowBody(color, options);
  const halo = createGlowHalo(color, options);

  const bodyMesh = new THREE.Mesh(geometry, body.material);
  bodyMesh.renderOrder = 5;

  const haloMesh = new THREE.Mesh(geometry, halo.material);
  haloMesh.renderOrder = 4;
  haloMesh.frustumCulled = true;

  return { bodyMesh, haloMesh, uniforms: [body.uniforms, halo.uniforms] };
}
