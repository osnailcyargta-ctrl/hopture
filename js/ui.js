/* =========================================================================
   Hopture UI — chess.com-style rendering, animations and VFX.
   Layers: .cells (tiles, coords, highlights) -> .pieces (discs, badges)
           -> .fx (dots, rings, pops, confetti).
   Movement uses a FLIP slide animation; captures get a pop + ghost fade.
   ========================================================================= */
window.HoptureUI = (function () {
  "use strict";

  const E = window.HoptureEngine;
  const { ROWS, COLS, PLAY, RULES } = E;
  const same = E.same, tkey = E.tkey;

  const BOOK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>';
  // cannon silhouette: barrel + muzzle + carriage + wheel (points right;
  // black is mirrored with CSS so it always faces the enemy side)
  const CANNON_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4.2" y="5" width="14.8" height="4.8" rx="2.2"/><rect x="18.2" y="4" width="3.4" height="6.8" rx="1.5"/><rect x="6.7" y="10.6" width="2.8" height="3.8" rx="1.1"/><path fill-rule="evenodd" d="M9.2 12.2a4.3 4.3 0 1 0 0 8.6 4.3 4.3 0 0 0 0-8.6zm0 2.4a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8z"/></svg>';
  const SYM = {
    '!!':   { cls: 'brill',   text: '!!',      name: 'Brilliant' },
    '!':    { cls: 'great',   text: '!',       name: 'Great move' },
    'book': { cls: 'book',    text: BOOK_SVG,  name: 'Book move' },
    '?!':   { cls: 'inacc',   text: '?!',      name: 'Inaccuracy' },
    '?':    { cls: 'mistake', text: '?',       name: 'Mistake' },
    '??':   { cls: 'blunder', text: '??',      name: 'Blunder' }
  };
  const SYM_ORDER = ['!!', '!', 'book', '?!', '?', '??'];
  const badgeHTML = sym => (sym && SYM[sym]) ? `<span class="pill tiny ${SYM[sym].cls}">${SYM[sym].text}</span>` : '';

  let els = null;
  let confettiFor = null;

  function init(refs) {
    els = refs;
    initArrows();
  }

  // 'w' / 'b' string, cannon or custom piece object -> css class fragment
  function colorClassOf(v) {
    if (E.isCannon(v)) return "cannon " + v.col;
    if (E.isCustom(v)) return "custom " + v.col;
    return v || "b";
  }

  // icon markup for the middle of a custom piece chip
  function customIconHTML(v) {
    const reg = window.HoptureCustom;
    const def = (v && reg) ? reg.get(v.def) : null;
    const ic = document.createElement('div');
    ic.className = 'cu-icon';
    ic.innerHTML = def ? reg.iconSVG(def.icon) : '';
    return ic;
  }

  // pixel centre + tile size inside the board (fx layer shares this space)
  function tilePx(r, c) {
    const rect = els.board.getBoundingClientRect();
    const w = rect.width / COLS, h = rect.height / ROWS;
    return { x: (c + 0.5) * w, y: (r + 0.5) * h, w, h };
  }

  function latestBadge(state) {
    if (!state.coach.length) return null;
    const e = state.coach[state.coach.length - 1];
    if (!e.symbol || !state.board[e.tile[0]][e.tile[1]]) return null;
    return { tile: e.tile, info: SYM[e.symbol] };
  }

  // leftmost playable tile of each row shows the rank number
  function rankEdge(r, c) {
    for (let i = 0; i < COLS; i++) if (PLAY[r][i]) return i === c;
    return false;
  }

  // bottom-most playable tile of each column shows the file letter
  function fileEdge(r, c) {
    for (let i = ROWS - 1; i >= 0; i--) if (PLAY[i][c]) return i === r;
    return false;
  }

  function setPos(el, r, c) {
    el.style.transform = `translate(${c * 100}%, ${r * 100}%)`;
  }

  // pixel position the board -> tile coordinates (for drag & drop)
  function tileFromPoint(x, y) {
    const rect = els.board.getBoundingClientRect();
    const c = Math.floor((x - rect.left) / rect.width * COLS);
    const r = Math.floor((y - rect.top) / rect.height * ROWS);
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
    return [r, c];
  }

  /* ---------------- board ---------------- */

  function renderBoard(state, ctx) {
    els.board.classList.toggle('locked', !ctx.canAct);

    const sel = state.pending || ctx.selected;
    const targets = sel ? ctx.legal.filter(m => same(m.from, sel)) : [];
    const movableKeys = new Set(ctx.legal.map(m => tkey(m.from)));
    const targetKeys = new Set(targets.map(m => tkey(m.spawn ? m.spawn : m.to)));
    const capKeys = new Set(targets.filter(m => m.cap).map(m => tkey(m.cap)));
    const destKeys = new Set(targets.filter(m => m.type === 'push' && m.cannon).map(m => tkey(m.cannon.to)));

    const cells = els.cells;
    cells.innerHTML = '';

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.r = r;
        cell.dataset.c = c;

        if (PLAY[r][c]) {
          cell.classList.add('play', (r + c) % 2 === 0 ? 'dark' : 'light');
          const isBridge = RULES.bridgeTiles.some(([a, b]) => a === r && b === c);
          if (isBridge) cell.classList.add('bridge');
          if (E.specialOwner(r, c)) cell.classList.add('special');
          if (E.onCannonSpot(r, c)) cell.classList.add('cannonspot');
          if (state.last && (same(state.last.from, [r, c]) || same(state.last.to, [r, c]))) cell.classList.add('last');
          if (sel && same(sel, [r, c])) cell.classList.add('sel');
          cell.setAttribute('aria-label', E.tileCode(r, c));

          if (rankEdge(r, c)) {
            const s = document.createElement('span');
            s.className = 'coord rank';
            s.textContent = r + 1;
            cell.appendChild(s);
          }
          if (fileEdge(r, c)) {
            const s = document.createElement('span');
            s.className = 'coord file';
            s.textContent = String.fromCharCode(97 + c);
            cell.appendChild(s);
          }

          const k = r * COLS + c;
          const ownHere = E.pieceCol(state.board[r][c]) === state.turn;
          if (ctx.canAct &&
              ((ownHere && movableKeys.has(k)) ||
               targetKeys.has(k) || capKeys.has(k) || destKeys.has(k))) {
            cell.classList.add('clickable');
          }
        }
        cells.appendChild(cell);
      }
    }

    // fx layer: move dots, capture rings, shot reticles, push arrows.
    // Guiding dots stay for every piece, cannon included. The only thing
    // never shown is the (deleted) secret bonus hop - no such move exists.
    const fx = els.fx;
    fx.innerHTML = '';
    for (const m of targets) {
      if (m.type === 'shot') {
        // red reticle on the first body in the line (whoever it belongs to)
        const el = document.createElement('div');
        el.className = 'ring shot';
        el.style.width = `calc(100%/${COLS})`;
        el.style.height = `calc(100%/${ROWS})`;
        setPos(el, m.cap[0], m.cap[1]);
        fx.appendChild(el);
        continue;
      }
      if (m.type === 'push') {
        // golden arrow on the tile the cannon will land on, pointing its way
        const el = document.createElement('div');
        el.className = 'fx-tile pushmark';
        el.style.width = `calc(100%/${COLS})`;
        el.style.height = `calc(100%/${ROWS})`;
        setPos(el, m.cannon.to[0], m.cannon.to[1]);
        const dr = m.cannon.to[0] - m.cannon.from[0];
        const dc = m.cannon.to[1] - m.cannon.from[1];
        const ang = Math.atan2(dr, dc) * 180 / Math.PI + 90;
        const arrow = document.createElement('div');
        arrow.className = 'push-arrow';
        arrow.style.transform = `rotate(${ang}deg)`;
        arrow.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 4 12h5v10h6V12h5z"/></svg>';
        el.appendChild(arrow);
        fx.appendChild(el);
        continue;
      }
      if (m.type === 'skill') {
        // custom piece skills: purple ring on a strike/fire/swap target,
        // purple dot on a teleport landing tile or on the tile a clone
        // (spawn) will drop onto
        const isSpawn = !!m.spawn;
        const spot = isSpawn ? m.spawn : (m.cap || m.to);
        const stays = spot[0] === m.from[0] && spot[1] === m.from[1];
        const el = document.createElement('div');
        el.className = (m.cap || (stays && !isSpawn)) ? 'ring skill' : 'dot skill';
        el.style.width = `calc(100%/${COLS})`;
        el.style.height = `calc(100%/${ROWS})`;
        setPos(el, spot[0], spot[1]);
        fx.appendChild(el);
        continue;
      }
      const el = document.createElement('div');
      el.className = (m.cap ? 'ring' : 'dot')
        + (m.type === 'pull' ? ' pull' : '')
        + ((m.type === 'bonus' || m.type === 'cbonus') ? ' bonus' : '');
      el.style.width = `calc(100%/${COLS})`;
      el.style.height = `calc(100%/${ROWS})`;
      const stays = m.cap && m.to[0] === m.from[0] && m.to[1] === m.from[1];
      if (m.cap && !stays && !(m.to[0] === m.cap[0] && m.to[1] === m.cap[1])) {
        // hop-capture: the ring belongs on the VICTIM and a dot marks the
        // landing tile behind it - both tiles run the same capture
        setPos(el, m.cap[0], m.cap[1]);
        fx.appendChild(el);
        const d = document.createElement('div');
        d.className = 'dot';
        d.style.width = `calc(100%/${COLS})`;
        d.style.height = `calc(100%/${ROWS})`;
        setPos(d, m.to[0], m.to[1]);
        fx.appendChild(d);
        continue;
      }
      // strike stays on its own tile, reach lands ON the victim - the ring
      // belongs on the victim, not under the piece
      const spot = stays ? m.cap : m.to;
      setPos(el, spot[0], spot[1]);
      fx.appendChild(el);
    }
  }

  /* ---------------- pieces ---------------- */

  function renderPieces(state, ctx) {
    const layer = els.pieces;
    layer.innerHTML = '';

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const v = state.board[r][c];
        if (!v) continue;
        const p = document.createElement('div');
        const cn = E.isCannon(v);
        const cu = E.isCustom(v);
        p.className = 'piece ' + (cn
          ? `cannon ${v.col}${v.shot ? ' spent' : ''}${E.onCannonSpot(r, c) ? ' armed' : ''}`
          : cu
          ? `custom ${v.col}${E.isShielded(v) ? ' shielded' : ''}${(v.cd || 0) > 0 ? ' cooling' : ''}`
          : v);
        p.dataset.k = r * COLS + c;
        setPos(p, r, c);
        const body = document.createElement('div');
        body.className = 'piece-body';
        if (cn) {
          const ic = document.createElement('div');
          ic.className = 'cn-icon';
          ic.innerHTML = CANNON_SVG;
          body.appendChild(ic);
        }
        if (cu) body.appendChild(customIconHTML(v));
        if (ctx.selected && same(ctx.selected, [r, c])) body.classList.add('sel');
        if (ctx.canAct && E.pieceCol(v) === state.turn &&
            ctx.legal.some(m => same(m.from, [r, c]))) {
          body.classList.add('movable');
        }
        p.appendChild(body);
        layer.appendChild(p);
      }
    }

    // coach badge above the last moved piece
    const badge = latestBadge(state);
    if (badge) {
      const b = document.createElement('div');
      b.className = 'badge';
      b.style.width = `calc(100%/${COLS})`;
      b.style.height = `calc(100%/${ROWS})`;
      setPos(b, badge.tile[0], badge.tile[1]);
      const pill = document.createElement('span');
      pill.className = 'pill ' + badge.info.cls;
      pill.innerHTML = badge.info.text;
      b.appendChild(pill);
      layer.appendChild(b);
    }

    // animations for the move that just happened
    if (ctx.anim && ctx.anim.move) {
      const m = ctx.anim.move;
      if (m.type === 'push') {
        animateMove({ from: m.from, to: m.to });   // pusher steps into the old tile
        animateCannon(m.cannon);                   // cannon slides one tile ahead
        spawnPushFx(m);                            // dust kicked up behind it
      } else if (m.type === 'pull') {
        animateMove({ from: m.from, to: m.to });   // the piece steps back
        animateCannon(m.cannon);                   // the cannon follows behind
        spawnPushFx(m);                            // dust dragged along
      } else if (m.type === 'skill') {
        if (m.cap) spawnCaptureFx(m);              // snipe: the target pops
        if (m.from[0] !== m.to[0] || m.from[1] !== m.to[1]) animateMove(m);
        spawnSkillFx(state, m);                    // one of the 8 skill animations
      } else if (m.type === 'shot') {
        spawnShotFx(m);                            // tracer + explosion + shake
        spawnCaptureFx(m);
      } else {
        animateMove(m);
        if (m.cap) spawnCaptureFx(m);
        if (m.bonus || m.type === 'bonus' || m.type === 'cbonus') spawnBonusFx(m);
        spawnSparkle(state, m);
      }
    }
  }

  /* ---------------- skill animations (the 8 dev-panel choices) ---------------- */

  // maps a skill's `anim` choice onto a visible effect at the piece's tile
  function spawnSkillFx(state, m) {
    const tile = (m.from[0] === m.to[0] && m.from[1] === m.to[1] && m.cap) ? m.cap : m.to;
    const pv = state.board[tile[0]][tile[1]];
    const reg = window.HoptureCustom;
    const def = (pv && reg) ? reg.get(pv.def) : null;
    const sk = (def && def.skills && def.skills[m.skill]) || null;
    const anim = (sk && sk.anim) || (def && def.anim) || 'glow';
    const [r, c] = tile;

    if (anim === 'sparkle') { spawnBonusFx({ to: [r, c] }); return; }
    if (anim === 'burst') {
      const { x, y } = tilePx(r, c);
      for (let i = 0; i < 12; i++) {
        const p = document.createElement('div');
        p.className = 'debris';
        const s = 4 + Math.random() * 5;
        p.style.width = p.style.height = s + 'px';
        p.style.background = ['#9b7cf5', '#f7c631', '#ffffff', '#5bc0eb'][(Math.random() * 4) | 0];
        p.style.left = x + 'px';
        p.style.top = y + 'px';
        els.fx.appendChild(p);
        const ang = Math.random() * Math.PI * 2;
        const dist = 22 + Math.random() * 52;
        p.animate([
          { transform: 'translate(0,0) scale(1)', opacity: 1 },
          { transform: `translate(${Math.cos(ang) * dist}px,${Math.sin(ang) * dist}px) scale(.3)`, opacity: 0 }
        ], { duration: 420 + Math.random() * 260, easing: 'ease-out' }).onfinish = () => p.remove();
      }
      return;
    }
    if (anim === 'shake') {
      els.frame.classList.add('shake');
      setTimeout(() => els.frame.classList.remove('shake'), 380);
      return;
    }
    if (anim === 'bounce' || anim === 'glow') {
      const wrap = els.pieces.querySelector(`.piece[data-k="${r * COLS + c}"] .piece-body`);
      if (wrap) {
        const cls = anim === 'bounce' ? 'fx-bounce' : 'fx-glow';
        wrap.classList.remove(cls);
        void wrap.offsetWidth;
        wrap.classList.add(cls);
        setTimeout(() => wrap.classList.remove(cls), 950);
      }
      return;
    }
    // flash / pulse / spin: a short-lived overlay on the tile
    const el = document.createElement('div');
    el.className = 'skfx ' + anim;
    el.style.width = `calc(100%/${COLS})`;
    el.style.height = `calc(100%/${ROWS})`;
    setPos(el, r, c);
    els.fx.appendChild(el);
    setTimeout(() => el.remove(), 800);
  }

  // FLIP slide: place the piece at its origin instantly, then transition to target.
  function animateMove(m) {
    const finR = m.bonus ? m.bonus.to[0] : m.to[0];
    const finC = m.bonus ? m.bonus.to[1] : m.to[1];
    const wrap = els.pieces.querySelector(`.piece[data-k="${finR * COLS + finC}"]`);
    if (!wrap) return;
    const midR = m.bonus ? m.to[0] : finR;
    const midC = m.bonus ? m.to[1] : finC;

    wrap.style.transition = 'none';
    setPos(wrap, m.from[0], m.from[1]);
    void wrap.offsetWidth;               // force reflow
    wrap.style.transition = '';
    wrap.classList.add('sliding');
    setPos(wrap, midR, midC);
    if (m.bonus) setTimeout(() => setPos(wrap, finR, finC), 190);
    setTimeout(() => wrap.classList.remove('sliding'), 460);
  }

  // the cannon itself slides one tile when shoved
  function animateCannon(cn) {
    const wrap = els.pieces.querySelector(`.piece[data-k="${cn.to[0] * COLS + cn.to[1]}"]`);
    if (!wrap) return;
    wrap.style.transition = 'none';
    setPos(wrap, cn.from[0], cn.from[1]);
    void wrap.offsetWidth;
    wrap.style.transition = '';
    wrap.classList.add('sliding');
    setPos(wrap, cn.to[0], cn.to[1]);
    setTimeout(() => wrap.classList.remove('sliding'), 460);
  }

  // cannon fire: muzzle flash -> tracer beam -> impact (explosion, debris,
  // smoke, board shake, white flash) at the target tile
  function spawnShotFx(m) {
    const a = tilePx(m.from[0], m.from[1]);
    const b = tilePx(m.cap[0], m.cap[1]);

    const flash = document.createElement('div');
    flash.className = 'muzzle';
    flash.style.width = `calc(100%/${COLS})`;
    flash.style.height = `calc(100%/${ROWS})`;
    setPos(flash, m.from[0], m.from[1]);
    els.fx.appendChild(flash);
    setTimeout(() => flash.remove(), 500);

    const boom = document.createElement('div');
    boom.className = 'boom';
    boom.style.width = `calc(100%/${COLS})`;
    boom.style.height = `calc(100%/${ROWS})`;
    setPos(boom, m.from[0], m.from[1]);
    els.fx.appendChild(boom);
    setTimeout(() => boom.remove(), 650);

    // tracer beam from the muzzle to the target
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
    const tr = document.createElement('div');
    tr.className = 'tracer';
    tr.style.left = a.x + 'px';
    tr.style.top = (a.y - 4) + 'px';
    tr.style.width = len + 'px';
    els.fx.appendChild(tr);
    tr.animate([
      { transform: `rotate(${ang}rad) scaleX(0)`, opacity: 1 },
      { transform: `rotate(${ang}rad) scaleX(1)`, opacity: 1, offset: 0.42 },
      { transform: `rotate(${ang}rad) scaleX(1)`, opacity: 0 }
    ], { duration: 430, easing: 'ease-out' }).onfinish = () => tr.remove();

    setTimeout(() => spawnImpact(m.cap), 120);
  }

  // explosion at the hit tile: flash, shock ring, debris, smoke, shake
  function spawnImpact(tc) {
    const [r, c] = tc;
    const { x, y, w } = tilePx(r, c);

    const fl = document.createElement('div');
    fl.className = 'impact-flash';
    const fs = w * 2.4;
    fl.style.width = fl.style.height = fs + 'px';
    fl.style.left = (x - fs / 2) + 'px';
    fl.style.top = (y - fs / 2) + 'px';
    els.fx.appendChild(fl);
    fl.animate([
      { transform: 'scale(.25)', opacity: 1 },
      { transform: 'scale(1)', opacity: 0 }
    ], { duration: 380, easing: 'ease-out' }).onfinish = () => fl.remove();

    const rg = document.createElement('div');
    rg.className = 'impact-ring';
    const rs = w * 1.05;
    rg.style.width = rg.style.height = rs + 'px';
    rg.style.left = (x - rs / 2) + 'px';
    rg.style.top = (y - rs / 2) + 'px';
    els.fx.appendChild(rg);
    rg.animate([
      { transform: 'scale(.5)', opacity: 1 },
      { transform: 'scale(2.3)', opacity: 0 }
    ], { duration: 480, easing: 'cubic-bezier(.15,.6,.4,1)' }).onfinish = () => rg.remove();

    const colors = ['#f7c631', '#e05656', '#fff6d8', '#8a8a84', '#3a3a34', '#c9c8bd'];
    for (let i = 0; i < 16; i++) {
      const p = document.createElement('div');
      p.className = 'debris';
      const s = 3 + Math.random() * 5;
      p.style.width = s + 'px';
      p.style.height = (s * (0.6 + Math.random() * 0.8)) + 'px';
      p.style.background = colors[(Math.random() * colors.length) | 0];
      p.style.left = x + 'px';
      p.style.top = y + 'px';
      els.fx.appendChild(p);
      const ang = Math.random() * Math.PI * 2;
      const dist = 26 + Math.random() * 66;
      const dx = Math.cos(ang) * dist;
      const dy = Math.sin(ang) * dist + 20;       // slight gravity
      p.animate([
        { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx}px,${dy}px) rotate(${(Math.random() - 0.5) * 720}deg)`, opacity: 0 }
      ], { duration: 480 + Math.random() * 320, easing: 'cubic-bezier(.15,.6,.4,1)' }).onfinish = () => p.remove();
    }

    for (let i = 0; i < 4; i++) {
      const s = document.createElement('div');
      s.className = 'smoke';
      const ss = w * (0.35 + Math.random() * 0.3);
      s.style.width = s.style.height = ss + 'px';
      s.style.left = (x - ss / 2 + (Math.random() - 0.5) * w * 0.5) + 'px';
      s.style.top = (y - ss / 2 + (Math.random() - 0.5) * w * 0.4) + 'px';
      els.fx.appendChild(s);
      s.animate([
        { transform: 'translate(0,0) scale(.5)', opacity: 0.8 },
        { transform: `translate(${(Math.random() - 0.5) * 26}px,${-34 - Math.random() * 30}px) scale(1.6)`, opacity: 0 }
      ], { duration: 700 + Math.random() * 400, easing: 'ease-out' }).onfinish = () => s.remove();
    }

    const bf = document.createElement('div');
    bf.className = 'boardflash';
    els.frame.appendChild(bf);
    bf.animate([{ opacity: 0.4 }, { opacity: 0 }], { duration: 230, easing: 'ease-out' }).onfinish = () => bf.remove();

    els.frame.classList.add('shake');
    setTimeout(() => els.frame.classList.remove('shake'), 380);
  }

  // dust kicked up behind the cannon when it is shoved
  function spawnPushFx(m) {
    const { x, y, w, h } = tilePx(m.cannon.from[0], m.cannon.from[1]);
    const dr = Math.sign(m.cannon.to[0] - m.cannon.from[0]);
    const dc = Math.sign(m.cannon.to[1] - m.cannon.from[1]);
    for (let i = 0; i < 6; i++) {
      const d = document.createElement('div');
      d.className = 'dust';
      const s = w * (0.22 + Math.random() * 0.3);
      d.style.width = d.style.height = s + 'px';
      d.style.left = (x - s / 2) + 'px';
      d.style.top = (y - s / 2) + 'px';
      els.fx.appendChild(d);
      const dx = -dc * w * (0.5 + Math.random() * 0.8) + (Math.random() - 0.5) * 12;
      const dy = -dr * h * (0.5 + Math.random() * 0.8) + (Math.random() - 0.5) * 12;
      d.animate([
        { transform: 'translate(0,0) scale(.55)', opacity: 0.85 },
        { transform: `translate(${dx}px,${dy}px) scale(1.5)`, opacity: 0 }
      ], { duration: 420 + Math.random() * 240, easing: 'ease-out' }).onfinish = () => d.remove();
    }
  }

  // golden sparkle burst for the mandatory bonus step
  function spawnBonusFx(m) {
    const spots = [m.to];
    if (m.bonus) spots.push(m.bonus.to);
    for (const [r, c] of spots) {
      const { x, y, w } = tilePx(r, c);
      const ring = document.createElement('div');
      ring.className = 'spark';
      ring.style.width = `calc(100%/${COLS})`;
      ring.style.height = `calc(100%/${ROWS})`;
      setPos(ring, r, c);
      els.fx.appendChild(ring);
      setTimeout(() => ring.remove(), 1000);
      for (let i = 0; i < 7; i++) {
        const p = document.createElement('div');
        p.className = 'spark2';
        const s = 4 + Math.random() * 5;
        p.style.width = p.style.height = s + 'px';
        p.style.left = (x - s / 2) + 'px';
        p.style.top = (y - s / 2) + 'px';
        els.fx.appendChild(p);
        p.animate([
          { transform: `translate(0,0) scale(.6)`, opacity: 1 },
          { transform: `translate(${(Math.random() - 0.5) * 46}px,${-18 - Math.random() * 40}px) scale(1.1)`, opacity: 0 }
        ], { duration: 520 + Math.random() * 300, easing: 'ease-out' }).onfinish = () => p.remove();
      }
    }
  }

  // captured piece: ghost that pops & fades (white-hot + charred when shot),
  // plus an expanding red ring
  function spawnCaptureFx(m) {
    const [r, c] = m.cap;
    const ghost = document.createElement('div');
    ghost.className = 'piece captured ' + colorClassOf(m.capColor)
      + (m.type === 'shot' ? ' shotkill' : '');
    ghost.style.width = `calc(100%/${COLS})`;
    ghost.style.height = `calc(100%/${ROWS})`;
    setPos(ghost, r, c);
    const gb = document.createElement('div');
    gb.className = 'piece-body';
    if (E.isCannon(m.capColor)) {
      const ic = document.createElement('div');
      ic.className = 'cn-icon';
      ic.innerHTML = CANNON_SVG;
      gb.appendChild(ic);
    }
    if (E.isCustom(m.capColor)) gb.appendChild(customIconHTML(m.capColor));
    ghost.appendChild(gb);
    els.pieces.appendChild(ghost);
    setTimeout(() => ghost.remove(), 600);

    const pop = document.createElement('div');
    pop.className = 'pop';
    pop.style.width = `calc(100%/${COLS})`;
    pop.style.height = `calc(100%/${ROWS})`;
    setPos(pop, r, c);
    els.fx.appendChild(pop);
    setTimeout(() => pop.remove(), 600);
  }

  // golden pulse when landing on your own special corner tile
  function spawnSparkle(state, m) {
    if (m.type === 'bonus') return;
    const fin = m.to;
    const owner = E.specialOwner(fin[0], fin[1]);
    if (!owner || state.board[fin[0]][fin[1]] !== owner) return;
    const sp = document.createElement('div');
    sp.className = 'spark';
    sp.style.width = `calc(100%/${COLS})`;
    sp.style.height = `calc(100%/${ROWS})`;
    setPos(sp, fin[0], fin[1]);
    els.fx.appendChild(sp);
    setTimeout(() => sp.remove(), 1000);
  }

  /* ---------------- confetti ---------------- */

  function confetti(frameEl, gameId) {
    if (confettiFor === gameId) return;
    confettiFor = gameId;
    const cv = document.createElement('canvas');
    cv.className = 'confetti';
    frameEl.appendChild(cv);
    const w = cv.width = cv.offsetWidth || 600;
    const h = cv.height = cv.offsetHeight || 500;
    const g2 = cv.getContext('2d');
    const colors = ['#81b64c', '#95c96a', '#f7c631', '#ffffff', '#739552'];
    const parts = Array.from({ length: 90 }, () => ({
      x: Math.random() * w,
      y: -20 - Math.random() * h * 0.5,
      vx: (Math.random() - 0.5) * 2.4,
      vy: 1.5 + Math.random() * 3,
      s: 4 + Math.random() * 6,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.25,
      col: colors[(Math.random() * colors.length) | 0]
    }));
    const t0 = performance.now();
    (function tick(t) {
      g2.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.rot += p.vr;
        g2.save();
        g2.translate(p.x, p.y);
        g2.rotate(p.rot);
        g2.fillStyle = p.col;
        g2.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.62);
        g2.restore();
      }
      if (t - t0 < 2200) requestAnimationFrame(tick);
      else cv.remove();
    })(t0);
  }

  /* ---------------- sidebar ---------------- */

  function renderSide(state, ctx) {
    const cfg = ctx.cfg;

    // eval bar + text
    const score = state.winner
      ? (state.winner === 'w' ? 5000 : state.winner === 'b' ? -5000 : 0)
      : window.HoptureAI.evaluate(state, 'w');
    const pct = 100 / (1 + Math.exp(-score / 250));
    els.evalFill.style.height = pct.toFixed(1) + '%';
    els.evalText.textContent = (score >= 0 ? '+' : '') + (score / 100).toFixed(1);

    // counts
    els.wLeft.textContent = E.countPieces(state, 'w');
    els.bLeft.textContent = E.countPieces(state, 'b');
    els.capCount.textContent = ctx.legal.filter(m => m.cap).length;
    els.stall.textContent = (ctx.sandbox && ctx.sandbox.noDraw)
      ? 'off' : `${state.stall}/${RULES.stallLimit}`;

    // mode / side buttons
    els.modeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === cfg.mode));
    els.sideBtns.forEach(b => {
      b.classList.toggle('active', b.dataset.side === cfg.side);
      b.disabled = cfg.mode === 'hotseat' || cfg.mode === 'sandbox' || cfg.mode === 'bvb';
    });
    els.difficulty.disabled = cfg.mode === 'hotseat' || cfg.mode === 'sandbox' || cfg.mode === 'bvb';

    // sandbox card (only while the sandbox is on)
    const sb = document.getElementById('sandboxCard');
    if (sb) {
      sb.style.display = cfg.mode === 'sandbox' ? '' : 'none';
      if (ctx.sandbox) {
        // the two levers and the two toggles are plain buttons driven by
        // aria-pressed - keep them in step with the config every render
        const states = { sbLegal: ctx.sandbox.legal, sbIllegal: ctx.sandbox.illegal,
                         sbNoDraw: ctx.sandbox.noDraw, sbNoEnd: ctx.sandbox.noEnd };
        for (const [id, on] of Object.entries(states)) {
          const b = document.getElementById(id);
          if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        const del = document.getElementById('sbDelete');
        if (del) {
          del.textContent = ctx.sandbox.deleteMode ? 'Delete: ON' : 'Delete: off';
          del.classList.toggle('accent', !!ctx.sandbox.deleteMode);
        }
      }
    }

    // controls
    els.undoBtn.disabled = ctx.aiThinking || ctx.historyLen === 0;
    syncSound(ctx.soundOn);

    renderPlayers(state, ctx);
    renderMoveList(ctx.moveLog);

    // rating card
    if (ctx.elo) {
      els.eloRating.textContent = ctx.elo.rating;
      els.eloRecord.textContent = `${ctx.elo.wins}W ${ctx.elo.losses}L ${ctx.elo.draws}D`;
      els.eloPeak.textContent = ctx.elo.peak;
    }

    // coach picker (coach mode only)
    els.coachPickCard.style.display = cfg.mode === 'coach' ? '' : 'none';
    if (cfg.mode === 'coach') {
      els.coachBtns.forEach(b => {
        const c = window.HoptureCoach.COACHES.find(x => x.id === b.dataset.coach);
        const eloEl = b.querySelector('.cp-elo');
        if (eloEl && c) eloEl.textContent = c.elo;
        b.classList.toggle('active', b.dataset.coach === cfg.coachId);
      });
    }

    // coach (chat card sits right of the bot player card)
    els.coachCard.style.display = cfg.mode === 'coach' ? 'flex' : 'none';
    els.coachLogCard.style.display = cfg.mode === 'coach' ? '' : 'none';
    if (cfg.mode === 'coach') {
      els.coachText.textContent = ctx.coachMsg || '';
      renderCoachLog(state, cfg);
    }
  }

  function renderPlayers(state, ctx) {
    const cfg = ctx.cfg;
    const bvb = cfg.mode === 'bvb';
    const bottomSide = (cfg.mode === 'hotseat' || bvb) ? 'w' : cfg.side;
    const topSide = E.opp(bottomSide);
    const coach = window.HoptureCoach.getCoach();

    const nameFor = side => {
      if (cfg.mode === 'hotseat') return side === 'w' ? 'White' : 'Black';
      if (bvb) return 'Bot ' + (side === 'w' ? 'White' : 'Black');
      return side === cfg.side ? 'You' : (cfg.mode === 'coach' ? coach.name : 'Hopture Bot');
    };

    // in coach mode the top opponent is the coach: swap the logo for his CSS avatar
    els.cardTop.classList.toggle('arka-side', cfg.mode === 'coach');
    const topArk = els.cardTop.querySelector('.arka');
    const coachArk = els.coachCard.querySelector('.arka');
    if (cfg.mode === 'coach') {
      const avCls = 'arka' + (coach.avatar ? ' ' + coach.avatar : '');
      if (topArk) topArk.className = avCls;
      if (coachArk) coachArk.className = avCls;
      els.coachName.textContent = coach.name;
      els.coachElo.textContent = coach.elo;
      els.coachText.classList.toggle('morse', !!coach.morse);
    } else {
      if (topArk) topArk.className = 'arka';
      if (coachArk) coachArk.className = 'arka';
      els.coachText.classList.remove('morse');
    }

    // Elo pills: player below, opponent above (hidden in hotseat)
    if (bvb) {
      els.bottomElo.textContent = ctx.bvb ? ctx.bvb.w : '';
      els.topElo.textContent = ctx.bvb ? ctx.bvb.b : '';
    } else {
      els.bottomElo.textContent = cfg.mode !== 'hotseat' && ctx.elo ? ctx.elo.rating : '';
      els.topElo.textContent = cfg.mode !== 'hotseat' ? (ctx.botElo != null ? ctx.botElo : '') : '';
    }

    setPlayer(els.topName, els.topChips, els.topMat, state, topSide, nameFor(topSide));
    setPlayer(els.bottomName, els.bottomChips, els.bottomMat, state, bottomSide, nameFor(bottomSide));

    els.thinking.classList.toggle('on', ctx.aiThinking && cfg.mode !== 'hotseat');
  }

  function setPlayer(nameEl, chipsEl, matEl, state, side, name) {
    nameEl.textContent = name;
    // this side's kill counter: every piece it killed, enemy or its own
    const kills = (state.kills && state.kills[side]) || [];
    chipsEl.innerHTML = '';
    if (kills.length === 0) {
      chipsEl.textContent = '-';
    } else {
      for (const victim of kills) {
        const chip = document.createElement('span');
        chip.className = 'chip ' + victim;
        chipsEl.appendChild(chip);
      }
    }
    const theirs = (state.kills && state.kills[E.opp(side)]) || [];
    const diff = kills.length - theirs.length;
    matEl.textContent = diff > 0 ? `+${diff}` : '';
  }

  function renderMoveList(log) {
    // pair entries into rows; bonus steps make a side move twice in a row,
    // so each entry goes to the column of its own side instead of strict
    // index pairing (which would leave phantom empty rows)
    const rows = [];
    let cur = null;
    for (const e of log) {
      const cell = { text: e.text, symbol: e.symbol };
      if (e.side === 'w') {
        if (cur && !cur.w) cur.w = cell;
        else { if (cur) rows.push(cur); cur = { w: cell, b: null }; }
      } else {
        if (cur && !cur.b) cur.b = cell;
        else { if (cur) rows.push(cur); cur = { w: null, b: cell }; }
      }
    }
    if (cur) rows.push(cur);
    const html = rows.map((r, i) =>
      `<div class="mv-row"><div class="mv-num">${i + 1}</div>` +
      `<div class="mv">${r.w ? r.w.text + badgeHTML(r.w.symbol) : ''}</div>` +
      `<div class="mv">${r.b ? r.b.text + badgeHTML(r.b.symbol) : ''}</div></div>`);
    els.moveList.innerHTML = rows.length
      ? `<div class="mv-head"><div>#</div><div>White</div><div>Black</div></div><div class="mv-body">${html.join('')}</div>`
      : '<div class="empty">No moves yet - White starts.</div>';
    els.moveList.scrollTop = els.moveList.scrollHeight;
  }

  function renderCoachLog(state, cfg) {
    const entries = state.coach.filter(e => e.side === cfg.side);
    if (!entries.length) {
      els.coachLog.innerHTML = '<div class="muted">No moves yet.</div>';
      return;
    }
    els.coachLog.innerHTML = entries.map((e, i) => {
      const tag = e.symbol
        ? `<span class="pill ${SYM[e.symbol].cls}">${SYM[e.symbol].text}</span>`
        : '<span class="muted">-</span>';
      return `<div class="rowline"><span>Move ${i + 1}</span><span>${tag}&nbsp;&nbsp;${e.acc}%</span></div>`;
    }).join('');
  }

  function syncSound(on) {
    els.soundBtn.textContent = 'Sound: ' + (on ? 'on' : 'off');
    els.navSoundBtn.classList.toggle('muted', !on);
    els.navSoundBtn.title = on ? 'Mute sounds' : 'Unmute sounds';
  }

  /* ---------------- overlay ---------------- */

  function renderOverlay(state, ctx) {
    const ov = els.overlay;
    if (!state.winner) {
      ov.classList.remove('show');
      return;
    }
    ov.classList.add('show');
    const card = els.ovCard;
    card.className = 'ov-card';

    if (state.winner === 'draw') {
      card.classList.add('draw');
      els.endTitle.textContent = 'Draw';
      els.endText.innerHTML = `<p class="note">${state.note || 'Draw.'}</p>` + eloLineHTML(ctx);
      els.endUndo.style.display = 'none';
    } else {
      const colorName = state.winner === 'w' ? 'White' : 'Black';
      const named = ctx.cfg.mode === 'hotseat' || ctx.cfg.mode === 'bvb';
      const won = named ? true : state.winner === ctx.cfg.side;
      card.classList.add(won ? 'win' : 'lose');
      els.endTitle.textContent = named
        ? colorName + ' wins'
        : (won ? 'Victory' : 'Defeat');
      const loser = E.opp(state.winner) === 'w' ? 'White' : 'Black';
      els.endText.innerHTML = `<p class="note">All ${loser} pieces are eliminated.</p>` + eloLineHTML(ctx) +
        (ctx.cfg.mode === 'coach' ? reviewHTML(state, ctx.cfg) : '');
      els.endUndo.style.display =
        (!won && ctx.cfg.mode !== 'hotseat' && ctx.historyLen > 0) ? '' : 'none';
    }
    if (ctx.showConfetti) confetti(els.frame, ctx.gameId);
  }

  function eloLineHTML(ctx) {
    if (!ctx.eloResult) return '';
    const d = ctx.eloResult.delta;
    const cls = d >= 0 ? 'up' : 'down';
    return `<p class="note">Elo ${ctx.eloResult.rating} <b class="delta ${cls}">${d >= 0 ? '+' : ''}${d}</b></p>`;
  }

  function reviewHTML(state, cfg) {
    const entries = state.coach.filter(e => e.side === cfg.side);
    const counts = {};
    SYM_ORDER.forEach(s => counts[s] = 0);
    entries.forEach(e => { if (e.symbol) counts[e.symbol]++; });
    const acc = entries.length
      ? Math.round(entries.reduce((a, e) => a + e.acc, 0) / entries.length)
      : 0;
    const rows = SYM_ORDER.map(s =>
      `<tr><td>${SYM[s].text} ${SYM[s].name}</td><td>${counts[s]}</td></tr>`).join('');
    return `<p class="note">Your accuracy: <b>${acc}%</b></p><table class="review">${rows}</table>`;
  }

  /* ---------------- right-click draw arrows (chess.com style) ---------------- */

  let arrowGroup = null;
  let previewLine = null;

  function initArrows() {
    arrowGroup = document.getElementById('arrowGroup');
  }

  function makeArrowLine(from, to) {
    const x1 = from[1] + 0.5, y1 = from[0] + 0.5;
    const x2 = to[1] + 0.5, y2 = to[0] + 0.5;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2 - ux * 0.34);
    line.setAttribute('y2', y2 - uy * 0.34);
    line.setAttribute('marker-end', 'url(#ah)');
    return line;
  }

  function addArrow(from, to) {
    if (!arrowGroup) return;
    while (arrowGroup.children.length >= 12) arrowGroup.removeChild(arrowGroup.firstChild);
    arrowGroup.appendChild(makeArrowLine(from, to));
  }

  function previewArrow(from, to) {
    if (!arrowGroup) return;
    if (previewLine) previewLine.remove();
    previewLine = makeArrowLine(from, to);
    previewLine.setAttribute('opacity', '0.45');
    arrowGroup.appendChild(previewLine);
  }

  function commitArrow(from, to) {
    if (previewLine) { previewLine.remove(); previewLine = null; }
    addArrow(from, to);
  }

  function clearArrows() {
    if (previewLine) { previewLine.remove(); previewLine = null; }
    if (arrowGroup) arrowGroup.innerHTML = '';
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

  /* ---------------- master render ---------------- */

  function render(state, ctx) {
    renderBoard(state, ctx);
    renderPieces(state, ctx);
    renderSide(state, ctx);
    renderOverlay(state, ctx);
    els.status.textContent = ctx.status || '';
  }

  return {
    init, render, tileFromPoint, placeTile: setPos, SYM, SYM_ORDER,
    addArrow, previewArrow, commitArrow, clearArrows, customSelect, toast
  };
})();
