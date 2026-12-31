/* =========================================================================
   Hopture Sound — all effects are derived from the single provided MP3
   (chess.com piece move sound) using Web Audio playback-rate variations.
   The cannon shot uses its own synthesized boom (assets/sounds/shot.mp3).
   Falls back to HTMLAudio elements when Web Audio is unavailable.
   ========================================================================= */
window.HoptureSound = (function () {
  "use strict";

  const SRC = 'assets/sounds/move.mp3';
  const SHOT_SRC = 'assets/sounds/shot.mp3';

  let enabled = true;
  let ctx = null;
  let buffer = null;      // move.mp3
  let boomBuffer = null;  // shot.mp3 (optional)
  let webaudio = false;
  let loadStarted = false;

  // Master loudness: the user asked for roughly 2x the old volume.
  const MASTER = 2.0;

  // Each preset is a list of clips: r = playbackRate, v = volume,
  // d = delay (s), src = 'shot' to use the boom sample.
  const PRESETS = {
    select:  [{ r: 1.75, v: 0.30 }],
    move:    [{ r: 1.00, v: 0.90 }],
    hop:     [{ r: 1.22, v: 0.90 }],
    capture: [{ r: 0.70, v: 1.00 }, { r: 1.05, v: 0.45, d: 0.07 }],
    bonus:   [{ r: 1.30, v: 0.85 }, { r: 1.55, v: 0.60, d: 0.10 }],
    start:   [{ r: 1.20, v: 0.55 }],
    win:     [{ r: 1.00, v: 1.00 }, { r: 1.25, v: 1.00, d: 0.16 }, { r: 1.50, v: 1.00, d: 0.32 }],
    lose:    [{ r: 0.85, v: 1.00 }, { r: 0.70, v: 1.00, d: 0.18 }, { r: 0.55, v: 0.90, d: 0.36 }],
    draw:    [{ r: 1.00, v: 0.75 }, { r: 0.90, v: 0.60, d: 0.22 }],
    // cannon broadside: deep boom + a short echoing second thump
    shot:    [{ src: 'shot', v: 1.0 }, { src: 'shot', r: 0.55, v: 0.65, d: 0.09 }],
    boom:    [{ src: 'shot', r: 0.8, v: 0.9 }],
    clang:   [{ r: 1.9, v: 0.8 }, { r: 2.4, v: 0.5, d: 0.05 }],
    portal:  [{ r: 1.6, v: 0.5 }, { r: 0.8, v: 0.7, d: 0.19 }],
    crown:   [{ r: 1.25, v: 0.7 }, { r: 1.6, v: 0.7, d: 0.1 }, { r: 2.0, v: 0.7, d: 0.2 }],
    // wooden shove: low slow knock
    push:    [{ r: 0.52, v: 0.95 }, { r: 0.42, v: 0.55, d: 0.08 }]
  };

  function fetchBuffer(url, ac) {
    return fetch(url)
      .then(r => { if (!r.ok) throw new Error('http ' + r.status); return r.arrayBuffer(); })
      .then(ab => ac.decodeAudioData(ab));
  }

  function load() {
    if (loadStarted) return;
    loadStarted = true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || typeof fetch !== 'function') return;
    const ac = ctx || new AC();
    ctx = ac;
    fetchBuffer(SRC, ac)
      .then(b => { buffer = b; webaudio = true; })
      .catch(() => { webaudio = false; });
    fetchBuffer(SHOT_SRC, ac)
      .then(b => { boomBuffer = b; })
      .catch(() => { boomBuffer = null; });
  }

  function ensureCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!ctx && AC) ctx = new AC();
    if (ctx && ctx.state === 'suspended') ctx.resume();
  }

  function playClip(clip) {
    const t = ctx.currentTime + (clip.d || 0);
    const src = ctx.createBufferSource();
    src.buffer = (clip.src === 'shot' && boomBuffer) ? boomBuffer : buffer;
    if (!src.buffer) return;
    src.playbackRate.value = clip.r || 1;
    const g = ctx.createGain();
    g.gain.value = clip.v * MASTER;   // 2x loudness (Web Audio allows gain > 1)
    src.connect(g);
    g.connect(ctx.destination);
    src.start(t);
  }

  function playFallback(clip) {
    const url = (clip.src === 'shot') ? SHOT_SRC : SRC;
    const a = new Audio(url);
    a.volume = Math.max(0, Math.min(1, clip.v * MASTER));
    a.playbackRate = clip.r || 1;
    if (clip.d) setTimeout(() => a.play().catch(() => {}), clip.d * 1000);
    else a.play().catch(() => {});
  }

  function sfx(name) {
    if (!enabled) return;
    load();
    const preset = PRESETS[name];
    if (!preset) return;
    if (webaudio && buffer) {
      try { ensureCtx(); preset.forEach(playClip); return; } catch (e) { webaudio = false; }
    }
    preset.forEach(playFallback);
  }

  function toggle() { enabled = !enabled; return enabled; }
  function setEnabled(v) { enabled = !!v; }
  function isEnabled() { return enabled; }

  return { sfx, toggle, setEnabled, isEnabled, load };
})();
