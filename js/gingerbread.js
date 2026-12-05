import * as THREE from 'three';
import { PLATFORM_TOP } from './platform.js';

/**
 * 圆台外圈的姜饼屋（issue #17）。
 *
 * 为什么不能做成实体模型：15 号 issue 已经踩过一次——满屏粒子中间出现一块
 * Mesh，立刻像塑料。可姜饼屋又天生是"实心"的东西，全画成发光的线就变成
 * 水晶小屋，也不对。所以这里拆成两层：
 *
 *   1. 墙体和屋面的**填充点**：普通混合的深棕。它负责"这是一块实心的东西"，
 *      同时会把底下的圆台粒子压暗——在满屏加法混合的世界里，想让东西变暗
 *      只有这一个办法（加法混合加不出黑）。
 *   2. 棱线、糖霜、窗、烟囱：加法混合的暖光，和礼物盒同一套画法
 *      （亮芯 + 外晕），所以它和满屏粒子是一家的。
 *
 * 两层的先后不能反：填充在下（renderOrder 4）、光在上（6）。
 * 反过来的话深棕会把糖霜压成灰的。
 *
 * 位置：外圈那两个角度上原本是礼物盒，现在腾出来给屋子。
 * 高度压在 0.8 上下，不越过第一层树枝，脚边有个小屋的尺度就够了。
 */

const rand = (min, max) => min + Math.random() * (max - min);

/* 屋子在局部坐标里的尺寸：原点在底面中心，y 向上 */
const HALF_W = 0.27; // 墙的半宽（屋脊方向）
const HALF_D = 0.22; // 墙的半深
const WALL_H = 0.34; // 墙高
const ROOF_H = 0.27; // 屋脊比墙顶高多少
const EAVE = 0.055; // 屋檐外挑

const C = {
  body: new THREE.Color(0x8b4d22), // 姜饼本体（普通混合的那一层）
  bodyDeep: new THREE.Color(0x46230e), // 墙根，背光
  roof: new THREE.Color(0x8f5527), // 屋面朝上，比墙面亮一档
  edge: new THREE.Color(0xa8692c), // 棱线（加色，暗一点的暖棕）
  shadow: new THREE.Color(0x120a05), // 屋子脚下那片暗
  icing: new THREE.Color(0xfff1dc), // 糖霜
  window: new THREE.Color(0xffb357), // 窗里的暖光
  sugar: [0xe0503f, 0x2f9c6a, 0xffd08a, 0xfff1dc], // 屋顶上的糖粒
};

/**
 * 两座屋子的位置。
 *
 * 都摆在前半圈、左右各一：正中间那一小段是底部文案的地盘（`gifts.js` 里
 * 本来就避开了），屋子放在那里会和字打架。
 * 前左（x 负）小一点，前右（x 正）大一点，两边不对称才不像复制粘贴。
 */
export const HOUSES = [
  { angle: 0.62, radius: 5.3, scale: 1.95, yaw: -0.14, block: 1.7 },
  { angle: Math.PI - 0.62, radius: 5.5, scale: 1.55, yaw: 0.18, block: 1.4 },
].map((h) => ({
  ...h,
  x: Math.cos(h.angle) * h.radius,
  z: Math.sin(h.angle) * h.radius,
}));

/**
 * 礼物盒不要摆到屋子脚下。
 *
 * 直接把这些位置空出来会留下一圈突兀的洞，所以 `gifts.js` 那边是"重试到
 * 有空位为止"，这里只负责回答"这个点在不在屋子占的地方里"。
 */
export function gingerbreadBlockedAt(x, z) {
  return HOUSES.some((h) => (x - h.x) ** 2 + (z - h.z) ** 2 < h.block * h.block);
}

/* ------------------------------------------------------------------ *
 * 攒点
 * ------------------------------------------------------------------ */

function makeBuffers() {
  return { pos: [], col: [], size: [], phase: [], alpha: [] };
}

const lerp3 = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

