/**
 * lantern-glide — canvas renderer.
 *
 * Draws one frame of the world: dusk sky gradient, stars, layered parallax
 * hills and bamboo forest, the bamboo gates, the glowing paper lantern, and
 * ambient fireflies / embers. Pure presentation — it reads game state from
 * logic.js but never mutates it; all animation state (parallax scroll,
 * particles, visual time) lives here.
 *
 * Performance notes (~60 fps target):
 *  - Glows are pre-rendered radial-gradient sprites composited with
 *    'lighter' instead of per-frame shadowBlur / gradient allocation.
 *  - The sky gradient is cached and rebuilt only when the canvas height
 *    changes; parallax layers are simple fills on an 8 px grid.
 *  - Particle counts are bounded (fireflies fixed, embers pooled).
 *
 * The world is authored at 480x720 (WORLD_WIDTH x WORLD_HEIGHT); draw()
 * letterboxes and centers it inside whatever canvas size main.js gives it.
 */

import {
  WORLD_WIDTH,
  WORLD_HEIGHT,
  LANTERN_RADIUS,
  GATE_WIDTH,
  GATE_SPEED,
} from './logic.js';

// -- palette (dusk) -----------------------------------------------------------

const BAR_COLOR = '#05060f'; // letterbox bars
const SKY_TOP = '#0b1030';
const SKY_MID = '#3b1d52';
const SKY_WARM = '#a34a3f';
const SKY_HORIZON = '#e8934a';
const HILL_FAR = '#2a1c46';
const HILL_MID = '#1d1334';
const BAMBOO_FAR = '#16281e';
const BAMBOO_NEAR = '#0d1a13';
const STAR_COLOR = 'rgba(255, 244, 214, 0.85)';

// -- helpers -------------------------------------------------------------------

/**
 * Deterministic pseudo-random in [0,1) from an integer — used for stable
 * procedural layouts (stars, hill seeds, bamboo stalks) that must not
 * jitter between frames.
 * @param {number} n
 * @returns {number}
 */
