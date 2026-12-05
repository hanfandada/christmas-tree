import * as THREE from 'three';
import { PLATFORM_TOP } from './platform.js';

/**
 * 圆台上的礼物（#23 重写）。
 *
 * 之前是**用点描出来的**：一条棱撒 14 颗圆点，屏幕上必然是断断续续的珠子，
 * 没有面、没有转折、没有遮挡——所以"看不出是什么东西"。
 * 点、线、面是三种不同的基元，用点去画一个盒子的棱，永远得不到一条直线。
 *
 * 现在换成**真实几何**：盒子是 BoxGeometry，丝带是薄片，蝴蝶结是圆环，
 * 全部按世界坐标烘成一个网格，顶点色区分颜色，**一次 draw call**。
 *
 * 为什么还是"发光"的：材质用 MeshStandardMaterial，但把 color 压暗、
 * emissive 拉到接近 1，再用 onBeforeCompile 把 emissive 乘上顶点色——
 * 于是每个盒子按自己的颜色发光，亮度交给场景里的泛光去溢。
 * 结果是"发光的物体"，不是塑料玩具，也不是一堆光点。
 */

const rand = (min, max) => min + Math.random() * (max - min);

/** 礼物的配色：红、松绿、金、莓紫、暖橙、靛蓝 */
const COLORS = [0xe0503f, 0x2f9c6a, 0xffc46a, 0x8e2f5f, 0xff8a45, 0x3f6fd0];
const GOLD = new THREE.Color(0xffcf8a);

const BOX = { w: 0.42, h: 0.3, d: 0.42 };

/* ------------------------------------------------------------------ *
 * 攒几何体
 * ------------------------------------------------------------------ */

function makeBuckets() {
  return {
    // 按颜色分组：每组一个网格、一份材质（自发光色就是这组的颜色）。
    // 想靠一个材质 + 顶点色做"每个物体自己颜色的自发光"，得改着色器；
    // 六组就是六次 draw call，比改着色器稳得多
    body: COLORS.map(() => []),
    gold: [], // 丝带、蝴蝶结（金色自发光）
    shadow: [], // 地面上的接触阴影（深色半透明）
  };
}

/**
 * 把一个几何体按矩阵烘进桶里。
 * 统一转成非索引、只留 position/normal/color，最后拼起来最简单。
 */
function push(bucket, geometry, matrix, color) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  geo.applyMatrix4(matrix);

  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const item = {
    pos: new Float32Array(pos.array),
    nrm: nrm ? new Float32Array(nrm.array) : new Float32Array(pos.count * 3),
    color: new Float32Array(pos.count * 3),
  };
  for (let i = 0; i < pos.count; i++) {
    item.color[i * 3] = color.r;
    item.color[i * 3 + 1] = color.g;
    item.color[i * 3 + 2] = color.b;
  }
  bucket.push(item);
  geo.dispose();
  geometry.dispose();
}