function push(buf, p, color, size, alpha) {
  buf.pos.push(p[0], p[1], p[2]);
  buf.col.push(color.r, color.g, color.b);
  buf.size.push(size);
  buf.phase.push(Math.random() * Math.PI * 2);
  buf.alpha.push(alpha);
}

/** 一条棱线：一串点，每颗再带一颗大而暗的外晕（和礼物盒同一个配方） */
function line(buf, from, to, color, { points = 10, size = 1.25, alpha = 1, halo = 0.5 } = {}) {
  for (let i = 0; i <= points; i++) {
    const p = lerp3(from, to, i / points);
    push(buf, p, color, size * rand(0.86, 1.16), alpha);
    if (halo > 0) {
      push(
        buf,
        p,
        color.clone().multiplyScalar(halo),
        size * 2.1,
        alpha * 0.55
      );
    }
  }
}

/** 把局部坐标搬到世界：先缩放，再绕 Y 转，最后平移 */
function makeFrame({ x, z, scale, yaw }) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return (lx, ly, lz) => [
    x + (lx * cos - lz * sin) * scale,
    PLATFORM_TOP + ly * scale,
    z + (lx * sin + lz * cos) * scale,
  ];
}

/* ------------------------------------------------------------------ *
 * 一座屋子
 * ------------------------------------------------------------------ */

