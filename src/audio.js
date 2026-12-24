/**
 * lantern-glide — procedural audio.
 *
 * Web Audio API ONLY: every sound (puff, chime, crash thud, ambient wind)
 * is synthesized in code — no image or sound asset files, per project rules.
 *
 * Design:
 *  - The AudioContext is created lazily on the first unlock()/sound call,
 *    because browsers require a user gesture before audio can start.
 *    main.js calls unlock() from the first pointer/key event.
 *  - All voices route through a single master GainNode; mute ramps that
 *    gain to 0, so the wind loop can keep running silently and unmuting
 *    is instant and click-free.
 *  - If the browser has no Web Audio support, every method degrades to a
 *    safe no-op instead of throwing.
 *  - This module is browser-side by nature (it references window lazily,
 *    behind a typeof guard) and is NOT covered by logic.js's DOM-free rule.
 */

/**
 * Master output volume (linear gain, 0..1). Held at 0.5 for headroom: the
 * loudest single event (crash thud, body + crumple) peaks at ~1.1 pre-master
 * and worst-case stacking (thud + chime + puff + wind) reaches ~1.9, so 0.5
 * keeps every combination under 1.0 — no clipping when sounds stack.
 */
const MASTER_VOLUME = 0.5;
/** Ambient wind loop volume — deliberately subtle. */
const WIND_VOLUME = 0.06;

/**
 * Create the game's audio engine.
 *
 * @returns {{
 *   unlock: () => boolean,
 *   puff: () => void,
 *   chime: () => void,
 *   thud: () => void,
 *   startWind: () => void,
 *   stopWind: () => void,
 *   setMuted: (next: boolean) => boolean,
 *   toggleMute: () => boolean,
 *   readonly muted: boolean,
 * }} audio engine object
 */
export function createAudio() {
  /** @type {AudioContext|null} created lazily on first gesture/sound */
  let ctx = null;
  /** @type {GainNode|null} master bus; mute attenuates here */
  let master = null;
  /** @type {AudioBuffer|null} shared 2s white-noise buffer */
  let noiseBuf = null;
  /** @type {{src: AudioBufferSourceNode, lfo: OscillatorNode, gain: GainNode}|null} */
  let wind = null;
  let muted = false;

  // -- context bootstrap -----------------------------------------------------

  /**
   * Create (or resume) the AudioContext and master bus. Returns null when
   * Web Audio is unavailable, so callers can no-op gracefully.
   * @returns {AudioContext|null}
   */
  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    const AC =
      typeof window !== 'undefined' &&
      (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null; // unsupported browser -> silent no-ops
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOLUME;
    master.connect(ctx.destination);
    return ctx;
  }

  /**
   * Shared white-noise buffer (2 s), generated once on demand. Used by the
   * puff, the crash crumple, and the looping wind.
   * @returns {AudioBuffer}
   */
  function whiteNoiseBuffer() {
    if (noiseBuf) return noiseBuf;
    const len = Math.floor(ctx.sampleRate * 2);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  // -- one-shot sounds -------------------------------------------------------

  /**
   * Flap puff: a short bandpass-noise whoosh that sweeps downward — the
   * soft slap of paper pushing air. ~0.16 s.
   */
  function puff() {
    const c = ensureCtx();
    if (!c || muted) return;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = whiteNoiseBuffer();
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.14);
    bp.Q.value = 0.8;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(t, Math.random() * 1.5); // random offset into the noise
    src.stop(t + 0.2);
  }

  /**
   * Score chime: a bright two-partial bell (A5 + its fifth E6) with fast
   * attack and ~0.5 s exponential decay.
   */
  function chime() {
    const c = ensureCtx();
    if (!c || muted) return;
    const t = c.currentTime;
    const partials = [
      { freq: 880, peak: 0.26, decay: 0.5 },
      { freq: 1320, peak: 0.09, decay: 0.4 },
    ];
    for (const p of partials) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = p.freq;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(p.peak, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + p.decay);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + p.decay + 0.05);
    }
  }

  /**
   * Crash thud: a low sine dropping 120 -> 38 Hz plus a crumpling noise
   * burst through a closing lowpass — the lantern bursting on impact. ~0.4 s.
   */
  function thud() {
    const c = ensureCtx();
    if (!c || muted) return;
    const t = c.currentTime;

    // Body: low sine pitch-drop.
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.28);
    const og = c.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.7, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(og);
    og.connect(master);
    o.start(t);
    o.stop(t + 0.45);

    // Crumple: noise through a lowpass sweeping shut.
    const src = c.createBufferSource();
    src.buffer = whiteNoiseBuffer();
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + 0.3);
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.4, t + 0.015);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(master);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }

  // -- ambient wind ----------------------------------------------------------

  /**
   * Start the looping ambient wind: white noise through a lowpass whose
   * cutoff wobbles slowly (~9 s period) for a gusting feel. Fades in over
   * 2 s. No-op if Web Audio is unavailable or wind is already playing.
   */
  function startWind() {
    const c = ensureCtx();
    if (!c || wind) return;
    const t = c.currentTime;

    const src = c.createBufferSource();
    src.buffer = whiteNoiseBuffer();
    src.loop = true;

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    lp.Q.value = 0.5;

    // Slow LFO wobbles the cutoff between ~170 and ~470 Hz.
    const lfo = c.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.11;
    const lfoAmt = c.createGain();
    lfoAmt.gain.value = 150;
    lfo.connect(lfoAmt);
    lfoAmt.connect(lp.frequency);

    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(WIND_VOLUME, t + 2);

    src.connect(lp);
    lp.connect(g);
    g.connect(master);
    src.start(t);
    lfo.start(t);
    wind = { src, lfo, gain: g };
  }

  /**
   * Fade the wind out over ~0.8 s and stop its nodes. Safe to call even if
   * wind was never started.
   */
  function stopWind() {
    if (!wind || !ctx) return;
    const t = ctx.currentTime;
    const { src, lfo, gain } = wind;
    wind = null;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
    try {
      src.stop(t + 1);
      lfo.stop(t + 1);
    } catch {
      // already stopped — nothing to do
    }
  }

  // -- mute control ----------------------------------------------------------

  /**
   * Ramp the master bus to 0 (muted) or back to MASTER_VOLUME (audible).
   * Works before the context exists: the flag is applied on creation.
   * @param {boolean} next desired mute state
   * @returns {boolean} the new mute state
   */
  function setMuted(next) {
    muted = !!next;
    if (master && ctx) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(muted ? 0 : MASTER_VOLUME, t + 0.05);
    }
    return muted;
  }

  /** Flip the mute state. @returns {boolean} the new mute state */
  function toggleMute() {
    return setMuted(!muted);
  }

  return {
    unlock: () => !!ensureCtx(),
    puff,
    chime,
    thud,
    startWind,
    stopWind,
    setMuted,
    toggleMute,
    get muted() {
      return muted;
    },
  };
}