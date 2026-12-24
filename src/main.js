/**
 * lantern-glide — main entry point (STEP 7).
 *
 * Wires the three modules together:
 *   logic.js   — pure simulation (fixed-timestep updates)
 *   render.js  — canvas world drawing (sky, parallax, gates, lantern, particles)
 *   audio.js   — Web Audio sounds (puff, chime, thud, wind, mute)
 *
 * main.js owns: the requestAnimationFrame loop, flap input (Space / ArrowUp /
 * click / tap), title + game-over screens drawn in canvas pixel space, best
 * score persistence (BEST_KEY), mute persistence + the M toggle, and window
 * resizing with devicePixelRatio handling.
 */

import {
  WORLD_WIDTH,
  WORLD_HEIGHT,
  createGame,
  startGame,
  flap,
  update,
  loadBest,
  saveBest,
} from './logic.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';

// ---------------------------------------------------------------- constants

const FIXED_DT = 1 / 120;    // physics substep, seconds (plan: fixed timestep)
const MAX_FRAME_DT = 0.25;   // clamp so a background tab can't burst the loop
const RESTART_LOCKOUT = 0.6; // seconds after a crash before taps restart
const MUTE_KEY = 'lantern-glide:muted';
const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

const COLOR_SCORE = 'rgba(255, 244, 214, 0.94)';
const COLOR_TITLE = '#ffe9c4';
const COLOR_SUB = 'rgba(232, 217, 176, 0.78)';
const COLOR_WARN = 'rgba(232, 147, 74, 0.9)';
const COLOR_DIM = 'rgba(6, 8, 18, 0.55)';
const COLOR_PANEL = 'rgba(10, 14, 26, 0.85)';
const COLOR_PANEL_EDGE = 'rgba(232, 147, 74, 0.55)';

// ------------------------------------------------------------------- setup

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const renderer = createRenderer(canvas);
const audio = createAudio();

const storage = safeStorage();
let game = createGame();
let best = loadBest(storage);
let overTimer = 0; // seconds since crash (drives the restart lockout)
let uiTime = 0;    // wall clock for menu pulses (renderer has its own)
let newBestFlag = false; // set when the run just beat the stored best

function safeStorage() {
  try {
    const probe = '__lantern_glide__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    // private mode / disabled storage: hand logic.js a no-op shim so the game
    // still plays without saves (loadBest/saveBest require a storage-like obj)
    return { getItem: () => null, setItem: () => {} };
  }
}

function loadMuted() {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveMuted(muted) {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* no persistence available — mute still works this session */
  }
}

// ------------------------------------------------------------- letterbox fit

/** Same fit math as render.js so HUD/screens align with the play world. */
function worldRect() {
  const cw = canvas.width;
  const ch = canvas.height;
  const scale = Math.min(cw / WORLD_WIDTH, ch / WORLD_HEIGHT);
  const w = WORLD_WIDTH * scale;
  const h = WORLD_HEIGHT * scale;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.round(window.innerHeight * dpr));
}

window.addEventListener('resize', resize);
resize();

// ------------------------------------------------------------- text helpers

