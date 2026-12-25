import * as THREE from 'three';
import { PLATFORM_TOP } from './platform.js';
import { createGlowPair } from './glow.js';

/**
 * 圆台外圈的姜饼屋（#17 → #24）。
 *
 * 之前是**用点描出来的**：墙体撒点、棱线撒点、糖霜撒点。点之间永远有缝，
 * 所以屋子看起来是一团暖色的雾，认不出屋顶也没有窗。
 *
 * #24 定的统一语言：**场景里没有"受光物"，只有"发光物"**。
 * 所以屋子跟礼物用同一套材质——自发光 + 菲涅尔亮边 + 半透明 + 外晕，
 * 只是这里的形体是真的：墙是盒子、屋顶是两块斜面、山墙是三角、
 * 糖霜是贴着屋脊和檐口的细条、窗是一块更亮的面。
 *
 * 烟还是粒子——它本来就没有体积。
 */

const rand = (min, max) => min + Math.random() * (max - min);

/* 屋子在局部坐标里的尺寸：原点在底面中心，y 向上，屋脊沿 Z */
const HALF_W = 0.27; // 墙的半宽（X）
const HALF_D = 0.22; // 墙的半深（Z）
const WALL_H = 0.34;
const ROOF_H = 0.27;
const EAVE = 0.055;

/** 颜色都按"它自己发出来的光"来给 */
const C = {
  wall: new THREE.Color(0xd07a33),
  roof: new THREE.Color(0xa85a28),
  icing: new THREE.Color(0xfff0d8),
  window: new THREE.Color(0xffc46a),
  door: new THREE.Color(0x7a3a16),
  candy: [new THREE.Color(0xe0503f), new THREE.Color(0x2f9c6a), new THREE.Color(0xfff0d8)],
};

export const HOUSES = [
  // 角度往两边收：原来 0.62 太靠正面，正好落在底部文案后面
  { angle: 0.36, radius: 3.62, scale: 1.26, yaw: -0.14, block: 1.14 },
  { angle: Math.PI - 0.36, radius: 3.72, scale: 1.0, yaw: 0.18, block: 0.96 },
].map((h) => ({
  ...h,
  x: Math.cos(h.angle) * h.radius,
  z: Math.sin(h.angle) * h.radius,
}));

/** 礼物盒不要摆到屋子脚下 */
export function gingerbreadBlockedAt(x, z) {
  return HOUSES.some((h) => (x - h.x) ** 2 + (z - h.z) ** 2 < h.block * h.block);
}

/* ------------------------------------------------------------------ *
 * 攒几何体：每个材质一个桶
 * ------------------------------------------------------------------ */

function makeBuckets() {
  const bucket = () => ({ pos: [], nrm: [] });
  return {
    wall: bucket(),
    roof: bucket(),
    icing: bucket(),
    window: bucket(),
    door: bucket(),
    candy0: bucket(),
    candy1: bucket(),
    candy2: bucket(),
  };
}

const _m4 = new THREE.Matrix4();

function push(bucket, geometry, matrix) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  g.applyMatrix4(matrix);
  const pos = g.getAttribute('position').array;
  const nrm = g.getAttribute('normal').array;
  for (let i = 0; i < pos.length; i++) bucket.pos.push(pos[i]);
  for (let i = 0; i < nrm.length; i++) bucket.nrm.push(nrm[i]);
  g.dispose();
  geometry.dispose();
}