function addHouse(body, glow, smoke, house) {
  const P = makeFrame(house);

  const ridgeY = WALL_H + ROOF_H;
  const eaveX = HALF_W + EAVE;
  /**
   * 屋脊沿 **Z 轴**（纵深方向）跑，山墙朝前。
   *
   * 这一点决定了"是不是一座房子"：屋脊要是横着（沿 X），从正面看过去
   * 只剩一堵平墙加一条屋顶线，怎么调都像个盒子。山墙朝前才看得到那个三角。
   */
  const roofY = (x) => ridgeY - (ROOF_H + 0.01) * (Math.abs(x) / eaveX);

  /* ---- 1. 实体填充：普通混合的棕 ---- */

  // 四面墙。点要够密够大才会糊成一片「面」，
  // 稀疏的深棕点在黑背景上等于没有，房子就只剩一圈围栏
  for (let i = 0; i < 360; i++) {
    const u = rand(-1, 1);
    const v = rand(0, 1);
    const side = i % 4;
    let p;
    if (side === 0) p = P(u * HALF_W, v * WALL_H, HALF_D);
    else if (side === 1) p = P(u * HALF_W, v * WALL_H, -HALF_D);
    else if (side === 2) p = P(HALF_W, v * WALL_H, u * HALF_D);
    else p = P(-HALF_W, v * WALL_H, u * HALF_D);
    // 越靠下越暗：墙根是背光的
    push(body, p, C.body.clone().lerp(C.bodyDeep, 1 - v), rand(1.2, 2.2), 0.5);
  }

  // 两个坡屋面，比墙面亮一档
  for (let i = 0; i < 300; i++) {
    const z = rand(-HALF_D, HALF_D);
    const x = rand(-eaveX, eaveX);
    push(body, P(x, roofY(x), z), C.body.clone().lerp(C.roof, 0.55), rand(1.2, 2.2), 0.5);
  }

  // 前后两片山墙三角
  for (let i = 0; i < 120; i++) {
    const x = rand(-HALF_W, HALF_W);
    const y = rand(WALL_H, roofY(x));
    push(body, P(x, y, HALF_D), C.body, rand(1.1, 2.0), 0.45);
    push(body, P(x, y, -HALF_D), C.body, rand(1.1, 2.0), 0.45);
  }

  // 屋子脚下的一小片暗：圆台上全是加法混合的亮点，屋子是普通混合的棕，
  // 不先把地面压暗，它就是一坨糊在亮背景上的土色。铺一圈近黑的点当"影子"
  const shadowR = Math.max(HALF_W, HALF_D) * 2.1;
  for (let i = 0; i < 120; i++) {
    const a = rand(0, Math.PI * 2);
    const r = Math.sqrt(Math.random()) * shadowR;
    const p = P(Math.cos(a) * r, 0.004, Math.sin(a) * r);
    // 中心更实、边缘化开
    const edge = 1 - r / shadowR;
    push(body, p, C.shadow, rand(2.4, 3.8), 0.32 + edge * 0.34);
  }

  /* ---- 2. 棱线 ---- */

  // 墙的四条竖棱
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      line(glow, P(sx * HALF_W, 0, sz * HALF_D), P(sx * HALF_W, WALL_H, sz * HALF_D), C.edge, {
        points: 7,
        size: 0.9,
        halo: 0.26,
      });
    }
  }
  // 屋脊（沿 Z）
  line(glow, P(0, ridgeY, -HALF_D), P(0, ridgeY, HALF_D), C.edge, { points: 10, size: 1.25, halo: 0.45 });
  // 两条侧檐（沿 Z）
  for (const sx of [-1, 1]) {
    line(glow, P(sx * eaveX, roofY(sx * eaveX), -HALF_D), P(sx * eaveX, roofY(sx * eaveX), HALF_D), C.edge, {
      points: 10,
      size: 1.05,
      halo: 0.36,
    });
  }
  // 四条斜脊：前后山墙各两条，斜着往屋脊收
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      line(glow, P(sx * eaveX, roofY(sx * eaveX), sz * HALF_D), P(0, ridgeY, sz * HALF_D), C.edge, {
        points: 9,
        size: 1.0,
        halo: 0.32,
      });
    }
  }

  /* ---- 3. 糖霜：沿前山墙那两条斜脊往下淌 ---- */

  const faceZ = HALF_D + 0.004;
  for (const sx of [-1, 1]) {
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const x = sx * eaveX * (1 - i / n);
      const y = roofY(x) + 0.012;
      push(glow, P(x, y, faceZ), C.icing, rand(1.4, 1.9), 0.75);
      // 每隔几颗挂一滴
      if (i % 4 === 0 && i > 0) {
        for (let j = 0; j < 3; j++) {
          push(
            glow,
            P(x + rand(-0.012, 0.012), y - (j + 1) * 0.02, faceZ),
            C.icing,
            rand(1.0, 1.6),
            0.55 - j * 0.15
          );
        }
      }
    }
  }
  // 屋脊上也压一条
  for (let i = 0; i <= 12; i++) {
    const z = (-1 + (2 * i) / 12) * HALF_D;
    push(glow, P(0, ridgeY + 0.012, z), C.icing, rand(1.3, 1.8), 0.66);
  }
  // 两条侧檐上的糖霜
  for (const sx of [-1, 1]) {
    for (let i = 0; i <= 12; i++) {
      const z = (-1 + (2 * i) / 12) * HALF_D;
      push(glow, P(sx * eaveX, roofY(sx * eaveX) + 0.01, z), C.icing, rand(1.2, 1.7), 0.55);
    }
  }

  /* ---- 4. 窗和门（"有人住"的全部信息量都在这里） ---- */

  const winY = 0.2;
  const winW = 0.058;
  const winH = 0.052;
  // 窗框
  const winCorners = [
    [-winW, winY - winH], [winW, winY - winH], [winW, winY + winH], [-winW, winY + winH],
  ];
  for (let i = 0; i < 4; i++) {
    const a = winCorners[i];
    const b = winCorners[(i + 1) % 4];
    line(glow, P(a[0], a[1], faceZ), P(b[0], b[1], faceZ), C.icing, { points: 4, size: 0.9, halo: 0 });
  }
  // 窗里的光
  push(glow, P(0, winY, faceZ), C.window, 2.6, 0.8);
  for (let i = 0; i < 8; i++) {
    push(
      glow,
      P(rand(-winW * 0.75, winW * 0.75), winY + rand(-winH * 0.75, winH * 0.75), faceZ),
      C.window,
      rand(1.3, 2.0),
      0.16
    );
  }
  // 窗光漏到墙上：有这一圈，屋子才像里面点着灯
  for (let i = 0; i < 14; i++) {
    push(glow, P(rand(-0.12, 0.12), winY + rand(-0.12, -0.02), faceZ), C.window, rand(1.6, 2.6), 0.08);
  }

  // 门：一扇窄拱，只勾轮廓
  const doorW = 0.05;
  const doorH = 0.14;
  const doorX = -0.135;
  line(glow, P(doorX, 0.005, faceZ), P(doorX, doorH, faceZ), C.icing, { points: 5, size: 0.85, halo: 0 });
  line(glow, P(doorX + doorW, 0.005, faceZ), P(doorX + doorW, doorH, faceZ), C.icing, { points: 5, size: 0.85, halo: 0 });
  for (let i = 0; i <= 6; i++) {
    const a = Math.PI * (i / 6);
    push(
      glow,
      P(doorX + doorW / 2 + Math.cos(a) * (doorW / 2), doorH + Math.sin(a) * (doorW / 2), faceZ),
      C.icing,
      0.85,
      0.65
    );
  }

  /* ---- 5. 屋顶上的糖粒 ---- */

  for (let i = 0; i < 8; i++) {
    const x = rand(-eaveX * 0.9, eaveX * 0.9);
    const z = rand(-HALF_D * 0.8, HALF_D * 0.8);
    push(glow, P(x, roofY(x) + 0.006, z), new THREE.Color(C.sugar[i % C.sugar.length]), rand(1.5, 2.1), 0.72);
  }

  /* ---- 5.5 屋里透出来的暖光 ---- */

  // 屋子不能只是一块棕色的板子。里面撒一层又大又暗的暖点，
  // 从墙缝和窗户里"透"出来，才像屋里点着灯
  for (let i = 0; i < 16; i++) {
    const p = P(rand(-HALF_W * 0.8, HALF_W * 0.8), rand(0.03, WALL_H * 0.85), rand(-HALF_D * 0.8, HALF_D * 0.8));
    push(glow, p, new THREE.Color(0xffb466), rand(3.0, 5.5), rand(0.05, 0.11));
  }

  /* ---- 6. 烟囱：立在屋脊边上 ---- */

  const chX = 0.12;
  const chZ = -0.06;
  const chBase = roofY(chX) - 0.02;
  const chTop = ridgeY + 0.09;
  const chW = 0.045;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      line(glow, P(chX + sx * chW, chBase, chZ + sz * chW), P(chX + sx * chW, chTop, chZ + sz * chW), C.edge, {
        points: 4,
        size: 0.9,
        halo: 0.2,
      });
    }
  }
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    line(
      glow,
      P(chX + a[0] * chW, chTop, chZ + a[1] * chW),
      P(chX + b[0] * chW, chTop, chZ + b[1] * chW),
      C.icing,
      { points: 3, size: 0.95, halo: 0 }
    );
  }

  /* ---- 7. 白气：从烟囱口慢慢往上飘，循环 ---- */

  const mouth = P(chX, chTop + 0.01, chZ);
  for (let i = 0; i < 26; i++) {
    push(smoke, mouth, C.icing, rand(0.9, 1.4), 1);
    smoke.smoke.push({ speed: rand(0.22, 0.4), phase: Math.random() });
  }
}

