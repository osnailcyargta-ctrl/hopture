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

  function init(refs) { els = refs; }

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
    const targets = sel ? ctx.legal.filter(m => same(m.from, sel) && m.type !== 'skip') : [];
    const movableKeys = new Set(ctx.legal.map(m => tkey(m.from)));
    const targetKeys = new Set(targets.map(m => tkey(m.to)));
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
          // pirate battle zones: two ship decks joined by the bridge crossing
          const isBridge = RULES.bridgeTiles.some(([a, b]) => a === r && b === c);
          if (isBridge) cell.classList.add('bridge');
          else {
            cell.classList.add(c <= 4 ? 'zone-w' : 'zone-b');
          }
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

    // fx layer: move dots, capture rings, shot reticles, push arrows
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
      const el = document.createElement('div');
      el.className = (m.cap ? 'ring' : 'dot') + (m.type === 'bonus' ? ' bonus' : '');
      el.style.width = `calc(100%/${COLS})`;
      el.style.height = `calc(100%/${ROWS})`;
      setPos(el, m.to[0], m.to[1]);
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
        p.className = 'piece ' + (cn
          ? `cannon ${v.col}${v.shot ? ' spent' : ''}${(v.armed && !v.moved && E.onCannonSpot(r, c)) ? ' armed' : ''}`
          : v);
        p.dataset.k = r * COLS + c;
        setPos(p, r, c);
        const body = document.createElement('div');
        body.className = 'piece-body';
        if (cn) {
          const tube = document.createElement('div');
          tube.className = 'tube';
          body.appendChild(tube);
          const wheel = document.createElement('div');
          wheel.className = 'wheel';
          body.appendChild(wheel);
        }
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
      } else if (m.type === 'shot') {
        spawnShotFx(m);
        spawnCaptureFx(m);
      } else {
        animateMove(m);
        if (m.cap) spawnCaptureFx(m);
        spawnSparkle(state, m);
      }
    }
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

  // muzzle flash + grey shock ring at the cannon when it fires
  function spawnShotFx(m) {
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
  }

  // captured piece: ghost that pops & fades, plus an expanding red ring
  function spawnCaptureFx(m) {
    const [r, c] = m.cap;
    const ghost = document.createElement('div');
    ghost.className = 'piece captured ' + (m.capColor || 'b');
    ghost.style.width = `calc(100%/${COLS})`;
    ghost.style.height = `calc(100%/${ROWS})`;
    setPos(ghost, r, c);
    ghost.appendChild(Object.assign(document.createElement('div'), { className: 'piece-body' }));
    els.pieces.appendChild(ghost);
    setTimeout(() => ghost.remove(), 400);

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
    els.stall.textContent = `${state.stall}/${RULES.stallLimit}`;

    // mode / side buttons
    els.modeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === cfg.mode));
    els.sideBtns.forEach(b => {
      b.classList.toggle('active', b.dataset.side === cfg.side);
      b.disabled = cfg.mode === 'hotseat';
    });
    els.difficulty.disabled = cfg.mode === 'hotseat';

    // controls
    els.undoBtn.disabled = ctx.aiThinking || ctx.historyLen === 0;
    syncSound(ctx.soundOn);

    renderPlayers(state, ctx);
    renderMoveList(ctx.moveLog);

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
    const bottomSide = cfg.mode === 'hotseat' ? 'w' : cfg.side;
    const topSide = E.opp(bottomSide);

    const nameFor = side => {
      if (cfg.mode === 'hotseat') return side === 'w' ? 'White' : 'Black';
      return side === cfg.side ? 'You' : (cfg.mode === 'coach' ? 'Arka' : 'Hopture Bot');
    };
    const ratingFor = side =>
      (cfg.mode !== 'hotseat' && side !== cfg.side) ? E.LEVELS[cfg.level].rating : null;

    // in coach mode the top opponent is Arka: swap the logo for his CSS avatar
    els.cardTop.classList.toggle('arka-side', cfg.mode === 'coach');

    setPlayer(els.topName, els.topRating, els.topChips, els.topMat, state, topSide, nameFor(topSide), ratingFor(topSide));
    setPlayer(els.bottomName, els.bottomRating, els.bottomChips, els.bottomMat, state, bottomSide, nameFor(bottomSide), ratingFor(bottomSide));

    els.thinking.classList.toggle('on', ctx.aiThinking && cfg.mode !== 'hotseat');
  }

  function setPlayer(nameEl, ratingEl, chipsEl, matEl, state, side, name, rating) {
    nameEl.textContent = name;
    if (rating != null) {
      ratingEl.textContent = rating;
      ratingEl.style.display = '';
    } else {
      ratingEl.style.display = 'none';
    }
    // chips of the enemy pieces this side captured
    const captured = state.lost[E.opp(side)];
    chipsEl.innerHTML = '';
    if (captured === 0) {
      chipsEl.textContent = '-';
    } else {
      for (let i = 0; i < captured; i++) {
        const chip = document.createElement('span');
        chip.className = 'chip ' + E.opp(side);
        chipsEl.appendChild(chip);
      }
    }
    const diff = captured - state.lost[side];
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
      els.endText.innerHTML = `<p class="note">${state.note || 'Draw.'}</p>`;
      els.endUndo.style.display = 'none';
    } else {
      const won = ctx.cfg.mode === 'hotseat' ? true : state.winner === ctx.cfg.side;
      card.classList.add(won ? 'win' : 'lose');
      els.endTitle.textContent = ctx.cfg.mode === 'hotseat'
        ? (state.winner === 'w' ? 'White wins' : 'Black wins')
        : (won ? 'Victory' : 'Defeat');
      const loser = E.opp(state.winner) === 'w' ? 'White' : 'Black';
      els.endText.innerHTML = `<p class="note">All ${loser} pieces are eliminated.</p>` +
        (ctx.cfg.mode === 'coach' ? reviewHTML(state, ctx.cfg) : '');
      els.endUndo.style.display =
        (!won && ctx.cfg.mode !== 'hotseat' && ctx.historyLen > 0) ? '' : 'none';
    }
    if (ctx.showConfetti) confetti(els.frame, ctx.gameId);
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

  /* ---------------- master render ---------------- */

  function render(state, ctx) {
    renderBoard(state, ctx);
    renderPieces(state, ctx);
    renderSide(state, ctx);
    renderOverlay(state, ctx);
    els.status.textContent = ctx.status || '';
  }

  return { init, render, tileFromPoint, placeTile: setPos, SYM, SYM_ORDER };
})();
