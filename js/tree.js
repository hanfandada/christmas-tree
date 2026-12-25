import * as THREE from 'three';
import { PALETTE, TREE } from './config.js';

const TAU = Math.PI * 2;
const rand2 = (min, max) => min + Math.random() * (max - min);

/* ------------------------------------------------------------------ *
 * 树的骨架：一层层的枝，不是一层锥面
 * ------------------------------------------------------------------ */

/** 层数：底部层厚、顶部层薄，一共这么多圈枝盘 */
const TIERS = 15;

/** 二次贝塞尔那样的一段枝：从 (r0,a0,y0) 伸到 (r1,a1)，末梢垂下去 droop */
function limbPoint(o, u) {
  const r = o.r0 + (o.r1 - o.r0) * Math.pow(u, 0.68);
  const a = o.a0 + (o.a1 - o.a0) * Math.pow(u, 0.85);
  const y = o.y0 - o.droop * Math.pow(u, 1.9);
  return [Math.cos(a) * r, y, Math.sin(a) * r];
}

/**
 * 把整棵树拆成枝条，再把点撒到枝条上。
 *
 * 之前是"锥面螺旋 + 一个正弦起伏假装分层"——那个起伏只抖了一下半径，
 * 在 7 万点的密度下等于没有，远看是一个光滑的发光锥，近看是一片雾，
 * 数不出枝也看不出叶。
 *
 * 现在：13 层枝盘，每层一圈主枝，主枝往外伸、末梢下垂，
 * 一半的主枝再分一根小枝；点沿着枝条撒，横向带一点散开（针叶的毛边），
 * 根部粗、梢部细。剪影的台阶感和"枝"这个东西都由几何直接给出来，
 * 不再指着色器去伪造。
 */
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 把整棵树拆成枝条，再把**光丝**铺到枝条上。
 *
 * 以前是"沿枝条撒针叶点 + 一条枝芯"：点之间有空隙，屏幕上读出来是一串虚线，
 * 远看是一团发光的雾。现在反过来——枝条本身变成一根**密排的点丝**，
 * 点距小到屏幕上连成一条线；针叶退化成丝周围的一层光尘，只负责"毛边"。
 *
 * 于是树既不是实体，也不是沙子，而是**一千根发光的丝**：有走向、有垂坠、
 * 有分叉，近看数得清，远看是一圈发亮的轮廓。丝与丝之间留着暗缝，
 * 光就从缝里透出来——密度天然不均，不用再去伪造层次。
 */