/* ------------------------------------------------------------------ *
 * 材质
 * ------------------------------------------------------------------ */

const POINT_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aAlpha;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    // 和礼物盒一样，极轻的漂浮：这些东西是光凝成的，不是硬摆上去的
    p.y += sin(uTime * 0.7 + aPhase * 9.0) * 0.004;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float twinkle = 0.8 + 0.2 * sin(uTime * (1.0 + aPhase * 0.6) + aPhase * 5.0);

    vColor = aColor;
    vAlpha = uOpacity * aAlpha * twinkle * 1.35;
    gl_PointSize = aSize * uPixelRatio * (30.0 / max(0.6, -mv.z));
  }
`;

const POINT_FRAGMENT = /* glsl */ `
  uniform float uGlow;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    float falloff = smoothstep(0.5, 0.0, d);
    float alpha = falloff * vAlpha;
    if (alpha < 0.006) discard;
    gl_FragColor = vec4(vColor * (0.78 + falloff * uGlow), alpha);
  }
`;

function makeMaterial({ additive, glow }) {
  const uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0 },
    uGlow: { value: glow },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: POINT_VERTEX,
    fragmentShader: POINT_FRAGMENT,
  });
  return { material, uniforms };
}

const SMOKE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aSpeed;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // 0 → 1 循环上升：升到头就回到烟囱口，看不出接缝
    float t = fract(uTime * aSpeed + aPhase);
    vec3 p = position;
    p.y += t * 0.3;
    // 越往上散得越开：一缕直上的点看着像天线，散开才像烟
    p.x += sin(uTime * 0.8 + aPhase * 12.0) * 0.09 * t;
    p.z += cos(uTime * 0.6 + aPhase * 9.0) * 0.07 * t;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    vColor = aColor;
    // 头尾都淡：从烟囱口冒出来那一下不该有硬边
    vAlpha = uOpacity * (1.0 - t) * smoothstep(0.0, 0.14, t) * 0.45;
    gl_PointSize = aSize * uPixelRatio * (30.0 / max(0.6, -mv.z)) * (0.8 + t * 2.0);
  }
`;

