import * as THREE from 'three';
import { TREE } from './config.js';

/**
 * 虚焦光斑层（#21 P1 的"景深"）。
 *
 * 梦幻感有一大半来自"景深"：画面里同时有锐的东西和**糊掉的光**。
 * 之前整棵树每个点都一样锐，画面是一张平面的网；这里在树的前后撒一层
 * 又大又暗的散景圆点，它们不对应任何物体，只是"镜头没对上焦的光"。
 *
 * 代价极小：几百个大点，一个 draw call。但它们一出现，画面立刻有前后空气。
 */

const rand = (min, max) => min + Math.random() * (max - min);
const TAU = Math.PI * 2;

/** 极光色系：和树身上的流动色是同一批，光斑才像是从树上溢出来的 */
const COLORS = [0x8f6cf5, 0xffc98a, 0x6fd6c8, 0xff8fa8, 0xd8f6ff];

const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;
  attribute float aDrift;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    // 极慢的漂移：光斑几乎是停着的，但又不完全静止
    p.x += sin(uTime * 0.11 + aPhase) * aDrift;
    p.y += cos(uTime * 0.09 + aPhase * 1.7) * aDrift * 0.6;
    p.z += sin(uTime * 0.07 + aPhase * 2.3) * aDrift * 0.5;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    // 呼吸：亮度的起伏比树慢得多，才像"焦外的光"而不是闪烁的灯
    float breathe = 0.72 + 0.28 * sin(uTime * 0.31 + aPhase * 1.3);

    vColor = aColor;
    vAlpha = aAlpha * uOpacity * breathe;
    // 大小基本固定：焦外的光斑不该跟着距离剧烈缩放
    gl_PointSize = aSize * uPixelRatio * (26.0 / max(0.6, -mv.z)) * 6.0;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    // 散景的边比普通点更"硬"一点，中间反而没那么亮——
    // 真实镜头的光斑是碗状的，不是高斯团
    float disc = smoothstep(0.5, 0.34, d) * 0.7 + smoothstep(0.34, 0.0, d) * 0.3;
    float alpha = disc * vAlpha;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

export function createBokeh({ count = 96 } = {}) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);
  const phase = new Float32Array(count);
  const drift = new Float32Array(count);

  const color = new THREE.Color();
  const top = TREE.baseY + TREE.height;

  for (let i = 0; i < count; i++) {
    // 撒在一个绕树的扁球壳里：树前面、树后面都有，才有前后层次
    const a = rand(0, TAU);
    // 往树身边收一收：光斑是树上的光溢出来的，撒满全屏像噪点
    const r = rand(2.6, 7.2);
    const y = TREE.baseY + rand(-0.6, 1.25) * (top - TREE.baseY) * 0.55;

    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = y;
    // 大多压在树后面：焦外的光应该是背景，不是浮在树前面的脏点
    pos[i * 3 + 2] = Math.sin(a) * r - 4.0;

    color.set(COLORS[(Math.random() * COLORS.length) | 0]);
    col[i * 3] = color.r;
    col[i * 3 + 1] = color.g;
    col[i * 3 + 2] = color.b;

    // 又大又暗：这是"糊掉的光"，不是光源本身
    size[i] = rand(1.0, 2.8);
    alpha[i] = rand(0.06, 0.15);
    phase[i] = rand(0, TAU);
    drift[i] = rand(0.15, 0.55);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geometry.setAttribute('aDrift', new THREE.BufferAttribute(drift, 1));
  geometry.setDrawRange(0, count);
  geometry.computeBoundingSphere();

  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 2;

  const group = new THREE.Group();
  group.add(points);

  return {
    group,

    /** 降档时少画一些光斑 */
    setDrawCount(value) {
      geometry.setDrawRange(0, Math.max(0, Math.min(count, value)));
    },

    setReveal(value) {
      uniforms.uOpacity.value = value;
    },

    update(time) {
      uniforms.uTime.value = time;
    },

    setPixelRatio(value) {
      uniforms.uPixelRatio.value = value;
    },

    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