function buildTreeBody(count, out) {
  const { positions, phases, sizes, heights, tints, radials, seeds, ups, cores } = out;

  /* ---- 1. 排骨架 ---- */

  const limbs = [];
  const tierH = TREE.height / TIERS;

  for (let i = 0; i < TIERS; i++) {
    const u = i / (TIERS - 1);
    // 层的分布：底部略疏、中间密，顶部收得快
    const t = 0.045 + 0.915 * Math.pow(u, 0.92);
    const y = TREE.baseY + t * TREE.height;
    const R = TREE.baseRadius * Math.pow(1 - t, 0.94);
    // 底层的枝多、顶层的枝少
    const n = Math.max(7, Math.round(17 - t * 7));
    // 相邻层错开半个步长，不然所有的枝会对齐成一根根竖线
    const phase = (i % 2) * (Math.PI / n) + rand2(-0.1, 0.1);

    for (let j = 0; j < n; j++) {
      const a0 = phase + (j / n) * TAU + rand2(-0.07, 0.07);
      // 同一层里每根枝的高度也抖一下：层是"大致一圈"，不是一只只盘子叠起来
      const yj = y + rand2(-0.1, 0.1) * tierH;
      // 每根枝的梢半径抖一下：轮廓才不是一条光滑的斜线
      const r1 = R * rand2(0.78, 1.03);
      const droop = tierH * rand2(0.55, 1.05);
      // 枝条整体侧弯一点，直挺挺的会像雨伞骨
      const a1 = a0 + rand2(-0.26, 0.26);

      const trunkR = Math.max(0.14, R * 0.05);
      limbs.push({
        r0: trunkR,
        a0,
        y0: yj,
        r1,
        a1,
        droop,
        depth: 0,
      });

      // 六成的主枝分一根小枝：枝条不是一根光杆
      if (t > 0.08 && t < 0.92 && Math.random() < 0.68) {
        const ub = rand2(0.32, 0.66);
        const [bx, by, bz] = limbPoint({ r0: trunkR, a0, y0: yj, r1, a1, droop }, ub);
        const br = Math.hypot(bx, bz);
        const ba = Math.atan2(bz, bx);
        const dir = Math.random() < 0.5 ? -1 : 1;
        limbs.push({
          r0: br,
          a0: ba,
          y0: by,
          r1: br + (r1 - br) * rand2(0.5, 0.8),
          a1: ba + dir * rand2(0.35, 0.85),
          droop: droop * rand2(0.25, 0.5),
          depth: 1,
        });

        // 第三级枝（#24）：再分一小叉。多这一级，轮廓才碎得起来，
        // 不是一堆"主枝 + 一根小枝"的大叉子
        const sub = limbs[limbs.length - 1];
        if (Math.random() < 0.6) {
          const ub2 = rand2(0.3, 0.72);
          const [sx, sy, sz] = limbPoint(sub, ub2);
          const sr = Math.hypot(sx, sz);
          const sa = Math.atan2(sz, sx);
          const dir2 = Math.random() < 0.5 ? -1 : 1;
          limbs.push({
            r0: sr,
            a0: sa,
            y0: sy,
            r1: sr + (sub.r1 - sr) * rand2(0.3, 0.65),
            a1: sa + dir2 * rand2(0.3, 0.7),
            droop: sub.droop * rand2(0.3, 0.55),
            depth: 2,
          });
        }
      }
    }
  }

  // 每根枝有多长：丝的点数按长度分，短枝也分得到够用的点数
  let totalLen = 0;
  for (const limb of limbs) {
    limb.len = Math.hypot(limb.r1 - limb.r0, limb.droop) + Math.abs(limb.a1 - limb.a0) * limb.r1 + 0.18;
    totalLen += limb.len;
  }

  /* ---- 2. 分点：丝 / 光尘 / 亮珠 / 内芯 ---- */

  // 丝负责结构、光尘负责饱满：切给丝太多，树就透得能看见后面
  const strandBudget = count * 0.36;
  const fuzzBudget = count * 0.62;

  const push = (x, y, z, core, size, tint, radial, up, height) => {
    positions.push(x, y, z);
    phases.push(Math.random() * TAU);
    sizes.push(size);
    heights.push(height);
    tints.push(tint);
    radials.push(radial);
    seeds.push(Math.random());
    ups.push(up);
    cores.push(core);
  };

  for (const limb of limbs) {
    const share = limb.len / totalLen;
    const nStrand = Math.max(8, Math.round(strandBudget * share));
    // 越细的枝分到的针越少，但别少到看不见
    const nFuzz = Math.max(3, Math.round(fuzzBudget * share * (limb.depth === 0 ? 1 : limb.depth === 1 ? 0.75 : 0.55)));
    const rSpan = Math.abs(limb.r1 - limb.r0);

    // 丝：沿曲线密排。点距够小，屏幕上就串成一条连续的线
    for (let k = 0; k < nStrand; k++) {
      const u = (k + 0.5) / nStrand;
      const [x, y, z] = limbPoint(limb, u);
      push(
        x,
        y,
        z,
        1,
        // 丝的芯细一点：粗了会糊成一根管子
        0.55 * rand2(0.85, 1.2) * (1.12 - 0.28 * u),
        0,
        u,
        0,
        clamp01((y - TREE.baseY) / TREE.height)
      );
    }

    // 梢上的亮珠：一根丝拉到梢，总得有个"头"
    {
      const [x, y, z] = limbPoint(limb, 1);
      push(
        x,
        y,
        z,
        2,
        1.9 * rand2(0.85, 1.35),
        Math.random() < 0.16 ? 1 : 0,
        1,
        0,
        clamp01((y - TREE.baseY) / TREE.height)
      );
    }

    // 针叶：不是散点，是一根根**朝斜下方伸出去的短针**。
    // 散点看着像撒了把芝麻；串成小针之后，放大能数出一根一根，
    // 缩小就化成枝条边上毛茸茸的一圈。
    const needleCount = Math.max(3, Math.round(nFuzz / 3));
    for (let k = 0; k < needleCount; k++) {
      // 根部密、梢部稀
      const u = Math.pow((k + Math.random() * 0.9) / needleCount, 0.88);
      const [x0, y0, z0] = limbPoint(limb, u);

      const ang = limb.a0 + (limb.a1 - limb.a0) * Math.pow(u, 0.85);
      const perpX = -Math.sin(ang);
      const perpZ = Math.cos(ang);

      // 针叶有多长：越靠梢越短，整条枝才像收尖了
      const reach = (0.048 + rSpan * 0.062) * (1 - 0.4 * u) * rand2(0.65, 1.3);
      // 左右随便挑一边长，偶尔朝正下方
      const side = Math.random() < 0.5 ? -1 : 1;
      const outward = rand2(0.55, 1.0) * side;
      const down = rand2(0.5, 1.1);
      // 3 颗点串成一根针：外层那点变细变暗，针尖是收的
      const steps = 3;
      const tint = u > 0.62 && Math.random() < 0.05 ? 1 : 0;

      // 有一部分针叶的末端挂一颗冷白的霜珠：树梢就"结了霜"，
      // 剪影上多一层细碎的高光，远看才不是一团糊的绿
      const frosted = Math.random() < 0.22;

      for (let j = 0; j < steps; j++) {
        const f = (j + 0.55) / steps;
        // 往下带一点弧度：针叶是垂的，不是直挺挺的棍
        const x = x0 + perpX * outward * reach * f;
        const z = z0 + perpZ * outward * reach * f;
        const y = y0 - down * reach * f * (1 + 0.3 * f);
        push(
          x,
          y,
          z,
          0,
          (0.72 - 0.32 * f) * (0.85 + 0.5 * (1 - u)) * rand2(0.9, 1.25),
          frosted && j === steps - 1 ? 2 : tint,
          u,
          -down * f,
          clamp01((y - TREE.baseY) / TREE.height)
        );
      }
    }
  }

  // 内芯：锥体内部撒一层又大又暗的点。树不能只是一层壳，
  // 里面要有东西透出来，转到侧面才不是一张纸
  const glowBudget = Math.round(count * 0.02);
  for (let i = 0; i < glowBudget; i++) {
    const t = Math.pow(Math.random(), 0.78);
    const y = TREE.baseY + t * TREE.height * 0.97;
    const R = TREE.baseRadius * Math.pow(1 - t, 0.94);
    const a = Math.random() * TAU;
    const r = R * Math.sqrt(Math.random()) * 0.9;
    push(Math.cos(a) * r, y, Math.sin(a) * r, 3, rand2(8, 16), 0, 0.05, 0, t);
  }
}

