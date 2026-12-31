/* Canvas particle layer. It covers the board plus a margin, and only runs
   while something is alive. Positions are board pixels. */
window.HoptureFX = (function () {
  "use strict";
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[(Math.random() * a.length) | 0];
  const TAU = Math.PI * 2;

  let cv, g, board, frame, pad = 0, W = 1, H = 1, dpr = 1;
  let list = [], running = false, lastT = 0, shakeAmt = 0;

  function init(canvas, boardEl, frameEl) {
    cv = canvas; board = boardEl; frame = frameEl; g = cv.getContext('2d');
    new ResizeObserver(size).observe(board);
    size();
  }
  function size() {
    W = board.clientWidth; H = board.clientHeight;
    pad = W / 11 * 1.5;
    dpr = Math.min(2, devicePixelRatio || 1);
    cv.style.cssText = `left:${-pad}px;top:${-pad}px;width:${W + 2 * pad}px;height:${H + 2 * pad}px`;
    cv.width = (W + 2 * pad) * dpr; cv.height = (H + 2 * pad) * dpr;
  }

  function add(p) {
    if (calm && p.kind !== 'text') return;
    list.push(Object.assign({ t: -(p.wait || 0), vx: 0, vy: 0, g: 0, drag: 1, rot: 0, vr: 0, a: 1 }, p));
    if (!running) { running = true; lastT = performance.now(); requestAnimationFrame(tick); }
  }

  function tick(now) {
    const dt = Math.min(34, now - lastT); lastT = now;
    const k = dt / 16.67;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W + 2 * pad, H + 2 * pad);
    g.translate(pad, pad);
    list = list.filter(p => (p.t += dt) < p.life);
    for (const p of list) {
      if (p.t < 0) continue;
      p.vx *= Math.pow(p.drag, k); p.vy = p.vy * Math.pow(p.drag, k) + p.g * k;
      p.x += p.vx * k; p.y += p.vy * k; p.rot += p.vr * k;
      draw(p, p.t / p.life);
    }
    if (shakeAmt > .3 && !calm) {
      frame.style.transform = `translate(${rnd(-1, 1) * shakeAmt}px,${rnd(-1, 1) * shakeAmt}px)`;
      shakeAmt *= Math.pow(.87, k);
    } else if (shakeAmt) { shakeAmt = 0; frame.style.transform = ''; }
    if (list.length || shakeAmt) requestAnimationFrame(tick);
    else { running = false; g.clearRect(-pad, -pad, W + 2 * pad, H + 2 * pad); }
  }

  function draw(p, u) {
    const out = 1 - u;
    g.globalCompositeOperation = p.glow ? 'lighter' : 'source-over';
    g.globalAlpha = p.a * (p.hold ? Math.min(1, out / (1 - p.hold)) : out);
    if (p.kind === 'ring') {
      const e = 1 - out * out * out;
      g.lineWidth = Math.max(.5, p.w * out);
      g.strokeStyle = p.color;
      g.beginPath(); g.arc(p.x, p.y, p.r0 + (p.r - p.r0) * e, 0, TAU); g.stroke();
    } else if (p.kind === 'orb') {
      const r = p.r * (p.grow ? 1 + p.grow * (1 - out * out) : 1);
      const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      gr.addColorStop(0, p.color); gr.addColorStop(1, p.edge || 'transparent');
      g.fillStyle = gr;
      g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.fill();
    } else if (p.kind === 'spark') {
      g.strokeStyle = p.color; g.lineCap = 'round'; g.lineWidth = p.r * out + .4;
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 3.2, p.y - p.vy * 3.2); g.stroke();
    } else if (p.kind === 'shard') {
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot);
      g.fillStyle = p.color;
      g.beginPath(); p.pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill();
      g.restore();
    } else if (p.kind === 'flake') {
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.cos(p.t / 90 + p.r));
      g.fillStyle = p.color; g.fillRect(-p.r / 2, -p.r / 3, p.r, p.r * .66);
      g.restore();
    } else if (p.kind === 'beam') {
      const w = p.r * out, gr = g.createLinearGradient(p.x - w, 0, p.x + w, 0);
      gr.addColorStop(0, 'transparent'); gr.addColorStop(.5, p.color); gr.addColorStop(1, 'transparent');
      g.fillStyle = gr; g.fillRect(p.x - w, p.y - p.h, w * 2, p.h);
    } else if (p.kind === 'swirl') {
      p.ang += p.spin * .1;
      const r = p.r * (p.inward ? out : u), x = p.x + Math.cos(p.ang) * r, y = p.y + Math.sin(p.ang) * r;
      g.fillStyle = p.color; g.beginPath(); g.arc(x, y, p.w, 0, TAU); g.fill();
    } else if (p.kind === 'text') {
      const pop = Math.min(1, u * 7), s = p.r * (pop < 1 ? .5 + pop * .7 : 1.2 - Math.min(.2, (u - .143) * 1.5));
      g.font = `800 ${s}px Montserrat, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = s * .22; g.lineJoin = 'round'; g.strokeStyle = 'rgba(20,19,17,.85)';
      g.strokeText(p.text, p.x, p.y); g.fillStyle = p.color; g.fillText(p.text, p.x, p.y);
    }
    g.globalAlpha = 1;
  }

  const at = (r, c) => [(c + .5) * W / 11, (r + .5) * H / 9];
  const unit = () => W / 11;
  const shake = n => { if (calm) return; shakeAmt = Math.max(shakeAmt, n * unit() / 60); add({ kind: 'orb', x: 0, y: 0, r: 1, color: 'transparent', life: 60 }); };
  const ring = (x, y, r, color, o) => add({ kind: 'ring', x, y, r0: 0, r, w: 5, color, life: 420, ...o });
  const sparks = (x, y, n, color, sp, o) => {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, TAU), v = rnd(.3, 1) * sp * unit() / 60;
      add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: .9, r: rnd(1.5, 3.5), color: Array.isArray(color) ? pick(color) : color, glow: 1, life: rnd(260, 560), ...o });
    }
  };
  const smoke = (x, y, n, tone, o) => {
    for (let i = 0; i < n; i++) add({
      kind: 'orb', x: x + rnd(-.3, .3) * unit(), y: y + rnd(-.3, .3) * unit(), vx: rnd(-.6, .6), vy: rnd(-1.2, -.2),
      r: rnd(.2, .42) * unit(), grow: 1.1, drag: .97, color: tone, a: .6, life: rnd(500, 1100), ...o });
  };

  return {
    init, at, unit, shake,
    dust(x, y, dx, dy) {
      const u = unit();
      for (let i = 0; i < 7; i++) add({ kind: 'orb', x: x + rnd(-.2, .2) * u, y: y + rnd(0, .3) * u,
        vx: dx * rnd(.4, 1.6) + rnd(-.4, .4), vy: dy * rnd(.4, 1.6) + rnd(-.4, .1), drag: .93,
        r: rnd(.1, .2) * u, grow: 1, color: 'rgba(226,220,196,.75)', edge: 'rgba(226,220,196,0)', a: .8, life: rnd(260, 480) });
    },
    trail(x, y, color) {
      add({ kind: 'orb', x, y, r: unit() * .3, color, a: .35, life: 240 });
    },
    land(x, y) { ring(x, y, unit() * .62, 'rgba(255,255,255,.8)', { r0: unit() * .3, w: 3, life: 300 }); },
    shatter(x, y, tones, dx, dy) {
      const u = unit();
      for (let i = 0; i < 15; i++) {
        const a = rnd(0, TAU), v = rnd(1.5, 6) * u / 60, s = rnd(.07, .17) * u;
        const pts = Array.from({ length: 3 + (i % 3) }, (_, k, n = 3 + (i % 3)) =>
          [Math.cos(k / n * TAU) * s * rnd(.6, 1.2), Math.sin(k / n * TAU) * s * rnd(.6, 1.2)]);
        add({ kind: 'shard', pts, x: x + Math.cos(a) * u * .2, y: y + Math.sin(a) * u * .2,
          vx: Math.cos(a) * v + dx * 2.6 * u / 60, vy: Math.sin(a) * v + dy * 2.6 * u / 60 - 1.5, g: .22 * u / 60, drag: .965,
          vr: rnd(-.3, .3), color: pick(tones), hold: .55, life: rnd(480, 860) });
      }
      add({ kind: 'orb', x, y, r: u * .75, color: 'rgba(255,255,255,.95)', glow: 1, life: 170 });
      ring(x, y, u * 1.05, '#fff', { w: 7 });
      sparks(x, y, 10, ['#fff', '#ffe9a3'], 7);
    },
    muzzle(x, y, dir) {
      const u = unit();
      add({ kind: 'orb', x: x + dir * u * .45, y, r: u * .7, color: '#fff3c4', edge: 'rgba(255,150,40,0)', glow: 1, life: 170 });
      for (let i = 0; i < 12; i++) add({ kind: 'spark', x: x + dir * u * .4, y, vx: dir * rnd(3, 11) * u / 60, vy: rnd(-2, 2) * u / 60, drag: .88, r: 3, color: pick(['#ffd76a', '#ff9d3c', '#fff']), glow: 1, life: rnd(180, 380) });
      smoke(x + dir * u * .5, y, 5, 'rgba(190,186,178,.6)', { vx: dir * 1.2 });
    },
    ball(x1, y1, x2, y2, ms) {
      const n = Math.max(4, Math.round(ms / 9)), u = unit();
      for (let i = 0; i <= n; i++) {
        const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n;
        add({ kind: 'orb', x, y, r: u * .2, color: '#ffce6b', edge: 'rgba(255,120,30,0)', glow: 1, a: .8, wait: ms * i / n, life: 210 });
        add({ kind: 'orb', x, y, r: u * .13, color: '#23211e', edge: '#23211e', wait: ms * i / n, life: 24, hold: .9 });
      }
    },
    boom(x, y, size) {
      const u = unit() * size;
      add({ kind: 'orb', x, y, r: u * 1.5, color: '#fffbe8', edge: 'rgba(255,140,40,0)', glow: 1, life: 210 });
      for (let i = 0; i < 11; i++) { const a = rnd(0, TAU), v = rnd(.5, 2.4) * u / 60;
        add({ kind: 'orb', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: .93, r: u * rnd(.25, .5), color: pick(['#ffdf7e', '#ff9d3c', '#f2622c']), edge: 'rgba(240,80,30,0)', glow: 1, life: rnd(240, 480) }); }
      ring(x, y, u * 1.7, '#ffe6b0', { w: 9 * size, life: 480 });
      ring(x, y, u * 1.2, '#fff', { w: 4, life: 330 });
      sparks(x, y, 22, ['#fff', '#ffd76a', '#ff9d3c'], 13 * size);
      smoke(x, y, 9, 'rgba(70,66,60,.75)', { wait: 90 });
      shake(8 * size);
    },
    clang(x, y) {
      ring(x, y, unit() * .8, '#cfe6f5', { w: 5 });
      sparks(x, y, 16, ['#fff', '#bfe3ff'], 9);
      shake(2);
    },
    swirl(x, y, color, inward) {
      for (let i = 0; i < 26; i++) add({ kind: 'swirl', x, y, ang: rnd(0, TAU), spin: rnd(1.2, 2.4), r: unit() * rnd(.5, 1), w: rnd(1.5, 3.5), color, inward, glow: 1, life: rnd(260, 520) });
    },
    beam(x, y, color) {
      add({ kind: 'beam', x, y: y + unit() * .4, r: unit() * .5, h: unit() * 4, color, glow: 1, life: 620 });
      ring(x, y, unit() * .9, color, { life: 560 });
      for (let i = 0; i < 14; i++) add({ kind: 'spark', x: x + rnd(-.4, .4) * unit(), y: y + rnd(-.2, .4) * unit(), vy: -rnd(1, 4) * unit() / 60, r: 2.5, drag: .98, color, glow: 1, life: rnd(400, 800) });
    },
    rubble(x, y, color) {
      for (let i = 0; i < 9; i++) { const s = rnd(.06, .14) * unit();
        add({ kind: 'shard', pts: [[-s, -s], [s, -s * .7], [s * .8, s], [-s * .6, s * .8]], x: x + rnd(-.4, .4) * unit(), y: y + rnd(-.4, .4) * unit(), vx: rnd(-1, 1), vy: rnd(-1.5, 0), g: .28, vr: rnd(-.2, .2), color, hold: .4, wait: rnd(0, 160), life: rnd(500, 900) }); }
      smoke(x, y, 3, 'rgba(120,114,100,.5)');
    },
    say(x, y, text, color) {
      add({ kind: 'text', x, y: y - unit() * .55, vy: -.5, drag: .97, text, color, r: unit() * .42, hold: .7, life: 1000 });
    },
    confetti() {
      const cols = ['#81b64c', '#a3d160', '#f7c631', '#fff', '#5bc0eb', '#e8875b'];
      for (let i = 0; i < 130; i++) { const left = i % 2;
        add({ kind: 'flake', x: left ? 0 : W, y: H * .75, vx: (left ? 1 : -1) * rnd(2, 13) * W / 700, vy: -rnd(6, 17) * H / 570, g: .3, drag: .975, vr: rnd(-.2, .2), r: rnd(7, 13), color: pick(cols), hold: .75, wait: rnd(0, 260), life: rnd(1500, 2700) }); }
    }
  };
})();
