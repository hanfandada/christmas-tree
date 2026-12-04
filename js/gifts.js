import * as THREE from 'three';
import { PLATFORM_TOP } from './platform.js';

const GOLD = new THREE.Color(0xffd08a);
const SNOW = new THREE.Color(0xeaf4ff);
const SHADOW = new THREE.Color(0x0d0704);

/**
 * 圆台上的礼物。
 *
 * 之前是"稀疏外壳 + 棱边"的点盒子——远看是一团团雾，堆多了就糊成一片。
 * 现在改用开场那条**发光丝带**的画法：盒子只用线（十二条棱 + 顶上和侧面的
 * 十字丝带 + 蝴蝶结），每条线是一束连续的亮点（亮芯 + 外晕），
 * 于是每个盒子都是一圈会发光的轮廓线，堆满一台子也还看得清各自。
 *
 * 所有盒子烘进同一份几何体：一种材质、一次 draw call，
 * 想堆多少个都行。
 */

const rand = (min, max) => min + Math.random() * (max - min);

/** 礼物的配色：红、松绿、金、雪白、莓紫、暖橙 */
const COLORS = [0xe0503f, 0x2f9c6a, 0xffc46a, 0x8e2f5f, 0xa4549c, 0xff8a45];

/** 盒身 / 盒盖的半尺寸（烘进几何体，靠 gift 的 s 缩放） */
const BOX = { w: 0.42, h: 0.3, d: 0.42 };
const LID = { w: 0.47, h: 0.055, d: 0.47 };

function makeBuffers() {
  return { pos: [], col: [], size: [], phase: [], alpha: [] };
}

/** 接触阴影和积雪用的小 buffer，结构和粒子层一样，只是材质不同 */
function pushPoint(buf, p, color, size, alpha) {
  buf.pos.push(p[0], p[1], p[2]);
  buf.col.push(color.r, color.g, color.b);
  buf.size.push(size);
  buf.phase.push(Math.random() * Math.PI * 2);
  buf.alpha.push(alpha);
}

/** 一条"发光丝带"：沿途一串点，每颗再带一颗大而暗的外晕 */
function stroke(buf, from, to, color, { points = 16, core = 1.6, halo = 0.07, gain = 1 } = {}) {
  for (let i = 0; i <= points; i++) {
    const t = i / points;
    const x = from[0] + (to[0] - from[0]) * t;
    const y = from[1] + (to[1] - from[1]) * t;
    const z = from[2] + (to[2] - from[2]) * t;
    const phase = Math.random() * Math.PI * 2;

    buf.pos.push(x, y, z);
    buf.col.push(color.r * gain, color.g * gain, color.b * gain);
    buf.size.push(core * rand(0.85, 1.2));
    buf.phase.push(phase);
    buf.alpha.push(1);

    buf.pos.push(x, y, z);
    buf.col.push(color.r * gain * halo, color.g * gain * halo, color.b * gain * halo);
    buf.size.push(core * 2.1);
    buf.phase.push(phase);
    buf.alpha.push(1);
  }
}

/** 盒面上撒一点很暗的点：纯线框会像玻璃盒，得有个"面"才像礼物 */
function fillFaces(buf, pt, bw, bh, bd, color) {
  const dim = color.clone().multiplyScalar(0.5);
  for (let i = 0; i < 16; i++) {
    for (const [lx, y, lz] of [
      [rand(-bw, bw), bh, rand(-bd, bd)],
      [rand(-bw, bw), 0, rand(-bd, bd)],
      [bw, rand(0, bh), rand(-bd, bd)],
      [-bw, rand(0, bh), rand(-bd, bd)],
      [rand(-bw, bw), rand(0, bh), bd],
      [rand(-bw, bw), rand(0, bh), -bd],
    ]) {
      const p = pt(lx, y, lz);
      buf.pos.push(p[0], p[1], p[2]);
      buf.col.push(dim.r, dim.g, dim.b);
      buf.size.push(rand(0.6, 1.0));
      buf.phase.push(Math.random() * Math.PI * 2);
      buf.alpha.push(0.16);
    }
  }
}

