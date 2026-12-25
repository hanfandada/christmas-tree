import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/**
 * 可擦的"霜窗"（#25）。
 *
 * 一块结霜的玻璃：鼠标/手指划过的地方霜被抹开，露出下面已经渲染好的场景；
 * 松手之后霜会慢慢地重新长回来。
 *
 * 做法和 [foggy-glass](https://github.com/michmich02/foggy-glass) 一样，
 * 就是两样东西：
 *   1. 一张 mask（遮罩）—— 记录"哪里被擦过"。这里用一张 2D canvas：
 *      擦 = destination-out 画圆，回霜 = 每帧叠一层很淡的白。
 *   2. 一层程序化霜 —— 噪声打底的雾 + ridged noise 的冰花 + 细碎霜粒，
 *      alpha 乘上 mask，擦过的地方就透明了。
 *
 * 湿边：采样 mask 的梯度，被推开的水汽在边缘堆一圈亮线 —— 这是"真在擦玻璃"的关键。
 */

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tMask;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uStrength;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * vnoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 scene = texture2D(tDiffuse, vUv).rgb;

    // mask 的 alpha：1 = 结着霜，0 = 被擦开
    float wipe = texture2D(tMask, vUv).a;

    float aspect = uResolution.x / max(1.0, uResolution.y);
    vec2 p = vec2(vUv.x * aspect, vUv.y);

    // 冰花：多方向 ridged noise 叠出来的蕨叶状冰晶
    // （单层 fbm 只会得到"云"，冰晶必须由 abs() 折出来的亮棱构成）
    vec2 q = p * 2.6;
    float fern = 0.0;
    float amp = 1.0;
    for (int i = 0; i < 4; i++) {
      float n = fbm(q + float(i) * 13.7);
      float r = 1.0 - abs(n * 2.0 - 1.0);
      fern += amp * r * r;
      q = (mat2(0.8, -0.6, 0.6, 0.8) * q) * 1.9;
      amp *= 0.55;
    }
    fern /= 1.8;

    // 细颗粒：冰晶表面的磨砂感
    float grain = vnoise(p * 140.0);

    // 大块的云只留一点点做底，别让它抢戏
    float haze = fbm(p * 1.6 + 3.7);

    float density = smoothstep(0.16, 0.86, fern * 0.82 + grain * 0.16 + haze * 0.1);
    density = clamp(density, 0.0, 1.0);

    // 细碎的霜粒，像雪面在闪
    vec2 cell = floor(p * 260.0);
    float sparkle = step(0.9955, hash21(cell));
    sparkle *= 0.55 + 0.45 * sin(uTime * 2.6 + hash21(cell + 3.0) * 40.0);

    // 霜本身：中间半透明、边缘更实；整体偏冷白
    // 不要整块盖死：薄的霜要能透出下面的一点光
    float frost = (0.32 + 0.42 * density) * wipe;
    vec3 frostCol = mix(vec3(0.62, 0.72, 0.88), vec3(1.0, 0.99, 0.96), density);
    frostCol += sparkle * vec3(0.9, 0.96, 1.0) * 0.85;

    // 被擦开的边缘：mask 的梯度
    float e = 1.0 / 256.0;
    float wx = texture2D(tMask, vUv + vec2(e, 0.0)).a - texture2D(tMask, vUv - vec2(e, 0.0)).a;
    float wy = texture2D(tMask, vUv + vec2(0.0, e)).a - texture2D(tMask, vUv - vec2(0.0, e)).a;
    float edge = length(vec2(wx, wy));

    float a = frost * uStrength;
    vec3 col = mix(scene, frostCol, a);
    // 湿边：擦过的地方，水汽被推到边上堆成一圈亮线
    col += edge * vec3(0.72, 0.84, 1.0) * 1.1 * uStrength;

    gl_FragColor = vec4(col, 1.0);
  }
