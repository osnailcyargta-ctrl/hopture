/* Rendering and animation. Piece elements are kept between renders and only
   moved, so nothing is rebuilt mid-animation. The engine reports what a move
   set off in state.fx; play() puts those events on one timeline. */
window.HoptureUI = (function () {
  "use strict";
  const E = window.HoptureEngine, FX = window.HoptureFX, Art = window.HoptureArt, Sfx = window.HoptureSound;
  const { ROWS, COLS, PLAY, RULES, same, tkey } = E;

  const BOOK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>';
  const SYM = {
    '!!':   { cls: 'brill',   text: '!!',     name: 'Brilliant' },
    '!':    { cls: 'great',   text: '!',      name: 'Great' },
    'book': { cls: 'book',    text: BOOK_SVG, name: 'Book' },
    '?!':   { cls: 'inacc',   text: '?!',     name: 'Inaccuracy' },
    '?':    { cls: 'mistake', text: '?',      name: 'Mistake' },
    '??':   { cls: 'blunder', text: '??',     name: 'Blunder' }
  };
  const SYM_ORDER = ['!!', '!', 'book', '?!', '?', '??'];
  const badgeHTML = sym => (SYM[sym] ? `<span class="pill tiny ${SYM[sym].cls}">${SYM[sym].text}</span>` : '');
  const TONES = { w: ['#ffffff', '#f3f1ec', '#cfcbc1', '#a9a59b'], b: ['#6a6661', '#54504b', '#35322f', '#201e1c'] };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = id => document.getElementById(id);

  let els = null, flip = false;
  const cells = [];            // tile key -> cell
  const pel = new Map();       // tile key -> piece element
  let timers = [], ghosts = [], busyTo = 0;

  /* ---------------- geometry ---------------- */

  const view = (r, c) => (flip ? [ROWS - 1 - r, COLS - 1 - c] : [r, c]);
  const px = ([r, c]) => FX.at(...view(r, c));
  const spot = ([r, c]) => { const [y, x] = view(r, c); return `translate(${x * 100}%, ${y * 100}%)`; };
  const setPos = (el, r, c) => { el.style.transform = spot([r, c]); };

  function tileFromPoint(x, y) {
    const b = els.board.getBoundingClientRect();
    const c = Math.floor((x - b.left) / b.width * COLS), r = Math.floor((y - b.top) / b.height * ROWS);
    return r < 0 || r >= ROWS || c < 0 || c >= COLS ? null : view(r, c);
  }

  function init(refs) {
    els = refs;
    FX.init($('fx'), els.board, els.frame);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const d = document.createElement('div');
      d.dataset.r = r; d.dataset.c = c;
      d.className = 'cell';
      if (PLAY[r][c]) {
        d.className += ' play ' + ((r + c) % 2 ? 'light' : 'dark');
        d.setAttribute('aria-label', E.tileCode(r, c));
        d.innerHTML = '<b></b><i class="rank"></i><i class="file"></i>';
        if (E.specialOwner(r, c)) d.classList.add('special');
      }
      cells.push(d);
      els.cells.appendChild(d);
    }
    layCells();
  }

  function layCells() {
    const edge = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const [y, x] = view(r, c), d = cells[r * COLS + c];
      d.style.gridArea = `${y + 1}/${x + 1}`;
      if (PLAY[r][c]) edge.push({ d, r, c, x, y });
    }
    for (const t of edge) {
      t.d.children[1].textContent = edge.some(o => o.y === t.y && o.x < t.x) ? '' : t.r + 1;
      t.d.children[2].textContent = edge.some(o => o.x === t.x && o.y > t.y) ? '' : String.fromCharCode(97 + t.c);
      // round only the outer corners of the silhouette
      const has = (dx, dy) => edge.some(o => o.x === t.x + dx && o.y === t.y + dy);
      t.d.style.borderRadius = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
        .map(([dx, dy]) => (!has(dx, 0) && !has(0, dy) ? 'var(--round)' : '0')).join(' ');
    }
  }

  function setFlip(f) {
    if (f === flip) return;
    flip = f;
    stop();
    layCells();
    els.board.classList.toggle('flipped', flip);
    for (const [k, el] of pel) setPos(el, Math.floor(k / COLS), k % COLS);
    clearArrows();
  }

  /* ---------------- board ---------------- */

  function renderBoard(state, ctx) {
    const sel = state.pending || ctx.selected;
    const targets = sel ? ctx.legal.filter(m => same(m.from, sel)) : [];
    const movable = new Set(ctx.legal.map(m => tkey(m.from)));
    const cracks = new Set(E.nextFall(state).map(tkey));
    els.board.classList.toggle('locked', !ctx.canAct);

    cells.forEach((d, k) => {
      if (!d.classList.contains('play')) return;
      const at = [Math.floor(k / COLS), k % COLS];
      const is = (cls, on) => d.classList.toggle(cls, !!on);
      is('last', state.last && (same(state.last.from, at) || same(state.last.to, at)));
      is('sel', sel && same(sel, at));
      is('hole', state.holes.includes(k));
      is('crack', cracks.has(k));
      is('mine', state.mines.includes(k));
      is('portal', state.mods.portal && E.PORTALS.some(p => same(p, at)));
      is('goal', state.mods.hill && same(E.HILL, at));
      is('grab', ctx.canAct && movable.has(k));
      if (state.mods.hill && same(E.HILL, at)) {
        const h = state.hill;
        d.firstChild.innerHTML = [0, 1, 2].map(i => `<u class="${h && i < h.n ? h.col : ''}"></u>`).join('');
      } else d.firstChild.textContent = '';
    });

    els.hints.innerHTML = '';
    const mark = (at, cls) => {
      const d = document.createElement('div');
      d.className = 'hint ' + cls;
      setPos(d, at[0], at[1]);
      els.hints.appendChild(d);
      return d;
    };
    const done = new Set();
    for (const m of targets) {
      const once = (at, cls) => { const k = tkey(at) + cls; if (!done.has(k)) { done.add(k); mark(at, cls); } };
      if (m.type === 'shot') { for (const at of m.caps || [m.cap]) once(at, 'aim'); continue; }
      if (m.type === 'push') {
        const [y1, x1] = view(...m.cannon.from), [y2, x2] = view(...m.cannon.to);
        const d = mark(m.cannon.to, 'push');
        d.innerHTML = `<svg viewBox="0 0 24 24" style="transform:rotate(${Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI}deg)"><path d="M3 9h9V4l9 8-9 8v-5H3z"/></svg>`;
        continue;
      }
      if (m.type === 'skill') {
        const at = m.spawn || m.cap || m.to;
        once(at, m.cap || same(at, m.from) ? 'ring skill' : 'dot skill');
        continue;
      }
      const tone = m.type === 'pull' ? ' pull' : m.type === 'bonus' || m.type === 'cbonus' ? ' bonus' : '';
      for (const at of m.caps || (m.cap ? [m.cap] : [])) once(at, 'ring');
      if (!m.cap || (!same(m.to, m.from) && !same(m.to, m.cap))) once(m.to, 'dot' + tone);
    }
  }

  /* ---------------- pieces ---------------- */

  function look(el, state, v) {
    const cn = E.isCannon(v), cu = E.isCustom(v), col = E.pieceCol(v);
    const left = cn ? (state.mods.salvo ? 3 : 1) - v.shot : 0;
    const sig = cn ? `c${col}${left}` : cu ? `u${col}${v.def}${E.isShielded(v) ? 's' : ''}${v.cd > 0 ? 'z' : ''}`
      : `p${col}${v.armor || 0}${v.bomb || 0}${v.king || 0}${v.turned || 0}`;
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    el.className = `piece ${col}${cn ? ' cannon' : cu ? ' custom' : ''}${cn && left < 1 ? ' spent' : ''}` +
      (cu && E.isShielded(v) ? ' shielded' : '') + (cu && v.cd > 0 ? ' cooling' : '');
    const body = el.querySelector('.body');
    if (cn) body.innerHTML = Art.cannon(left);
    else if (cu) {
      const reg = window.HoptureCustom, def = reg.get(v.def);
      body.innerHTML = Art.crew(col) + `<div class="cu-icon">${def ? reg.iconSVG(def.icon) : ''}</div>`;
    } else body.innerHTML = Art.crew(v);
  }

  function make(state, v, r, c) {
    const el = document.createElement('div');
    el.innerHTML = '<div class="shade"></div><div class="lift"><div class="body"></div></div>';
    look(el, state, v);
    setPos(el, r, c);
    els.pieces.appendChild(el);
    return el;
  }

  const later = (ms, fn) => { if (ms <= 0) fn(); else timers.push(setTimeout(fn, ms)); };

  // Cut every running animation: the next render lands on the true position.
  function stop() {
    timers.forEach(clearTimeout); timers = [];
    ghosts.forEach(g => g.remove()); ghosts = [];
    els.pieces.getAnimations({ subtree: true }).forEach(a => { if (!(a instanceof CSSAnimation)) a.cancel(); });
    els.cells.querySelectorAll('.falling').forEach(d => d.classList.remove('falling'));
    busyTo = 0;
  }

  function renderPieces(state, ctx) {
    const wait = new Map();            // element -> ms before its new look shows
    if (ctx.anim) { stop(); play(state, ctx.anim, wait); }
    else if (ctx.jump) stop();

    for (const [k, el] of [...pel]) {
      if (!state.board[Math.floor(k / COLS)][k % COLS]) { el.remove(); pel.delete(k); }
    }
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const v = state.board[r][c], k = r * COLS + c;
      if (!v) continue;
      let el = pel.get(k);
      if (!el) { el = make(state, v, r, c); pel.set(k, el); }
      if (wait.has(el)) later(wait.get(el), () => look(el, state, v));
      else look(el, state, v);
      el.dataset.k = k;
      if (!el.classList.contains('dragging')) setPos(el, r, c);
    }

    const old = els.pieces.querySelector('.badge');
    if (old) old.remove();
    if (ctx.badge && SYM[ctx.badge.symbol]) {
      const b = document.createElement('div');
      b.className = 'badge';
      setPos(b, ...ctx.badge.tile);
      b.innerHTML = `<span class="pill ${SYM[ctx.badge.symbol].cls}">${SYM[ctx.badge.symbol].text}</span>`;
      els.pieces.appendChild(b);
    }
  }

  /* ---------------- the move timeline ---------------- */

  const anim = (el, frames, ms, o = {}) => el.animate(frames, { duration: calm ? 1 : ms, fill: 'backwards', ...o });
  const EASE = 'cubic-bezier(.33,0,.2,1)';

  function slide(el, from, to, ms, arc) {
    el.classList.add('moving');
    later(ms + 30, () => el.classList.remove('moving'));
    anim(el, [{ transform: spot(from) }, { transform: spot(to) }], ms, { easing: arc ? 'cubic-bezier(.4,.1,.5,.95)' : EASE });
    if (!arc) return;
    const h = 1 + .16 + arc * .07;
    anim(el.querySelector('.lift'), [
      { transform: 'translateY(0) scale(1)', easing: 'cubic-bezier(.2,.6,.4,1)' },
      { transform: `translateY(${-14 - arc * 7}%) scale(${h})`, offset: .5, easing: 'cubic-bezier(.6,0,.8,.4)' },
      { transform: 'translateY(0) scale(1.1,.86)', offset: .92 },
      { transform: 'translateY(0) scale(1)' }], ms * 1.09);
    anim(el.querySelector('.shade'), [{ transform: 'none', opacity: .5 },
      { transform: 'translate(8%,26%) scale(.86)', opacity: .22, offset: .5 }, { transform: 'none', opacity: .5 }], ms);
  }

  function play(state, a, wait) {
    const m = a.move, fx = state.fx, prev = a.prev;
    const dist = Math.max(Math.abs(m.to[0] - m.from[0]), Math.abs(m.to[1] - m.from[1]));
    const [fx0, fy0] = px(m.from), [tx, ty] = px(m.to);
    const hop = m.type === 'hop' || m.type === 'hop2' || m.type === 'jump' || (m.type === 'capture' && !same(m.to, m.cap));
    const shot = m.type === 'shot' || m.type === 'strike';
    const shove = m.type === 'ringout';
    const col = E.pieceCol(prev.board[m.from[0]][m.from[1]]);
    const caps = m.caps || (m.cap ? [m.cap] : []);
    const len = Math.hypot(tx - fx0, ty - fy0) || 1;
    const dir = shot ? [Math.sign(px(m.cap)[0] - fx0), Math.sign(px(m.cap)[1] - fy0)] : [(tx - fx0) / len, (ty - fy0) / len];
    const D = shot || same(m.from, m.to) ? 0 : a.dropped ? 0 : hop ? 250 + dist * 45 : shove ? 170 : 150 + dist * 25;

    const mover = pel.get(tkey(m.from)), gun = m.cannon && pel.get(tkey(m.cannon.from));
    pel.delete(tkey(m.from));
    if (gun) pel.delete(tkey(m.cannon.from));

    const pan = at => Math.hypot(px(at)[0] - fx0, px(at)[1] - fy0);
    const hitAt = at => shot ? 90 + pan(at) / FX.unit() * 26 : D * Math.min(.9, .12 + .76 * pan(at) / len);

    const kill = (e, ms) => {
      const el = pel.get(tkey(e.at));
      pel.delete(tkey(e.at));
      if (!el) return;
      ghosts.push(el);
      el.classList.add('dying');
      const [x, y] = px(e.at), tones = TONES[E.pieceCol(e.v)];
      later(ms, () => {
        if (e.how === 'edge') {
          anim(el, [{ transform: spot(e.at) }, { transform: `${spot(e.at)} translate(${dir[0] * 190}%,${dir[1] * 190 + 40}%) rotate(${dir[0] * 300 + 60}deg) scale(.25)`, opacity: 0 }], 620, { easing: 'cubic-bezier(.2,.5,.6,1)', fill: 'forwards' });
          FX.land(x, y); FX.dust(x, y, dir[0] * 3, dir[1] * 3); FX.shake(3);
          later(620, () => el.remove());
        } else if (e.how === 'void') {
          anim(el, [{ transform: spot(e.at) }, { transform: spot(e.at) + ' rotate(80deg) scale(.1)', opacity: 0 }], 600, { easing: 'cubic-bezier(.5,0,.9,.5)', fill: 'forwards' });
          later(600, () => el.remove());
        } else {
          el.remove();
          FX.shatter(x, y, tones, e.how === 'hop' ? dir[0] : 0, e.how === 'hop' ? dir[1] : 0);
          FX.shake(e.how === 'hop' ? 4 : 2);
        }
      });
    };

    // 1. what happens on the way
    const direct = m.type === 'skill' ? 0 : caps.length;
    fx.slice(0, direct).forEach(e => {
      const ms = hitAt(e.at);
      if (e.t === 'die') kill(e, ms);
      else {
        const el = pel.get(tkey(e.at));
        if (el) wait.set(el, ms);
        const [x, y] = px(e.at);
        later(ms, () => {
          if (e.t === 'armor') FX.clang(x, y);
          else { FX.swirl(x, y, col === 'w' ? '#fff' : '#b48ef5'); if (el) anim(el.querySelector('.lift'), [{ transform: 'rotateY(0) scale(1)' }, { transform: 'rotateY(180deg) scale(1.3)' }, { transform: 'rotateY(360deg) scale(1)' }], 460, { easing: EASE }); }
        });
      }
      if (shot) later(ms, () => FX.boom(...px(e.at), 1));
      later(ms, () => Sfx.sfx(shot ? 'boom' : e.t === 'armor' ? 'clang' : 'capture'));
    });
    if (shot) {
      const last = px(caps[caps.length - 1]);
      if (m.type === 'shot') {
        FX.muzzle(fx0, fy0, dir[0] || 1);
        Sfx.sfx('shot');
        if (mover) anim(mover.querySelector('.lift'), [{ transform: 'none' }, { transform: `translateX(${-dir[0] * 26}%) scale(.94)`, offset: .16 }, { transform: 'none' }], 460, { easing: 'ease-out' });
      }
      FX.ball(fx0, fy0, last[0], last[1], hitAt(caps[caps.length - 1]));
    }

    // 2. the bodies
    if (mover) {
      pel.set(tkey(m.to), mover);
      if (D) slide(mover, m.from, m.to, D, hop ? dist : 0);
      else if (a.dropped) anim(mover.querySelector('.lift'), [{ transform: 'scale(1.14)' }, { transform: 'scale(1)' }], 140, { easing: 'ease-out' });
    }
    if (gun) {
      pel.set(tkey(m.cannon.to), gun);
      slide(gun, m.cannon.from, m.cannon.to, 210, 0);
      const [x, y] = px(m.cannon.from), [x2, y2] = px(m.cannon.to);
      FX.dust(x, y, (x - x2) / FX.unit(), (y - y2) / FX.unit());
    }
    if (hop && D) {
      for (let i = 1; i < 8; i++) later(D * i / 8, () => FX.trail(fx0 + (tx - fx0) * i / 8, fy0 + (ty - fy0) * i / 8, col === 'w' ? 'rgba(255,255,255,.9)' : 'rgba(40,36,32,.9)'));
      later(D * .92, () => { FX.land(tx, ty); FX.dust(tx, ty, 0, 0); });
    }
    if (!direct) later(D * .85, () => Sfx.sfx(gun ? 'push' : m.type === 'skill' ? 'bonus' : hop ? 'hop' : m.type === 'bonus' || m.type === 'cbonus' ? 'bonus' : 'move'));
    if (m.type === 'skill') skillFx(prev, state, m);

    // 3. what the move set off
    let T = Math.max(D, direct ? hitAt(caps[caps.length - 1]) : 0);
    const blastAt = direct && !shot ? hitAt(caps[0]) + 40 : T;
    let shown = 0;
    for (const e of fx.slice(direct)) {
      const at = e.at || e.from, [x, y] = px(at);
      if (e.t === 'blast') {
        const near = caps.some(c => same(c, e.at));
        shown = near ? blastAt : T;
        later(shown, () => { FX.boom(x, y, 1.5); Sfx.sfx('boom'); });
        T = Math.max(T, shown + 60);
      } else if (e.t === 'die') kill(e, e.how === 'void' ? shown + 120 : (shown || T) + 40);
      else if (e.t === 'armor') { const el = pel.get(tkey(e.at)); if (el) wait.set(el, (shown || T) + 40); later((shown || T) + 40, () => FX.clang(x, y)); }
      else if (e.t === 'portal') {
        const el = pel.get(tkey(e.from)), t0 = T, [x2, y2] = px(e.to);
        pel.delete(tkey(e.from));
        if (el) {
          pel.set(tkey(e.to), el);
          el.getAnimations().forEach(an => an.cancel());
          const total = t0 + 400, f = t => Math.min(1, t / total);
          anim(el, [{ transform: spot(a.dropped ? e.from : same(e.from, m.to) ? m.from : e.from), easing: EASE },
            { transform: spot(e.from), offset: f(t0 || 1) }, { transform: spot(e.from) + ' rotate(200deg) scale(.05)', offset: f(t0 + 190) },
            { transform: spot(e.to) + ' rotate(200deg) scale(.05)', offset: f(t0 + 191) }, { transform: spot(e.to) + ' rotate(360deg) scale(1)' }], total);
        }
        later(t0, () => { FX.swirl(x, y, '#5bb5e8', true); Sfx.sfx('portal'); });
        later(t0 + 190, () => { FX.swirl(x2, y2, '#8fd2f5'); FX.land(x2, y2); });
        T += 400;
      } else if (e.t === 'crown') {
        const el = pel.get(tkey(e.at));
        if (el) wait.set(el, T + 60);
        later(T + 60, () => { FX.beam(x, y, '#ffd34d'); Sfx.sfx('crown'); if (el) anim(el.querySelector('.lift'), [{ transform: 'scale(1)' }, { transform: 'scale(1.35)', offset: .35 }, { transform: 'scale(1)' }], 480, { easing: 'ease-out' }); });
        T += 200;
      } else if (e.t === 'reload') {
        const el = pel.get(tkey(e.at));
        if (el) { wait.set(el, T + 120); }
        later(T + 120, () => { FX.swirl(x, y, '#f7c631', true); Sfx.sfx('select'); });
      } else if (e.t === 'revive') {
        const el = make(state, state.board[e.at[0]][e.at[1]] || col, ...e.at);
        pel.set(tkey(e.at), el);
        anim(el, [{ transform: spot(e.at) + ' translateY(-70%) scale(1.3)', opacity: 0 }, { transform: spot(e.at), opacity: 1 }], 420, { delay: T + 100, easing: 'cubic-bezier(.3,0,.3,1.4)' });
        later(T + 160, () => { FX.beam(x, y, '#a3d160'); Sfx.sfx('bonus'); });
      } else if (e.t === 'fall') {
        if (!shown || shown < T + 90) shown = T + 90;
        const d = cells[tkey(e.at)];
        d.classList.add('falling');
        d.style.animationDelay = shown + 'ms';
        later(shown + 60, () => { FX.rubble(x, y, (e.at[0] + e.at[1]) % 2 ? '#d9dbb8' : '#5f8142'); Sfx.sfx('push'); });
        later(shown + 720, () => { d.classList.remove('falling'); d.style.animationDelay = ''; });
        later(shown, () => FX.shake(3));
      }
    }
    if (shown) T = Math.max(T, shown + 200);
    if (a.combo > 1) later(T * .8, () => FX.say(...px(state.at || m.to), '×' + a.combo, '#ffd34d'));
    if (state.pending) later(T, () => FX.say(...px(state.pending), 'Bonus step', '#a3d160'));
    busyTo = performance.now() + (calm ? 0 : T);
  }

  /* the 8 skill animations of the piece maker */
  function skillFx(prev, state, m) {
    const tile = state.last ? state.last.to : m.to, [x, y] = px(tile);
    const def = window.HoptureCustom.get((prev.board[m.from[0]][m.from[1]] || {}).def);
    const sk = def && def.skills[m.skill];
    const el = pel.get(tkey(m.to));
    const lift = el && el.querySelector('.lift');
    const how = (sk && sk.anim) || (def && def.anim) || 'glow';
    if (m.cap && m.kind !== 'swap') { FX.shatter(...px(m.cap), TONES[E.pieceCol(prev.board[m.cap[0]][m.cap[1]])], 0, 0); Sfx.sfx('capture'); }
    if (how === 'burst') FX.boom(x, y, .7);
    else if (how === 'sparkle') FX.beam(x, y, '#ffd34d');
    else if (how === 'shake') FX.shake(8);
    else if (how === 'flash') FX.clang(x, y);
    else if (how === 'bounce' && lift) anim(lift, [{ transform: 'none' }, { transform: 'translateY(-30%)' }, { transform: 'none' }, { transform: 'translateY(-12%)' }, { transform: 'none' }], 620);
    else if (how === 'spin' && lift) { anim(lift, [{ transform: 'none' }, { transform: 'rotate(360deg)' }], 520, { easing: EASE }); FX.swirl(x, y, '#a888f0'); }
    else if (how === 'pulse' && lift) { anim(lift, [{ transform: 'none' }, { transform: 'scale(1.3)' }, { transform: 'none' }], 420); FX.land(x, y); }
    else FX.swirl(x, y, '#a888f0');
  }

  /* ---------------- side panel ---------------- */

  function renderPlayer(box, state, ctx, side, p) {
    const kills = state.kills[side], diff = kills.length - state.kills[E.opp(side)].length;
    const sig = JSON.stringify([side, p, kills, diff, state.left, state.turn, ctx.mode]);
    if (box.dataset.sig !== sig) {
      box.dataset.sig = sig;
      const count = c => kills.filter(v => v === c).length;
      box.innerHTML = `<div class="avatar">${p.avatar}</div><div class="who"><div><b>${p.name}</b>${p.elo ? `<span>(${p.elo})</span>` : ''}</div>` +
        `<div class="taken">${['w', 'b'].map(c => `<i class="disc ${c}"></i>`.repeat(count(c))).join('')}${diff > 0 ? `<em>+${diff}</em>` : ''}</div></div>` +
        `<i class="grow"></i><div class="dots"><i></i><i></i><i></i></div>` +
        ((state.mods.double || state.left > 0) && state.turn === side && !state.winner ? `<div class="left">${state.left + 1}×</div>` : '');
    }
    box.classList.toggle('turn', state.turn === side && !state.winner);
    box.classList.toggle('thinking', ctx.aiThinking && state.turn === side);
  }

  function renderSide(state, ctx) {
    const score = state.winner ? (state.winner === 'w' ? 5000 : state.winner === 'b' ? -5000 : 0) : window.HoptureAI.evaluate(state, 'w');
    const pct = 100 / (1 + Math.exp(-score / 250));
    els.evalFill.style.transform = `scaleY(${pct / 100})`;
    els.evalFill.parentNode.classList.toggle('flipped', !flip);
    els.evalText.textContent = state.winner ? (state.winner === 'draw' ? '½' : state.winner === 'w' ? '1-0' : '0-1') : Math.abs(score / 100).toFixed(1);
    els.evalText.className = (score >= 0) === flip ? 'low' : 'high';
    els.evalText.style.color = score >= 0 ? '#403d39' : '#fff';

    const bottom = flip ? 'w' : 'b';   // the unflipped board has Black's camp at the bottom
    renderPlayer(els.cardBottom, state, ctx, bottom, ctx.players[bottom]);
    renderPlayer(els.cardTop, state, ctx, E.opp(bottom), ctx.players[E.opp(bottom)]);

    els.coachText.parentNode.hidden = !ctx.coachMsg;
    if (els.coachText.textContent !== ctx.coachMsg) {
      els.coachText.textContent = ctx.coachMsg;
      els.coachText.classList.toggle('morse', ctx.morse);
      if (ctx.coachMsg) els.coachText.animate([{ transform: 'scale(.92)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'ease-out' });
    }

    const on = E.TWISTS.filter(t => state.mods[t.id]);
    const stall = RULES.stallLimit - state.stall;
    const sig = on.map(t => t.id).join() + (stall <= 15 ? stall : '');
    if (els.active.dataset.sig !== sig || ctx.jump) {
      els.active.dataset.sig = sig;
      els.active.innerHTML = on.map(t => `<span title="${t.desc}">${Art.twist(t.id)}${on.length > 6 ? '' : t.name}</span>`).join('') +
        (stall <= 15 && !state.winner && !(ctx.sandbox && ctx.sandbox.noDraw) ? `<span class="warn">Draw in ${stall}</span>` : '');
    }

    els.undoBtn.disabled = !ctx.canUndo;
    $('soundBtn').classList.toggle('muted', !Sfx.isEnabled());
    $('sandboxCard').hidden = !ctx.sandbox;
    if (ctx.sandbox) {
      const s = ctx.sandbox;
      for (const [id, v] of [['sbLegal', s.legal], ['sbIllegal', s.illegal], ['sbNoDraw', s.noDraw], ['sbNoEnd', s.noEnd]]) $(id).setAttribute('aria-pressed', v);
      $('sbDelete').classList.toggle('danger', s.deleteMode);
    }
    renderMoves(ctx);
  }

  let moveSig = '';
  function renderMoves(ctx) {
    const sig = ctx.gameId + '|' + ctx.log.length + '|' + ctx.at + '|' + ctx.log.map(e => e.symbol || '').join();
    if (sig === moveSig) return;
    moveSig = sig;
    const rows = [];
    let cur = null;
    ctx.log.forEach((e, i) => {
      const cell = `<button data-i="${i}" class="${i === ctx.at ? 'on' : ''}">${e.text}${badgeHTML(e.symbol)}</button>`;
      if (!cur || (e.side === 'w' && cur.b)) rows.push(cur = { w: '', b: '' });
      cur[e.side] += cell;
    });
    els.moveList.innerHTML = rows.map((r, i) => `<div><span>${i + 1}.</span><p>${r.w}</p><p>${r.b}</p></div>`).join('');
    const on = els.moveList.querySelector('.on');
    if (on) els.moveList.scrollTop = on.closest('div').offsetTop - els.moveList.clientHeight / 2;
  }

  /* ---------------- game over ---------------- */

  function showEnd(state, ctx) {
    const card = els.ovCard, r = ctx.end;
    card.className = 'ov-card ' + r.kind;
    $('endTitle').textContent = r.title;
    $('endSub').textContent = r.sub;
    const d = ctx.eloResult;
    let html = d ? `<div class="elo">${d.rating}<b class="${d.delta >= 0 ? 'up' : 'down'}">${d.delta >= 0 ? '+' : ''}${d.delta}</b></div>` : '';
    if (r.review.length) {
      const acc = Math.round(r.review.reduce((a, e) => a + e.acc, 0) / r.review.length);
      html += `<div class="acc"><b>${acc}%</b> accuracy</div><div class="review">` + SYM_ORDER.map(s =>
        `<span><i class="pill ${SYM[s].cls}">${SYM[s].text}</i>${SYM[s].name}<b>${r.review.filter(e => e.symbol === s).length}</b></span>`).join('') + '</div>';
    }
    $('endBody').innerHTML = html;
    $('endUndoBtn').hidden = !ctx.canUndo;
    els.overlay.hidden = false;
    if (r.kind === 'win') FX.confetti();
  }
  const hideEnd = () => { els.overlay.hidden = true; };

  /* ---------------- right-click arrows and tile marks ---------------- */

  let previewLine = null;
  function arrowShape(from, to) {
    const [y1, x1] = view(...from), [y2, x2] = view(...to);
    const len = Math.hypot(x2 - x1, y2 - y1), a = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M.36-.11H${len - .36}V-.26L${len} 0 ${len - .36}.26V.11H.36z`);
    p.setAttribute('transform', `translate(${x1 + .5} ${y1 + .5}) rotate(${a})`);
    p.dataset.key = from + '>' + to;
    return p;
  }
  function previewArrow(from, to) {
    if (previewLine) previewLine.remove();
    previewLine = null;
    if (!same(from, to)) els.arrowGroup.appendChild(previewLine = arrowShape(from, to));
  }
  function commitArrow(from, to) {
    if (previewLine) previewLine.remove();
    previewLine = null;
    if (same(from, to)) { cells[tkey(from)].classList.toggle('marked'); return; }
    const old = [...els.arrowGroup.children].find(p => p.dataset.key === from + '>' + to);
    if (old) old.remove(); else els.arrowGroup.appendChild(arrowShape(from, to));
  }
  function clearArrows() {
    previewLine = null;
    els.arrowGroup.innerHTML = '';
    cells.forEach(d => d.classList.remove('marked'));
  }

  /* ---------------- custom dropdown ---------------- */

  // Replaces a native <select> with a fully custom-styled dropdown: the
  // native element stays in place (hidden) as the source of truth, so all
  // existing value/option logic and 'change' listeners keep working. No
  // browser-default popup ever opens.
  function customSelect(selectEl) {
    if (!selectEl || selectEl.dataset.ddBound) return;
    selectEl.dataset.ddBound = '1';

    const wrap = document.createElement('div');
    wrap.className = 'dd';
    selectEl.parentNode.insertBefore(wrap, selectEl);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    const label = document.createElement('span');
    label.className = 'dd-label';
    const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chev.setAttribute('viewBox', '0 0 24 24');
    chev.innerHTML = '<polyline points="6 9 12 15 18 9"/>';
    btn.append(label, chev);

    const menu = document.createElement('div');
    menu.className = 'dd-menu';
    wrap.append(btn, menu, selectEl);

    const rebuild = () => {
      menu.innerHTML = '';
      for (const o of selectEl.options) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'dd-opt' + (o.selected ? ' on' : '');
        b.textContent = o.textContent;
        b.addEventListener('click', () => {
          selectEl.value = o.value;
          close();
          syncLabel();
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        });
        menu.appendChild(b);
      }
    };
    const syncLabel = () => {
      const o = selectEl.selectedOptions[0];
      label.textContent = o ? o.textContent : '';
      [...menu.children].forEach((b, i) => {
        const opt = selectEl.options[i];
        if (opt) b.classList.toggle('on', opt.selected);
      });
      wrap.classList.toggle('disabled', selectEl.disabled);
    };
    const open = () => { if (selectEl.disabled) return; rebuild(); syncLabel(); wrap.classList.add('open'); };
    const close = () => wrap.classList.remove('open');

    btn.addEventListener('click', e => {
      e.stopPropagation();
      wrap.classList.contains('open') ? close() : open();
    });
    document.addEventListener('click', e => { if (!wrap.contains(e.target)) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    // the option list can be rebuilt elsewhere (dev panel refresh)
    new MutationObserver(() => { syncLabel(); if (wrap.classList.contains('open')) rebuild(); })
      .observe(selectEl, { childList: true, attributes: true });
    syncLabel();
  }

  /* ---------------- toast (custom popup, never a native alert) ---------------- */

  let toastEl = null, toastTimer = 0;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = String(msg);
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2000);
  }

  function render(state, ctx) {
    renderBoard(state, ctx);
    renderPieces(state, ctx);
    renderSide(state, ctx);
  }

  return {
    init, render, setFlip, stop, tileFromPoint, setPos, showEnd, hideEnd, SYM,
    busy: () => Math.max(0, busyTo - performance.now()),
    previewArrow, commitArrow, clearArrows, customSelect, toast
  };
})();