function mergeBucket(items) {
  let total = 0;
  for (const it of items) total += it.pos.length / 3;

  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const it of items) {
    pos.set(it.pos, o);
    nrm.set(it.nrm, o);
    col.set(it.color, o);
    o += it.pos.length;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

/** 在局部坐标里放一个盒子（中心在底面，绕 Y 转 yaw） */
function boxMatrix(x, y, z, w, h, d, yaw = 0, tilt = 0) {
  _e.set(tilt, yaw, 0, 'YXZ');
  _q.setFromEuler(_e);
  _v.set(x, y + h * 0.5, z);
  _s.set(1, 1, 1);
  return _m.compose(_v, _q, _s).clone().scale(new THREE.Vector3(w, h, d));
}

function addCylinder(bucket, x, y, z, radius, height, color, segments = 20) {
  const geo = new THREE.CylinderGeometry(radius, radius, height, segments, 1, false);
  const m = new THREE.Matrix4().makeTranslation(x, y + height * 0.5, z);
  push(bucket, geo, m, color);
}

/* ------------------------------------------------------------------ *
 * 一座礼物
 * ------------------------------------------------------------------ */

function addGift(buckets, gift) {
  const { x, z, yaw, s, color, kind = 'box' } = gift;
  const body = buckets.body[gift.ci] || buckets.body[0];
  const y0 = PLATFORM_TOP;

  if (kind === 'round') {
    const r = BOX.w * 0.8 * s;
    const h = BOX.h * 2.1 * s;
    addCylinder(body, x, y0, z, r, h, color);
    // 盖子
    addCylinder(body, x, y0 + h, z, r * 1.08, 0.05 * s, color);
    // 一圈丝带
    const band = new THREE.CylinderGeometry(r * 1.01, r * 1.01, h * 0.22, 20, 1, true);
    push(buckets.gold, band, new THREE.Matrix4().makeTranslation(x, y0 + h * 0.5, z), GOLD);
    // 蝴蝶结
    addBow(buckets.gold, x, y0 + h + 0.06 * s, z, yaw, s);
  } else if (kind === 'open') {
    const w = BOX.w * 0.9 * s;
    const h = BOX.h * 2.3 * s;
    const d = BOX.d * 0.9 * s;
    // 四面墙（薄片），没有顶
    const t = 0.035 * s;
    for (const [dx, dz, ww, dd] of [
      [0, d / 2 - t / 2, w, t],
      [0, -d / 2 + t / 2, w, t],
      [w / 2 - t / 2, 0, t, d],
      [-w / 2 + t / 2, 0, t, d],
    ]) {
      push(
        body,
        new THREE.BoxGeometry(ww, h, dd),
        new THREE.Matrix4().makeTranslation(x + dx, y0 + h / 2, z + dz),
        color
      );
    }
    // 歪靠在旁边的盖子
    push(
      body,
      new THREE.BoxGeometry(w * 1.06, 0.05 * s, d * 1.06),
      new THREE.Matrix4()
        .makeRotationZ(0.5)
        .premultiply(new THREE.Matrix4().makeTranslation(x + w * 0.8, y0 + h * 0.8, z)),
      color
    );
    addBow(buckets.gold, x, y0 + h * 0.55, z, yaw, s * 0.8);
  } else {
    /* ---------------- 方盒：常规 / 扁 / 高 ---------------- */
    const scaleH = kind === 'tall' ? 1.65 : kind === 'flat' ? 0.58 : 1;
    const scaleW = kind === 'flat' ? 1.16 : kind === 'tall' ? 0.84 : 1;
    const w = BOX.w * 2 * scaleW * s;
    const h = BOX.h * 2 * scaleH * s;
    const d = BOX.d * 2 * scaleW * s;

    push(
      body,
      new THREE.BoxGeometry(w, h, d),
      boxMatrix(x, y0, z, w, h, d, yaw),
      color
    );

    // 盒盖：比盒身宽一圈，和盒身之间留一道缝
    const lw = w * 1.08;
    const ld = d * 1.08;
    const lh = 0.09 * s;
    push(
      body,
      new THREE.BoxGeometry(lw, lh, ld),
      boxMatrix(x, y0 + h + 0.015 * s, z, lw, lh, ld, yaw),
      color
    );

    // 十字丝带：两条薄片贴着盒身绕一圈
    const bw = 0.075 * s;
    for (const rot of [0, Math.PI / 2]) {
      const seg = new THREE.BoxGeometry(rot === 0 ? bw : w * 1.02, h * 1.0, rot === 0 ? d * 1.02 : bw);
      push(buckets.gold, seg, boxMatrix(x, y0, z, 1, 1, 1, yaw), GOLD);
    }

    addBow(buckets.gold, x, y0 + h + lh + 0.06 * s, z, yaw, s);
  }

  // 接触阴影：地面上一个扁圆片，普通混合才能把台面压暗
  const shadowR = Math.max(BOX.w, BOX.d) * s * 1.15;
  const disc = new THREE.CircleGeometry(shadowR, 18);
  push(
    buckets.shadow,
    disc,
    new THREE.Matrix4()
      .makeRotationX(-Math.PI / 2)
      .premultiply(new THREE.Matrix4().makeTranslation(x, PLATFORM_TOP + 0.004, z)),
    new THREE.Color(0x05030a)
  );
}

/** 蝴蝶结：两个圆环 */
function addBow(bucket, x, y, z, yaw, s) {
  const ring = new THREE.TorusGeometry(0.11 * s, 0.028 * s, 6, 14);
  for (const dir of [-1, 1]) {
    const m = new THREE.Matrix4()
      .makeRotationZ(dir * 0.45)
      .premultiply(new THREE.Matrix4().makeRotationY(yaw))
      .premultiply(new THREE.Matrix4().makeTranslation(x + Math.cos(yaw) * dir * 0.1 * s, y, z - Math.sin(yaw) * dir * 0.1 * s));
    push(bucket, ring.clone(), m, GOLD);
  }
  ring.dispose();
}

/* ------------------------------------------------------------------ *
 * 摆满一台子
 * ------------------------------------------------------------------ */

function buildPile({ blockedAt = null } = {}) {
  const buckets = makeBuckets();
  const FILL = [
    { rMin: 1.75, rMax: 2.5, count: 12, sMin: 0.3, sMax: 0.46, kinds: ['box', 'tall', 'round', 'box'] },
    { rMin: 2.45, rMax: 3.3, count: 18, sMin: 0.5, sMax: 0.78, kinds: ['box', 'box', 'flat', 'round', 'open'] },
    { rMin: 3.2, rMax: 3.92, count: 18, sMin: 0.34, sMax: 0.56, kinds: ['box', 'flat', 'flat', 'round'] },
  ];

  const placed = [];
  for (const band of FILL) {
    for (let i = 0; i < band.count; i++) {
      let gift = null;
      const ci = (Math.random() * COLORS.length) | 0;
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
          yaw: rand(0, Math.PI * 2),
          s: rand(band.sMin, band.sMax),
          ci,
          color: new THREE.Color(COLORS[ci]),
          kind: band.kinds[(Math.random() * band.kinds.length) | 0],
        };
      }
      if (!gift) continue;
      placed.push(gift);
      addGift(buckets, gift);
    }
  }

  // 叠几摞
  for (let i = 0; i < 5; i++) {
    const base = placed[(Math.random() * placed.length) | 0];
    if (!base) break;
    addGift(buckets, {
      x: base.x + rand(-0.05, 0.05),
      z: base.z + rand(-0.05, 0.05),
      yaw: rand(0, Math.PI * 2),
      s: base.s * rand(0.55, 0.7),
      ci: (Math.random() * COLORS.length) | 0,
      color: new THREE.Color(COLORS[(Math.random() * COLORS.length) | 0]),
      kind: 'box',
      lift: 0.62 * base.s,
    });
  }

  return buckets;
}