/** 树体粒子 */

export function createTree(count) {
  // 先按枝条攒点，点数是"按枝条长度分"的，最后会略多于或少于 count，
  // 所以先用普通数组，攒完再转成定长 typed array
  const raw = {
    positions: [],
    phases: [],
    sizes: [],
    heights: [],
    tints: [],
    radials: [],
    seeds: [],
    ups: [],
    cores: [],
  };
  buildTreeBody(count, raw);

  // 点数按"每根枝分多少"来定，最后和 count 有两三个百分点的出入，没关系
  const total = raw.positions.length / 3;
  const order = new Uint32Array(total);
  for (let i = 0; i < total; i++) order[i] = i;
  for (let i = total - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }

  // 打乱是有原因的：降档时 setDrawCount 只画前 N 个点，
  // 而生成器是按枝层从下往上攒的——不打乱的话，降一档就只剩树底几层
  const positionsRaw = raw.positions;
  const shuffle = (src, stride = 1) => {
    const out = new Float32Array(src.length);
    for (let i = 0; i < total; i++) {
      for (let k = 0; k < stride; k++) out[i * stride + k] = src[order[i] * stride + k];
    }
    return out;
  };

  const positions = shuffle(positionsRaw, 3);
  const phases = shuffle(raw.phases);
  const sizes = shuffle(raw.sizes);
  const heights = shuffle(raw.heights);
  const tints = shuffle(raw.tints);
  const radials = shuffle(raw.radials);
  const seeds = shuffle(raw.seeds);
  const ups = shuffle(raw.ups);
  const cores = shuffle(raw.cores);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(tints, 1));
  geometry.setAttribute('aRadial', new THREE.BufferAttribute(radials, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aUp', new THREE.BufferAttribute(ups, 1));
  // 0 = 光尘，1 = 丝，2 = 梢上的亮珠，3 = 内芯辉光
  geometry.setAttribute('aCore', new THREE.BufferAttribute(cores, 1));
  geometry.computeBoundingSphere();

  // 点数越少，每个点就得更亮：结构是"点聚成枝"，
  // 点稀了枝就断成一段一段，low 档整棵树会散掉
  const countGain = Math.min(1.75, Math.pow(72000 / Math.max(1, count), 0.45));

  const uniforms = {
    uTime: { value: 0 },
    uGain: { value: countGain },
    uProgress: { value: 0 },
    uPixelRatio: { value: 1 },
    // 开场丝带扫过的那一层：丝带带头压到哪，这里就亮到哪
    uBandHeight: { value: 1 },
    uBand: { value: 0 },
    uBottom: { value: new THREE.Color(PALETTE.treeBottom) },
    uMid: { value: new THREE.Color(PALETTE.treeMid) },
    uTop: { value: new THREE.Color(PALETTE.treeTop) },
    uWarm: { value: new THREE.Color(PALETTE.treeWarm) },
    // 枝梢上那层冷白：树才有"结了点霜"的层次，不然整棵是一个绿块
    uFrost: { value: new THREE.Color(0xd8f6ff) },
    // 极光的两个极端色：一个偏紫、一个偏金，在树身上缓慢交替
    uAuroraA: { value: new THREE.Color(0x8f6cf5) },
    uAuroraB: { value: new THREE.Color(0xffc98a) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      uniform float uGain;
      uniform float uPixelRatio;
      uniform float uBandHeight;
      uniform float uBand;
      uniform vec3 uBottom;
      uniform vec3 uMid;
      uniform vec3 uTop;
      uniform vec3 uWarm;
      uniform vec3 uFrost;
      uniform vec3 uAuroraA;
      uniform vec3 uAuroraB;

      attribute float aPhase;
      attribute float aSize;
      attribute float aHeight;
      attribute float aTint;
      attribute float aRadial;
      attribute float aSeed;
      attribute float aUp;
      attribute float aCore;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec3 p = position;

        // 树梢晃得比树根明显，像有微风穿过
        float sway = smoothstep(0.12, 1.0, aHeight);
        p.x += sin(uTime * 0.55 + aPhase * 0.8 + aHeight * 5.0) * 0.06 * sway;
        p.z += cos(uTime * 0.47 + aPhase * 0.6 + aHeight * 4.0) * 0.055 * sway;
        p.y += sin(uTime * 0.8 + aPhase) * 0.014 * sway;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;

        // 生长：星星先亮，光从上往下流（用 1.0 - aHeight 把顺序翻过来）
        float reveal = smoothstep(0.0, 0.1, uProgress * 1.12 - (1.0 - aHeight));

        float twinkle = 0.5 + 0.5 * sin(uTime * (0.7 + aPhase * 0.9) + aPhase * 5.0);
        float brightness = 0.5 + 0.5 * twinkle;

        // 枝条是一层一层往下叠的：沿高度给一个周期起伏，
        // 再乘一层低频的疏密，免得整棵树均匀得像一堵墙
        float tier = 0.5 + 0.5 * sin(aHeight * 46.0 + aPhase * 1.7);
        // 注意：patch 在 GLSL ES 里是保留字，编译不过整个材质就没了
        float clump = 0.55 + 0.45 * sin(aSeed * 37.0 + aHeight * 7.0);
        // 越靠里越暗，前后才有厚度
        float depth = mix(0.4, 1.0, aRadial);
        // 枝条的上表面受光、底面背光：一层粒子能读出"枝"全靠这个明暗差
        float lit = 0.74 + 0.26 * (aUp * 0.5 + 0.5);
        // 乘一个系数把整体亮度补回来：层次是相对的起伏，
        // 不能靠整体压暗来做，否则整棵树会直接消失
        float base = depth * lit * (0.42 + 0.58 * tier) * (0.7 + 0.3 * clump) * 1.72 * uGain;

        // aCore：0 光尘 / 1 丝 / 2 梢上的亮珠 / 3 内芯辉光
        float isStrand = step(0.5, aCore) * (1.0 - step(1.5, aCore));
        float isTip = step(1.5, aCore) * (1.0 - step(2.5, aCore));
        float isGlow = step(2.5, aCore);

        // 丝要稳、要亮、少闪；光尘才负责闪烁；内芯只是一层很暗的底光
        float shade = mix(base * 0.86, base * 1.35, isStrand);
        shade = mix(shade, base * 2.3, isTip);
        shade = mix(shade, 0.12, isGlow);

        // 丝不跟着 aRadial 涨：丝得是一根粗细一致的线，不是一条锥
        float sizeMul = mix(0.85 + 0.3 * aRadial, 1.0, isStrand);
        gl_PointSize = aSize * uPixelRatio * (26.0 / max(0.6, -mv.z))
          * (0.85 + 0.35 * twinkle) * sizeMul;

        // 三段：根部的紫收得紧一点（只占底下三成），青绿撑住中段，梢上泛白
        vec3 col = mix(uBottom, uMid, smoothstep(0.0, 0.42, aHeight));
        col = mix(col, uTop, smoothstep(0.45, 1.0, aHeight));
        // aTint：1 = 暖色浆果，2 = 针尖的霜
        float isFrost = step(1.5, aTint);
        col = mix(col, uWarm, aTint * (1.0 - isFrost) * 0.85);
        col = mix(col, uFrost, isFrost * 0.85);
        // 枝梢挂一点冷白，像落了层薄霜
        col = mix(col, uFrost, smoothstep(0.9, 1.0, aRadial) * 0.18);

        // 极光：色相沿高度和方位慢慢地爬，青紫金在树身上流动，
        // 不是一块死绿。频率很低，看久了才觉得"在动"
        float az = atan(p.z, p.x);
        float flow = uTime * 0.19 + aHeight * 2.4 + az * 0.45;
        float aur = 0.5 + 0.5 * sin(flow);
        col = mix(col, uAuroraA, aur * 0.2);
        col = mix(col, uAuroraB, (1.0 - aur) * 0.16);
        // 梢上的珠子偏金：和树上别处的金色呼应
        col = mix(col, uAuroraB, isTip * 0.45);
        // 内芯是一团偏紫的雾，从树里面透出来
        col = mix(col, uAuroraA * 1.1, isGlow * 0.8);
        // 层的起伏连颜色一起压：枝条之间的缝更深，层次才看得出来
        col *= 0.72 + 0.38 * tier;

        // 丝带带头扫过的那一圈：紧跟着点亮边界，比周围亮一点，
        // 看上去是丝带把树叶点着的，而不是树自己在淡入
        float band = uBand * exp(-pow((aHeight - uBandHeight) * 4.5, 2.0));

        vColor = col;
        // 丝的亮度要稳：它负责"结构"，一闪一闪就散了
        float flicker = mix(0.15 + 0.42 * brightness, 0.52 + 0.2 * brightness, isStrand);
        flicker = mix(flicker, 0.95, isTip);
        flicker = mix(flicker, 0.5, isGlow);

        vAlpha = reveal * flicker * (1.0 + 0.85 * band) * shade;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        float d = length(gl_PointCoord - 0.5);
        float falloff = smoothstep(0.5, 0.02, d);
        float alpha = falloff * vAlpha;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(vColor * (0.85 + falloff * 0.55), alpha);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.renderOrder = 2;

  /* ---------------- 灯串：一条更紧的螺旋，亮度波自上而下流动 ---------------- */

  const stringCount = Math.round(count * 0.014) + 320;
  const sPos = new Float32Array(stringCount * 3);
  const sPhase = new Float32Array(stringCount);
  const sHeight = new Float32Array(stringCount);
  const sSize = new Float32Array(stringCount);

  for (let i = 0; i < stringCount; i++) {
    const t = i / (stringCount - 1);
    const angle = t * TREE.turns * 0.62 * TAU;
    const radius = TREE.baseRadius * Math.pow(1 - t, 0.94) * 0.92;
    sPos[i * 3] = Math.cos(angle) * radius;
    sPos[i * 3 + 1] = TREE.baseY + t * TREE.height;
    sPos[i * 3 + 2] = Math.sin(angle) * radius;
    sHeight[i] = t;
    sPhase[i] = Math.random() * TAU;
    sSize[i] = 1.0 + Math.random() * 1.5;
  }

  const sGeometry = new THREE.BufferGeometry();
  sGeometry.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  sGeometry.setAttribute('aPhase', new THREE.BufferAttribute(sPhase, 1));
  sGeometry.setAttribute('aHeight', new THREE.BufferAttribute(sHeight, 1));
  sGeometry.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
  sGeometry.computeBoundingSphere();

  const sUniforms = {
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uPixelRatio: { value: 1 },
    uColor: { value: new THREE.Color(PALETTE.string) },
  };

  const sMaterial = new THREE.ShaderMaterial({
    uniforms: sUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      uniform float uGain;
      uniform float uPixelRatio;

      attribute float aPhase;
      attribute float aHeight;
      attribute float aSize;

      varying float vAlpha;

      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;

        float reveal = smoothstep(0.0, 0.08, uProgress * 1.08 - (1.0 - aHeight));
        // 亮波沿螺旋向下跑
        float wave = 0.22 + 0.78 * pow(0.5 + 0.5 * sin(aHeight * 46.0 - uTime * 2.8 + aPhase * 0.4), 4.0);

        gl_PointSize = aSize * uPixelRatio * (30.0 / max(0.6, -mv.z)) * (0.8 + wave * 0.5);
        vAlpha = reveal * wave * 0.8;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        float d = length(gl_PointCoord - 0.5);
        float falloff = smoothstep(0.5, 0.0, d);
        float alpha = falloff * vAlpha;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(uColor * (1.15 + falloff * 0.7), alpha);
      }
    `,
  });

  const string = new THREE.Points(sGeometry, sMaterial);
  string.renderOrder = 3;

  const group = new THREE.Group();
  group.add(points, string);

  return {
    group,
    points,
    string,
    update(time) {
      uniforms.uTime.value = time;
      sUniforms.uTime.value = time;
    },
    setProgress(value) {
      uniforms.uProgress.value = value;
      sUniforms.uProgress.value = value;
    },
    /** 开场丝带的带头高度（0 底 1 顶）和强度，用来加亮它扫过的那一圈 */
    setRibbonBand(height, strength) {
      uniforms.uBandHeight.value = height;
      uniforms.uBand.value = strength;
    },
    setPixelRatio(value) {
      uniforms.uPixelRatio.value = value;
      sUniforms.uPixelRatio.value = value;
    },
    /** 降档时点数砍半、泛光也关了，得把剩下的点亮度补上来 */
    setGain(value) {
      uniforms.uGain.value = value;
    },
    /** 粒子坐标（组合技炸开时要用同一套起点，才能接着树形无缝接管） */
    getPositions() {
      return positions;
    },
    /** 降画质时只减少绘制数量，不重建几何体 */
    setDrawCount(n) {
      points.geometry.setDrawRange(0, n);
    },
    setVisible(visible) {
      group.visible = visible;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      sGeometry.dispose();
      sMaterial.dispose();
    },
  };
}

/** 树体表面上的一个点：给挂饰定位用，heightRatio 决定挂多高 */
export function pointOnTree(heightRatio, angle, offset = 1.06) {
  const t = THREE.MathUtils.clamp(heightRatio, 0.02, 0.96);
  const radius = TREE.baseRadius * Math.pow(1 - t, 0.94) * offset;
  return new THREE.Vector3(
    Math.cos(angle) * radius,
    TREE.baseY + t * TREE.height,
    Math.sin(angle) * radius
  );
}