function text(str, x, y, px, color, { weight = 700, alpha = 1, shadow = true, align = 'center' } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `${weight} ${Math.round(px)}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = px * 0.18;
    ctx.shadowOffsetY = px * 0.04;
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  ctx.restore();
}

// ------------------------------------------------------------------- screens

function drawScoreHud(r) {
  text(String(game.score), r.x + r.w / 2, r.y + r.h * 0.09, r.h * 0.085, COLOR_SCORE);
  if (audio.muted) {
    text('muted (M)', r.x + r.w * 0.97, r.y + r.h * 0.97, r.h * 0.022,
      COLOR_SUB, { weight: 400, align: 'right' });
  }
}

function drawTitle(r) {
  ctx.save();
  ctx.fillStyle = COLOR_DIM;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();

  const cx = r.x + r.w / 2;
  text('LANTERN GLIDE', cx, r.y + r.h * 0.34, r.h * 0.085, COLOR_TITLE);
  text('guide the lantern through the bamboo gates', cx, r.y + r.h * 0.43, r.h * 0.028, COLOR_SUB, { weight: 400 });

  const pulse = 0.65 + 0.35 * Math.sin(uiTime * 3);
  text('TAP, CLICK or SPACE to fly', cx, r.y + r.h * 0.56, r.h * 0.032, COLOR_WARN, { alpha: pulse });
  text('M toggles sound', cx, r.y + r.h * 0.615, r.h * 0.024, COLOR_SUB, { weight: 400 });

  if (best > 0) {
    text(`BEST  ${best}`, cx, r.y + r.h * 0.70, r.h * 0.03, COLOR_SCORE);
  }
}

function drawGameOver(r) {
  ctx.save();
  ctx.fillStyle = COLOR_DIM;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();

  const px = r.x + r.w * 0.1;
  const py = r.y + r.h * 0.3;
  const pw = r.w * 0.8;
  const ph = r.h * 0.4;
  ctx.save();
  ctx.fillStyle = COLOR_PANEL;
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = COLOR_PANEL_EDGE;
  ctx.lineWidth = Math.max(1, r.h * 0.004);
  ctx.strokeRect(px, py, pw, ph);
  ctx.restore();

  const cx = r.x + r.w / 2;
  text('GAME OVER', cx, py + ph * 0.18, r.h * 0.05, COLOR_WARN);
  text(String(game.score), cx, py + ph * 0.46, r.h * 0.09, COLOR_SCORE);

  const isNewBest = newBestFlag;
  if (isNewBest) {
    text('new best!', cx, py + ph * 0.66, r.h * 0.028, COLOR_TITLE, { alpha: 0.7 + 0.3 * Math.sin(uiTime * 5) });
  } else {
    text(`best  ${best}`, cx, py + ph * 0.66, r.h * 0.028, COLOR_SUB, { weight: 400 });
  }

  if (overTimer >= RESTART_LOCKOUT) {
    const pulse = 0.65 + 0.35 * Math.sin(uiTime * 3);
    text('TAP or SPACE to retry', cx, py + ph * 0.86, r.h * 0.026, COLOR_WARN, { alpha: pulse });
  }
}

// -------------------------------------------------------------- game flow

function handleFlap() {
  audio.unlock(); // first gesture resumes the AudioContext (autoplay policy)
  if (game.phase === 'ready') {
    startGame(game);
    flap(game); // immediate hop so the first tap feels responsive
    audio.puff();
    audio.startWind();
    return;
  }
  if (game.phase === 'playing') {
    flap(game);
    audio.puff();
    return;
  }
  // phase === 'over': restart only after the lockout, so a panicked mash
  // right after the crash can't skip the score screen.
  if (overTimer >= RESTART_LOCKOUT) {
    game = createGame();
    overTimer = 0;
    newBestFlag = false;
  }
}

function onCrash() {
  audio.thud();
  audio.stopWind();
  if (game.score > best) {
    best = game.score;
    newBestFlag = true;
    saveBest(storage, best);
  }
}

// ------------------------------------------------------------------- input

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return; // primary button / touch only
  e.preventDefault();
  handleFlap();
});

window.addEventListener('keydown', (e) => {
  if (e.repeat) return; // held keys must not machine-gun flaps
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'Enter') {
    e.preventDefault(); // stop page scroll / button re-activation
    handleFlap();
  } else if (e.code === 'KeyM') {
    const muted = audio.toggleMute();
    saveMuted(muted);
  }
});

// ------------------------------------------------------------- frame loop

let last = performance.now();
let accumulator = 0;

function frame(now) {
  const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
  last = now;
  uiTime += dt;

  // Fixed-timestep physics: simulate in FIXED_DT substeps so behaviour is
  // identical at 60 Hz, 144 Hz, or after a stall; render once per frame.
  accumulator += dt;
  while (accumulator >= FIXED_DT) {
    if (game.phase === 'over') overTimer += FIXED_DT;
    const { scored, crashed } = update(game, FIXED_DT);
    if (scored > 0) audio.chime();
    if (crashed) onCrash();
    accumulator -= FIXED_DT;
  }

  renderer.draw(game, dt);

  // render.js leaves the world transform active when draw() returns; reset to
  // identity so the HUD/screens below can draw in raw device-pixel space.
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  // HUD + screens draw in canvas pixel space, anchored to the letterboxed
  // world rect so they sit over the play area on any aspect ratio.
  const r = worldRect();
  if (game.phase === 'ready') {
    drawTitle(r);
  } else {
    drawScoreHud(r);
    if (game.phase === 'over') drawGameOver(r);
  }

  requestAnimationFrame(frame);
}

// -------------------------------------------------------------------- boot

audio.setMuted(loadMuted()); // apply persisted mute before any gesture
requestAnimationFrame((now) => {
  last = now;
  requestAnimationFrame(frame);
});