/** 一个盒子：十二条棱 + 十字丝带 + 盒盖 + 蝴蝶结，全部用丝带画 */
function addGift(buf, shadow, snow, { x, z, yaw, s, color, lift = 0, tiltX = 0, tiltZ = 0 }) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const baseY = PLATFORM_TOP + lift;
  const cx = Math.cos(tiltX);
  const sx = Math.sin(tiltX);
  const cz = Math.cos(tiltZ);
  const sz = Math.sin(tiltZ);

  // 局部坐标：先绕 X、再绕 Z 轻微倾斜（像被随手扔上去的），最后绕 Y 转
  const pt = (lx, y, lz) => {
    const y1 = y * cx - lz * sx;
    const z1 = y * sx + lz * cx;
    const x1 = lx * cz - y1 * sz;
    const y2 = lx * sz + y1 * cz;
    const xr = x1 * cos - z1 * sin;
    const zr = x1 * sin + z1 * cos;
    return [x + xr * s, baseY + y2 * s, z + zr * s];
  };

  const edgeColor = color.clone().lerp(new THREE.Color(0xffffff), 0.0);
  const ribbonColor = GOLD.clone().lerp(color, 0.15);

  // 盒身
  const bw = BOX.w;
  const bh = BOX.h * 2;
  const bd = BOX.d;
  const corners = [
    [-bw, 0, -bd], [bw, 0, -bd], [bw, 0, bd], [-bw, 0, bd],
    [-bw, bh, -bd], [bw, bh, -bd], [bw, bh, bd], [-bw, bh, bd],
  ];
  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  for (const [ai, bi] of edges) {
    // 点数从 8 提到 14：8 颗点撒在一条棱上，屏幕上是一段虚线
    stroke(buf, pt(...corners[ai]), pt(...corners[bi]), edgeColor, {
      points: 14,
      core: 1.15,
    });
  }
  fillFaces(buf, pt, bw, bh, bd, color);

  // 盒身上的十字丝带：前后左右各一条竖带 + 顶面十字
  const half = 0.062;
  for (const side of [-1, 1]) {
    stroke(buf, pt(-half, 0, side * bd), pt(-half, bh, side * bd), ribbonColor, { points: 5, core: 1.25 });
    stroke(buf, pt(half, 0, side * bd), pt(half, bh, side * bd), ribbonColor, { points: 5, core: 1.25 });
    stroke(buf, pt(side * bw, 0, -half), pt(side * bw, bh, -half), ribbonColor, { points: 5, core: 1.25 });
    stroke(buf, pt(side * bw, 0, half), pt(side * bw, bh, half), ribbonColor, { points: 5, core: 1.25 });
  }
  stroke(buf, pt(-half, bh, -bd), pt(-half, bh, bd), ribbonColor, { points: 5, core: 1.25 });
  stroke(buf, pt(-bw, bh, -half), pt(bw, bh, -half), ribbonColor, { points: 5, core: 1.25 });

  // 盒盖：一圈略宽的边 + 顶面十字
  const lw = LID.w;
  const lh = bh + LID.h * 2;
  const ld = LID.d;
  const lid = [
    [-lw, bh, -ld], [lw, bh, -ld], [lw, bh, ld], [-lw, bh, ld],
    [-lw, lh, -ld], [lw, lh, -ld], [lw, lh, ld], [-lw, lh, ld],
  ];
  const lidEdges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  for (const [ai, bi] of lidEdges) {
    stroke(buf, pt(...lid[ai]), pt(...lid[bi]), edgeColor, { points: 10, core: 1.05 });
  }

  // 盒盖上的积雪：白色小点，和树的霜是一个语言
  for (let i = 0; i < 8; i++) {
    const p = pt(rand(-lw * 0.86, lw * 0.86), lh + 0.004, rand(-ld * 0.86, ld * 0.86));
    pushPoint(snow, p, SNOW, rand(0.9, 1.6), 0.42);
  }

  // 蝴蝶结：两个小环
  const bowY = lh + 0.03;
  for (const loop of [{ cx: -0.13, rot: 0.6 }, { cx: 0.13, rot: -0.6 }]) {
    const ring = [];
    for (let i = 0; i <= 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const lx = Math.cos(a) * 0.15;
      const ly = Math.sin(a) * 0.075;
      const c2 = Math.cos(loop.rot);
      const s2 = Math.sin(loop.rot);
      ring.push(pt(loop.cx + lx * c2 - ly * s2, bowY + lx * s2 + ly * c2, 0.02));
    }
    for (let i = 0; i < ring.length - 1; i++) {
      stroke(buf, ring[i], ring[i + 1], ribbonColor, { points: 2, core: 1.25 });
    }
  }

  // 盒脚下一小片近黑的点：台面铺满了加法混合的亮点，
  // 不先把脚下压暗，盒子就是浮在光上的
  const shadowR = Math.max(BOX.w, BOX.d) * s * 1.9;
  for (let i = 0; i < 16; i++) {
    const a = rand(0, Math.PI * 2);
    const r = Math.sqrt(Math.random()) * shadowR;
    pushPoint(
      shadow,
      [x + Math.cos(a) * r, PLATFORM_TOP + 0.004, z + Math.sin(a) * r],
      SHADOW,
      rand(2.2, 3.6),
      0.2 + (1 - r / shadowR) * 0.26
    );
  }
}

/**
 * 摆满一台子。
 *
 * 两层：里层大一点、外层小一点，都在台面半径之内；再随机叠几摞。
 * 数量按"铺满"给——盒子之间本来就会压着，挤在一起才像一堆礼物。
 */