`;

/** 霜层只在打开时才跑 */
export function createFrost() {
  const mask = document.createElement('canvas');
  mask.width = 512;
  mask.height = 512;
  const ctx = mask.getContext('2d');

  const texture = new THREE.CanvasTexture(mask);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  function fillFrost() {
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, mask.width, mask.height);
    texture.needsUpdate = true;
  }

  function resize() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const w = 512;
    const h = Math.max(160, Math.round(w / aspect));
    if (mask.width !== w || mask.height !== h) {
      mask.width = w;
      mask.height = h;
    }
    fillFrost();
  }
  resize();

  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tMask: { value: texture },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uStrength: { value: 0 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  // UniformsUtils.clone 会把贴图克隆一份，cloned 的 CanvasTexture 不会跟着
  // needsUpdate —— 直接换回我们一直在更新的这张
  pass.uniforms.tMask.value = texture;

  let active = false;
  let strength = 0;
  let last = null;
  let hasPointer = false;

  /** 世界坐标（CSS 像素）→ 画到 mask 上的一次擦除 */
  function strokeTo(x, y, radius) {
    const scale = mask.width / window.innerWidth;
    const r = radius * scale;
    const px = x * scale;
    const py = y * (mask.height / window.innerHeight);

    const draw = (cx, cy) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      // #27：中心到 72% 半径要完全擦掉，只留边上羽化 ——
      // 原来是到 60% 就衰减到 0.92，擦过的地方还剩一层薄雾
      g.addColorStop(0, 'rgba(0, 0, 0, 1)');
      g.addColorStop(0.72, 'rgba(0, 0, 0, 1)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };

    const prev = last;
    ctx.globalCompositeOperation = 'destination-out';
    if (prev) {
      // 两次事件之间距离大了就补几个圆，轨迹才是连续的线
      const dist = Math.hypot(px - prev.px, py - prev.py);
      const steps = Math.max(1, Math.ceil(dist / (r * 0.45)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        draw(prev.px + (px - prev.px) * t, prev.py + (py - prev.py) * t);
      }
    } else {
      draw(px, py);
    }
    last = { px, py };
    texture.needsUpdate = true;
  }

  function onDown(e) {
    if (!active) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    hasPointer = true;
    strokeTo(e.clientX, e.clientY, 64);
    e.preventDefault();
  }
  function onMove(e) {
    if (!active || !hasPointer) return;
    strokeTo(e.clientX, e.clientY, 64);
  }
  function onUp() {
    hasPointer = false;
    last = null;
  }

  window.addEventListener('pointerdown', onDown, { passive: false });
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });
  window.addEventListener('resize', resize);

  let lastTime = 0;

  return {
    pass,

    get active() {
      return active;
    },

    setActive(value) {
      active = !!value;
      if (active) {
        resize();
        strength = 1;
      }
      last = null;
      hasPointer = false;
    },

    /** 手：张开手掌时在屏幕坐标 (x, y) 上擦一笔（#25 P1） */
    wipeAt(x, y, radius = 84) {
      if (!active) return;
      strokeTo(x, y, radius);
    },

    /** 手离开 → 断开这一笔，下一次重新起笔 */
    endStroke() {
      last = null;
    },

    /** 每帧：回霜 + 更新 uniform */
    update(dt, time) {
      pass.uniforms.uTime.value = time;
      pass.uniforms.uResolution.value.set(window.innerWidth, window.innerHeight);
      pass.enabled = strength > 0.001 || active;

      if (active) {
        // 慢慢长回来：每帧叠一层很淡的白，约 40~50 秒铺满（#27 调慢 5 倍）
        const a = Math.min(0.05, Math.max(0, dt) * 0.032);
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
        ctx.fillRect(0, 0, mask.width, mask.height);
        texture.needsUpdate = true;
      } else if (strength > 0) {
        strength = Math.max(0, strength - dt * 2.2);
      }
      pass.uniforms.uStrength.value = strength;
    },

    dispose() {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('resize', resize);
      texture.dispose();
    },
  };
}