export function createGingerbread() {
  const body = makeBuffers();
  const glow = makeBuffers();
  const smoke = makeBuffers();
  smoke.smoke = [];

  for (const house of HOUSES) addHouse(body, glow, smoke, house);

  const group = new THREE.Group();

  const layers = [
    { buf: body, additive: false, glow: 0.25, order: 4 },
    { buf: glow, additive: true, glow: 0.7, order: 6 },
  ];

  const parts = [];
  for (const layer of layers) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(layer.buf.pos, 3));
    geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(layer.buf.col, 3));
    geometry.setAttribute('aSize', new THREE.Float32BufferAttribute(layer.buf.size, 1));
    geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(layer.buf.phase, 1));
    geometry.setAttribute('aAlpha', new THREE.Float32BufferAttribute(layer.buf.alpha, 1));
    geometry.computeBoundingSphere();

    const { material, uniforms } = makeMaterial({ additive: layer.additive, glow: layer.glow });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = layer.order;
    group.add(points);
    parts.push({ geometry, material, uniforms });
  }

  // 白气单独一份：它要循环上升，动的是顶点，没法烘进静止的那两层
  const smokeGeometry = new THREE.BufferGeometry();
  smokeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(smoke.pos, 3));
  smokeGeometry.setAttribute('aColor', new THREE.Float32BufferAttribute(smoke.col, 3));
  smokeGeometry.setAttribute('aSize', new THREE.Float32BufferAttribute(smoke.size, 1));
  smokeGeometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(smoke.smoke.map((s) => s.phase), 1));
  smokeGeometry.setAttribute('aSpeed', new THREE.Float32BufferAttribute(smoke.smoke.map((s) => s.speed), 1));
  smokeGeometry.computeBoundingSphere();

  const smokeUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0 },
  };
  const smokeMaterial = new THREE.ShaderMaterial({
    uniforms: smokeUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: SMOKE_VERTEX,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float falloff = smoothstep(0.5, 0.0, d);
        float alpha = falloff * vAlpha;
        if (alpha < 0.006) discard;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
  });
  const smokePoints = new THREE.Points(smokeGeometry, smokeMaterial);
  smokePoints.frustumCulled = false;
  smokePoints.renderOrder = 6;
  group.add(smokePoints);

  return {
    group,

    setReveal(value) {
      for (const part of parts) part.uniforms.uOpacity.value = value;
      smokeUniforms.uOpacity.value = value;
    },

    update(time) {
      for (const part of parts) part.uniforms.uTime.value = time;
      smokeUniforms.uTime.value = time;
    },

    setPixelRatio(value) {
      for (const part of parts) part.uniforms.uPixelRatio.value = value;
      smokeUniforms.uPixelRatio.value = value;
    },

    dispose() {
      for (const part of parts) {
        part.geometry.dispose();
        part.material.dispose();
      }
      smokeGeometry.dispose();
      smokeMaterial.dispose();
    },
  };
}