function buildPile({ blockedAt = null } = {}) {
  const buf = makeBuffers();
  const shadow = makeBuffers();
  const snow = makeBuffers();
  const FILL = [
    { rMin: 1.75, rMax: 2.5, count: 16, sMin: 0.3, sMax: 0.46 },
    { rMin: 2.45, rMax: 3.3, count: 26, sMin: 0.5, sMax: 0.8 },
    { rMin: 3.2, rMax: 3.92, count: 28, sMin: 0.34, sMax: 0.56 },
  ];

  const placed = [];
  for (const band of FILL) {
    for (let i = 0; i < band.count; i++) {
      // 外圈要给姜饼屋腾位置：撞上了就换个角度重试，
      // 实在找不到空位就少摆这一个（宁可少一个，不要硬塞到屋子脚下）
      let gift = null;
      for (let tries = 0; tries < 10 && !gift; tries++) {
        // 只留开正前方最中间那一小段：台面前沿正好压在底部文案上
        let a = rand(-Math.PI, Math.PI);
        if (a > 1.42 && a < 1.72) a += Math.PI;
        const r = rand(band.rMin, band.rMax);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        if (blockedAt && blockedAt(x, z)) continue;
        gift = {
          x,
          z,
          yaw: rand(0, Math.PI),
          s: rand(band.sMin, band.sMax),
          color: new THREE.Color(COLORS[(Math.random() * COLORS.length) | 0]),
          lift: 0,
          tiltX: rand(-0.1, 0.1),
          tiltZ: rand(-0.1, 0.1),
        };
      }
      if (!gift) continue;
      placed.push(gift);
      addGift(buf, shadow, snow, gift);
    }
  }

  // 叠几摞：落在下层盒盖上方
  for (let i = 0; i < 6; i++) {
    const base = placed[(Math.random() * placed.length) | 0];
    addGift(buf, shadow, snow, {
      x: base.x + rand(-0.04, 0.04),
      z: base.z + rand(-0.04, 0.04),
      yaw: rand(0, Math.PI),
      s: base.s * rand(0.55, 0.7),
      color: new THREE.Color(COLORS[(Math.random() * COLORS.length) | 0]),
      lift: (BOX.h * 2 + LID.h * 2) * base.s * 0.92,
    });
  }

  return { buf, shadow, snow };
}

const GIFT_VERTEX = /* glsl */ `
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
        // 极轻微的漂浮：这些东西是光凝成的，不是硬摆上去的
        p.y += sin(uTime * 0.7 + aPhase * 9.0) * 0.006;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;

        float twinkle = 0.72 + 0.28 * sin(uTime * (1.1 + aPhase) + aPhase * 5.0);

        vColor = aColor;
        vAlpha = uOpacity * aAlpha * (0.24 + 0.3 * twinkle);
        gl_PointSize = aSize * uPixelRatio * (30.0 / max(0.6, -mv.z)) * (0.85 + 0.3 * twinkle);
      }
    `;

const GIFT_FRAGMENT = /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float d = length(gl_PointCoord - 0.5);
        float falloff = smoothstep(0.5, 0.0, d);
        float alpha = falloff * vAlpha;
        if (alpha < 0.006) discard;
        gl_FragColor = vec4(vColor * (0.72 + falloff * 0.42), alpha);
      }
    `;

/** 同一个着色器，三种混合方式：礼物本体加色、阴影普通混合、积雪加色 */
function makeGiftMaterial(blending, uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending,
    vertexShader: GIFT_VERTEX,
    fragmentShader: GIFT_FRAGMENT,
  });
}

/** 一份 buffer → 一份几何体 */
function bufferGeometry(raw) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(raw.pos, 3));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(raw.col, 3));
  geometry.setAttribute('aSize', new THREE.Float32BufferAttribute(raw.size, 1));
  geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(raw.phase, 1));
  geometry.setAttribute('aAlpha', new THREE.Float32BufferAttribute(raw.alpha, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function layerOptions() {
  return {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0 },
    uGold: { value: GOLD.clone() },
  };
}

export function createGifts(options) {
  const { buf, shadow, snow } = buildPile(options);

  const layers = [];

  const addLayer = (raw, blending, renderOrder) => {
    const geometry = bufferGeometry(raw);
    const uniforms = layerOptions();
    const material = makeGiftMaterial(blending, uniforms);
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;
    group.add(points);
    layers.push({ geometry, material, uniforms });
    return points;
  };

  const group = new THREE.Group();

  // 阴影垫在最下面（普通混合，才能压暗台面），积雪盖在最上面
  addLayer(shadow, THREE.NormalBlending, 4);
  addLayer(buf, THREE.AdditiveBlending, 5);
  addLayer(snow, THREE.AdditiveBlending, 6);

  return {
    group,
    setReveal(value) {
      for (const layer of layers) layer.uniforms.uOpacity.value = value;
    },
    update(time) {
      for (const layer of layers) layer.uniforms.uTime.value = time;
    },
    setPixelRatio(value) {
      for (const layer of layers) layer.uniforms.uPixelRatio.value = value;
    },
    dispose() {
      for (const layer of layers) {
        layer.geometry.dispose();
        layer.material.dispose();
      }
    },
  };
}