function merge(bucket) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.nrm, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** 一块带法线的平面（四个角按逆时针） */
function quad(a, b, c, d) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array([...a, ...b, ...c, ...a, ...c, ...d]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function tri(a, b, c) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array([...a, ...b, ...c]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ *
 * 一座屋子
 * ------------------------------------------------------------------ */

function addHouse(buckets, house) {
  const withHouse = (local) =>
    _m4.clone()
      .copy(house.matrix)
      .multiply(local);

  const at = (x, y, z, rx = 0, ry = 0) =>
    new THREE.Matrix4()
      .makeTranslation(x, y, z)
      .multiply(new THREE.Matrix4().makeRotationY(ry))
      .multiply(new THREE.Matrix4().makeRotationX(rx));

  const ridge = WALL_H + ROOF_H;

  /* ---- 墙：一个盒子 ---- */
  push(
    buckets.wall,
    new THREE.BoxGeometry(HALF_W * 2, WALL_H, HALF_D * 2),
    withHouse(at(0, WALL_H / 2, 0))
  );

  /* ---- 山墙：前后两个三角（补齐墙顶到屋脊） ---- */
  for (const [z, flip] of [[-HALF_D, 1], [HALF_D, -1]]) {
    const a = [-HALF_W, WALL_H, z];
    const b = [HALF_W, WALL_H, z];
    const c = [0, ridge, z];
    push(buckets.wall, flip > 0 ? tri(a, c, b) : tri(a, b, c), withHouse(at(0, 0, 0)));
  }

  /* ---- 屋面：两块斜面，屋檐往外挑 ---- */
  const ew = HALF_W + EAVE;
  const ez = HALF_D + EAVE * 0.6;
  push(
    buckets.roof,
    quad([-ew, WALL_H, -ez], [-ew, WALL_H, ez], [0, ridge, ez], [0, ridge, -ez]),
    withHouse(at(0, 0, 0))
  );
  push(
    buckets.roof,
    quad([ew, WALL_H, ez], [ew, WALL_H, -ez], [0, ridge, -ez], [0, ridge, ez]),
    withHouse(at(0, 0, 0))
  );

  /* ---- 烟囱 ---- */
  push(
    buckets.roof,
    new THREE.BoxGeometry(0.1, 0.24, 0.1),
    withHouse(at(0.13, ridge - 0.03, -0.05))
  );
  push(
    buckets.icing,
    new THREE.BoxGeometry(0.13, 0.03, 0.13),
    withHouse(at(0.13, ridge + 0.09, -0.05))
  );

  /* ---- 糖霜：屋脊一条、檐口两条 ---- */
  push(
    buckets.icing,
    new THREE.BoxGeometry(0.055, 0.03, ez * 2),
    withHouse(at(0, ridge + 0.015, 0))
  );
  for (const sx of [-1, 1]) {
    push(
      buckets.icing,
      new THREE.BoxGeometry(0.04, 0.035, ez * 2),
      withHouse(at(sx * ew, WALL_H + 0.012, 0))
    );
  }

  /* ---- 门：正面一块（略高于底面） ---- */
  push(
    buckets.door,
    new THREE.BoxGeometry(0.15, 0.19, 0.02),
    withHouse(at(0, 0.095, HALF_D + 0.012))
  );
  push(
    buckets.door,
    new THREE.BoxGeometry(0.15, 0.19, 0.02),
    withHouse(at(0, 0.095, -HALF_D - 0.012))
  );

  /* ---- 窗：两侧各一扇，正反山墙各一扇 ---- */
  for (const sx of [-1, 1]) {
    push(
      buckets.window,
      new THREE.BoxGeometry(0.02, 0.13, 0.12),
      withHouse(at(sx * (HALF_W + 0.012), WALL_H * 0.55, 0))
    );
  }
  for (const sz of [-1, 1]) {
    push(
      buckets.window,
      new THREE.BoxGeometry(0.12, 0.12, 0.02),
      withHouse(at(0.14 * sz, WALL_H * 0.62, sz * (HALF_D + 0.012)))
    );
  }

  /* ---- 屋顶上的糖粒 ---- */
  for (let i = 0; i < 5; i++) {
    const z = -ez * 0.75 + (i / 4) * ez * 1.5;
    const x = rand(-0.09, 0.09);
    const y = ridge - Math.abs(x) * (ROOF_H / ew) + 0.035;
    push(
      buckets[`candy${i % 3}`],
      new THREE.SphereGeometry(0.032, 8, 6),
      withHouse(at(x, y, z))
    );
  }
}

/* ------------------------------------------------------------------ *
 * 烟（粒子，它本来就没有体积）
 * ------------------------------------------------------------------ */

function createSmoke(mouths) {
  const count = mouths.length * 26;
  const pos = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const size = new Float32Array(count);

  let i = 0;
  for (const mouth of mouths) {
    for (let k = 0; k < 26; k++, i++) {
      pos[i * 3] = mouth.x;
      pos[i * 3 + 1] = mouth.y;
      pos[i * 3 + 2] = mouth.z;
      phase[i] = Math.random();
      size[i] = rand(0.8, 1.5);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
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
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      attribute float aPhase;
      attribute float aSize;
      varying float vAlpha;
      void main() {
        float t = fract(uTime * 0.14 + aPhase);
        vec3 p = position;
        p.y += t * 0.55;
        p.x += sin(t * 5.0 + aPhase * 27.0) * 0.06 * t;
        p.z += cos(t * 4.0 + aPhase * 19.0) * 0.05 * t;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uPixelRatio * (26.0 / max(0.6, -mv.z)) * (0.6 + t * 1.4);
        vAlpha = (1.0 - t) * 0.3;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float falloff = smoothstep(0.5, 0.0, d);
        float alpha = falloff * vAlpha * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(vec3(1.0, 0.93, 0.86) * 0.7, alpha);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 7;

  return {
    points,
    geometry,
    material,
    uniforms,
  };
}

/* ------------------------------------------------------------------ *
 * 对外
 * ------------------------------------------------------------------ */

export function createGingerbread() {
  const group = new THREE.Group();

  const buckets = makeBuckets();
  const matrices = [];

  for (const house of HOUSES) {
    house.matrix = new THREE.Matrix4()
      .makeTranslation(house.x, PLATFORM_TOP, house.z)
      .multiply(new THREE.Matrix4().makeRotationY(house.yaw))
      .multiply(new THREE.Matrix4().makeScale(house.scale, house.scale, house.scale));
    addHouse(buckets, house);
    matrices.push(house);
  }

  const glowUniforms = [];
  const disposable = [];

  const specs = [
    ['wall', C.wall, { core: 0.3, rim: 1.25, alpha: 0.64, expand: 0.014 }],
    ['roof', C.roof, { core: 0.26, rim: 1.35, alpha: 0.62, expand: 0.014 }],
    ['icing', C.icing, { core: 0.45, rim: 1.1, alpha: 0.75, expand: 0.008 }],
    ['window', C.window, { core: 0.95, rim: 0.5, alpha: 0.95, expand: 0.006 }],
    ['door', C.door, { core: 0.2, rim: 0.6, alpha: 0.55, expand: 0.008 }],
    ['candy0', C.candy[0], { core: 0.4, rim: 1.0, alpha: 0.85, expand: 0.008 }],
    ['candy1', C.candy[1], { core: 0.4, rim: 1.0, alpha: 0.85, expand: 0.008 }],
    ['candy2', C.candy[2], { core: 0.45, rim: 1.0, alpha: 0.85, expand: 0.008 }],
  ];

  for (const [key, color, options] of specs) {
    if (!buckets[key].pos.length) continue;
    const geometry = merge(buckets[key]);
    const pair = createGlowPair(geometry, color, options);
    group.add(pair.haloMesh, pair.bodyMesh);
    glowUniforms.push(...pair.uniforms);
    disposable.push(geometry, pair.bodyMesh.material, pair.haloMesh.material);
  }

  // 烟：从烟囱口往上飘
  const mouths = matrices.map((h) => {
    const p = new THREE.Vector3(0.13, WALL_H + ROOF_H + 0.12, -0.05).applyMatrix4(h.matrix);
    return { x: p.x, y: p.y, z: p.z };
  });
  const smoke = createSmoke(mouths);
  group.add(smoke.points);
  disposable.push(smoke.geometry, smoke.material);

  let reveal = 0;

  return {
    group,

    setReveal(value) {
      reveal = value;
      group.visible = reveal > 0.01;
      smoke.uniforms.uOpacity.value = reveal;
    },

    update(time) {
      for (const uniforms of glowUniforms) uniforms.uTime.value = time;
      smoke.uniforms.uTime.value = time;
    },

    setPixelRatio(value) {
      smoke.uniforms.uPixelRatio.value = value;
    },

    dispose() {
      for (const item of disposable) item.dispose();
    },
  };
}