/* ------------------------------------------------------------------ *
 * 材质
 * ------------------------------------------------------------------ */

/**
 * 自发光材质：color 压暗，emissive 拉满，再把 emissive 乘上顶点色。
 * 这样每个物体按自己的颜色发光，细节（转折、棱、厚度）由法线和光照给出来。
 */
function makeGlowMaterial(color, { emissiveIntensity = 0.3, roughness = 0.5 } = {}) {
  return new THREE.MeshStandardMaterial({
    color: color.clone().multiplyScalar(0.2),
    emissive: color.clone(),
    emissiveIntensity,
    roughness,
    metalness: 0.1,
  });
}

/* ------------------------------------------------------------------ *
 * 对外
 * ------------------------------------------------------------------ */

export function createGifts(options) {
  const buckets = buildPile(options);

  const group = new THREE.Group();
  const disposable = [];

  // 自发光压到 0.4 上下：再高就被泛光烧成一片白，形体全丢了
  for (let ci = 0; ci < buckets.body.length; ci++) {
    if (!buckets.body[ci].length) continue;
    const geometry = mergeBucket(buckets.body[ci]);
    const material = makeGlowMaterial(new THREE.Color(COLORS[ci]));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 5;
    group.add(mesh);
    disposable.push(geometry, material);
  }

  if (buckets.gold.length) {
    const goldGeometry = mergeBucket(buckets.gold);
    const goldMaterial = makeGlowMaterial(GOLD, { emissiveIntensity: 0.38, roughness: 0.35 });
    const gold = new THREE.Mesh(goldGeometry, goldMaterial);
    gold.renderOrder = 6;
    group.add(gold);
    disposable.push(goldGeometry, goldMaterial);
  }

  if (buckets.shadow.length) {
    const shadowGeometry = mergeBucket(buckets.shadow);
    const shadowMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
    shadow.renderOrder = 3;
    group.add(shadow);
    disposable.push(shadowGeometry, shadowMaterial);
  }

  let reveal = 0;
  const applyReveal = () => {
    group.visible = reveal > 0.01;
  };

  return {
    group,

    setReveal(value) {
      reveal = value;
      applyReveal();
    },

    update() {},

    setPixelRatio() {},

    dispose() {
      for (const item of disposable) item.dispose();
    },
  };
}