function rand01(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Pre-render a radial glow sprite once; later drawn with 'lighter'
 * compositing — far cheaper than shadowBlur or per-frame gradients.
 * @param {number} size sprite edge in px
 * @param {string} inner rgba color at the center
 * @param {string} outer rgba color at the rim (should be alpha 0)
 * @returns {HTMLCanvasElement}
 */
function makeGlowSprite(size, inner, outer) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(
    size / 2, size / 2, 0,
    size / 2, size / 2, size / 2,
  );
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

// -- renderer --------------------------------------------------------------------

/**
 * Create the renderer bound to a canvas.
 * @param {HTMLCanvasElement} canvas
 */
export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('createRenderer: canvas 2d context unavailable');

  // Pre-rendered glow sprites.
  const glowLantern = makeGlowSprite(256, 'rgba(255,176,80,0.55)', 'rgba(255,140,50,0)');
  const glowFirefly = makeGlowSprite(32, 'rgba(216,255,138,0.9)', 'rgba(216,255,138,0)');
  const glowEmber = makeGlowSprite(24, 'rgba(255,157,92,0.9)', 'rgba(255,157,92,0)');

  // Cached sky gradient (world space — built once).
  let skyGrad = null;

  // Visual-only animation state — never touches game state.
  let scroll = 0; // parallax distance, advanced by draw(dt)
  let vt = 0; // visual time, for flicker / wander / twinkle
  const fireflies = [];
  const embers = [];
  const MAX_EMBERS = 40;
  const EMBER_RATE = 6; // embers per second
  let emberAcc = 0;

  // Seed the firefly population deterministically (fixed count, wraps on screen).
  for (let i = 0; i < 14; i++) {
    fireflies.push({
      x: rand01(i * 3 + 1) * WORLD_WIDTH,
      y: rand01(i * 5 + 2) * WORLD_HEIGHT * 0.85,
      phase: rand01(i * 7 + 3) * Math.PI * 2,
      speed: 0.4 + rand01(i * 11 + 4) * 0.8,
      size: 7 + rand01(i * 13 + 5) * 9,
    });
  }

  // -- background layers --------------------------------------------------------

  /** Dusk sky: vertical gradient in world space, built once and cached. */
  function drawSky() {
    if (!skyGrad) {
      skyGrad = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
      skyGrad.addColorStop(0, SKY_TOP);
      skyGrad.addColorStop(0.45, SKY_MID);
      skyGrad.addColorStop(0.72, SKY_WARM);
      skyGrad.addColorStop(1, SKY_HORIZON);
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }

  /** Fixed star field in the upper sky with a gentle twinkle. */
  function drawStars() {
    ctx.fillStyle = STAR_COLOR;
    for (let i = 0; i < 46; i++) {
      const x = rand01(i * 17 + 6) * WORLD_WIDTH;
      const y = rand01(i * 19 + 7) * WORLD_HEIGHT * 0.5;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(vt * (0.6 + rand01(i) * 1.2) + i));
      const s = 0.6 + rand01(i * 23 + 8) * 1.3;
      ctx.globalAlpha = tw * (1 - y / (WORLD_HEIGHT * 0.6));
      ctx.fillRect(x, y, s, s);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * One silhouette hill layer: two summed sines sampled on an 8 px grid,
   * scrolled by `scroll * factor` for parallax.
   */
  function hillLayer(factor, baseY, amp1, f1, amp2, f2, color) {
    const off = scroll * factor;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, WORLD_HEIGHT);
    for (let x = 0; x <= WORLD_WIDTH; x += 8) {
      const y =
        baseY +
        Math.sin((x + off) * f1) * amp1 +
        Math.sin((x + off) * f2 + 1.7) * amp2;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(WORLD_WIDTH, WORLD_HEIGHT);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * A bamboo forest layer: stalks on a deterministic grid that wraps as the
   * parallax scroll advances. Each stalk gets node rings for texture.
   */
  function bambooLayer(factor, spacing, color, wMin, wMax, hBase, hVar) {
    const off = scroll * factor;
    const first = Math.floor(off / spacing) - 1;
    const count = Math.ceil(WORLD_WIDTH / spacing) + 2;
    ctx.fillStyle = color;
    for (let k = 0; k < count; k++) {
      const i = first + k;
      const x = i * spacing - off + rand01(i * 3 + 1) * spacing * 0.6;
      const w = wMin + rand01(i * 7 + 3) * (wMax - wMin);
      const h = WORLD_HEIGHT * (hBase + rand01(i * 13 + 11) * hVar);
      const top = WORLD_HEIGHT - h;
      ctx.fillRect(x, top, w, h);
      // Node rings every ~46 px.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
      for (let y = top + 20; y < WORLD_HEIGHT; y += 46) {
        ctx.fillRect(x - 0.5, y, w + 1, 2.5);
      }
      ctx.fillStyle = color;
    }
  }

  // -- gameplay visuals ----------------------------------------------------------

  /**
   * One bamboo gate column segment (above or below the gap): vertical green
   * gradient, node rings every ~34 px, subtle dark outline.
   */
  function drawBambooColumn(x, y, w, h) {
    if (h <= 0) return;
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, '#2c5230');
    grad.addColorStop(0.35, '#4a7c42');
    grad.addColorStop(0.7, '#33612f');
    grad.addColorStop(1, '#1e3a20');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    // Node rings.
    ctx.fillStyle = 'rgba(10, 25, 12, 0.55)';
    const startY = Math.ceil(y / 34) * 34;
    for (let ry = startY; ry < y + h; ry += 34) {
      ctx.fillRect(x, ry, w, 3);
    }
    // Outline.
    ctx.strokeStyle = 'rgba(8, 18, 10, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
  }

  /** All gates from game state: top column hangs from the ceiling, bottom rises from the floor. */
  function drawGates(state) {
    for (const g of state.gates) {
      const topH = g.gapY - g.gap / 2;
      const botY = g.gapY + g.gap / 2;
      drawBambooColumn(g.x, 0, GATE_WIDTH, topH);
      drawBambooColumn(g.x, botY, GATE_WIDTH, WORLD_HEIGHT - botY);
    }
  }

  /**
   * The paper lantern: warm halo sprite (flickering), tilted paper body with
   * horizontal ribs, caps, tassel, and an inner flame.
   */
  function drawLantern(state) {
    const L = state.lantern;
    const r = LANTERN_RADIUS;
    const tilt = Math.max(-0.3, Math.min(0.45, L.vy * 0.0006));
    const flick = 1 + Math.sin(vt * 17) * 0.05 + Math.sin(vt * 31 + 1.3) * 0.03;

    ctx.save();
    ctx.translate(L.x, L.y);

    // Halo (additive, behind body).
    const gs = 190 * flick * (r / 18);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(glowLantern, -gs / 2, -gs / 2, gs, gs);
    ctx.globalCompositeOperation = 'source-over';

    ctx.rotate(tilt);

    // Paper body.
    const bw = r * 1.25;
    const bh = r * 1.45;
    const body = ctx.createRadialGradient(0, -bh * 0.25, r * 0.2, 0, 0, bh * 1.2);
    body.addColorStop(0, '#ffe3ae');
    body.addColorStop(0.5, '#ffb054');
    body.addColorStop(1, '#e8703a');
    ctx.beginPath();
    ctx.ellipse(0, 0, bw, bh, 0, 0, Math.PI * 2);
    ctx.fillStyle = body;
    ctx.fill();

    // Horizontal bamboo ribs, clipped to the body.
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(170, 70, 25, 0.4)';
    ctx.lineWidth = 1;
    for (let ry = -bh + 6; ry < bh; ry += 7) {
      ctx.beginPath();
      ctx.moveTo(-bw, ry);
      ctx.lineTo(bw, ry);
      ctx.stroke();
    }
    ctx.restore();

    // Inner flame (flickering bright core).
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = `rgba(255, 240, 190, ${0.5 + 0.2 * Math.sin(vt * 23)})`;
    ctx.beginPath();
    ctx.ellipse(0, bh * 0.1, bw * 0.35 * flick, bh * 0.45 * flick, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // Caps (top and bottom).
    ctx.fillStyle = '#7a3b1e';
    ctx.fillRect(-bw * 0.45, -bh - 3, bw * 0.9, 5);
    ctx.fillRect(-bw * 0.35, bh - 2, bw * 0.7, 4);

    // Tassel.
    ctx.strokeStyle = '#c8452e';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, bh + 2);
    ctx.lineTo(Math.sin(vt * 3) * 2, bh + 10);
    ctx.stroke();
    ctx.fillStyle = '#e05a35';
    ctx.beginPath();
    ctx.moveTo(-3, bh + 10);
    ctx.lineTo(3, bh + 10);
    ctx.lineTo(0, bh + 17);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  // -- particles ---------------------------------------------------------------

  /** Fireflies: deterministic wander around each seed point, pulsing glow, wrap at edges. */
  function drawFireflies(dt) {
    ctx.globalCompositeOperation = 'lighter';
    for (const f of fireflies) {
      f.x += (Math.sin(vt * 0.6 * f.speed + f.phase) * 14 - 4) * dt;
      f.y += Math.cos(vt * 0.45 * f.speed + f.phase * 1.3) * 10 * dt;
      if (f.x < -20) f.x += WORLD_WIDTH + 40;
      if (f.x > WORLD_WIDTH + 20) f.x -= WORLD_WIDTH + 40;
      if (f.y < -20) f.y += WORLD_HEIGHT + 40;
      if (f.y > WORLD_HEIGHT + 20) f.y -= WORLD_HEIGHT + 40;
      const pulse = 0.25 + 0.75 * Math.pow(Math.sin(vt * 1.7 * f.speed + f.phase), 2);
      const s = f.size * (0.7 + pulse * 0.6);
      ctx.globalAlpha = pulse;
      ctx.drawImage(glowFirefly, f.x - s / 2, f.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Embers: spawn at the lantern, drift up-left with wobble, fade, pooled cap. */
  function drawEmbers(state, dt) {
    const L = state.lantern;
    emberAcc += EMBER_RATE * dt;
    while (emberAcc >= 1) {
      emberAcc -= 1;
      if (embers.length < MAX_EMBERS) {
        embers.push({
          x: L.x + (Math.random() - 0.5) * 14,
          y: L.y - 4 + (Math.random() - 0.5) * 10,
          vx: -18 + Math.random() * 10,
          vy: -26 - Math.random() * 22,
          life: 0,
          maxLife: 1.1 + Math.random() * 1.2,
          size: 3 + Math.random() * 4,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.life += dt;
      if (e.life >= e.maxLife) {
        embers.splice(i, 1);
        continue;
      }
      e.x += (e.vx + Math.sin(vt * 2.2 + e.phase) * 9) * dt;
      e.y += e.vy * dt;
      const t = e.life / e.maxLife;
      ctx.globalAlpha = (1 - t) * (1 - t);
      const s = e.size * (1 + t);
      ctx.drawImage(glowEmber, e.x - s / 2, e.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // -- frame orchestration ------------------------------------------------------

  /**
   * Draw one full frame. Reads game state, advances visual-only animation,
   * never mutates state.
   * @param {object} state game state from logic.js ({phase, lantern, gates, ...})
   * @param {number} dt seconds since the previous frame (clamped to [0, 0.05])
   */
  function draw(state, dt) {
    const cw = canvas.width;
    const ch = canvas.height;
    if (cw <= 0 || ch <= 0) return; // hidden / not sized yet

    // Advance visual time and parallax scroll (ambient drift when not playing).
    const step = Math.min(Math.max(dt, 0), 0.05);
    vt += step;
    const speed = state.phase === 'playing' ? GATE_SPEED : GATE_SPEED * 0.25;
    scroll += speed * step;

    // Clear whole canvas (letterbox bars), then fit the world, centered.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BAR_COLOR;
    ctx.fillRect(0, 0, cw, ch);
    const scale = Math.min(cw / WORLD_WIDTH, ch / WORLD_HEIGHT);
    const ox = (cw - WORLD_WIDTH * scale) / 2;
    const oy = (ch - WORLD_HEIGHT * scale) / 2;
    ctx.setTransform(scale, 0, 0, scale, ox, oy);

    // Clip everything to the world rect.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.clip();

    drawSky();
    drawStars();
    hillLayer(0.12, WORLD_HEIGHT * 0.62, 26, 0.011, 14, 0.027, HILL_FAR);
    hillLayer(0.22, WORLD_HEIGHT * 0.74, 20, 0.016, 11, 0.035, HILL_MID);
    bambooLayer(0.35, 56, BAMBOO_FAR, 5, 9, 0.45, 0.3);
    bambooLayer(0.6, 92, BAMBOO_NEAR, 8, 14, 0.6, 0.25);

    drawGates(state);
    drawFireflies(step);
    drawLantern(state);
    drawEmbers(state, step);

    ctx.restore();
  }

  return { draw };
}