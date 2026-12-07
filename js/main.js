/* =========================================================================
   Hopture main — game flow, config, input handling. Wires engine, AI,
   coach, sound and UI together.
   ========================================================================= */
(function () {
  "use strict";

  const E = window.HoptureEngine;
  const AI = window.HoptureAI;
  const Coach = window.HoptureCoach;
  const Sfx = window.HoptureSound;
  const UI = window.HoptureUI;
  const Elo = window.HoptureElo;

  const $ = id => document.getElementById(id);

  const boardEl = $('board');

  let cfg = { mode: 'bot', side: 'w', level: 'medium', coachId: 'arka' };
  let state = null;
  let history = [];            // { snap, logLen } snapshots for undo
  let moveLog = [];            // [{ side, text }]
  let selected = null;         // [r, c] of selected piece
  let aiThinking = false;
  let gameId = 0;
  let endSoundFor = -1;
  let eloFor = -1;             // gameId the Elo result was applied for
  let eloResult = null;        // { delta, rating } shown in the end overlay

  /* ---------------- element refs ---------------- */

  const els = {
    board: boardEl,
    cells: $('cells'),
    pieces: $('pieces'),
    fx: $('fx'),
    frame: $('boardFrame'),
    overlay: $('overlay'),
    ovCard: $('ovCard'),
    endTitle: $('endTitle'),
    endText: $('endText'),
    endUndo: $('endUndoBtn'),
    evalFill: $('evalFill'),
    evalText: $('evalText'),
    wLeft: $('wLeft'),
    bLeft: $('bLeft'),
    capCount: $('capCount'),
    stall: $('stall'),
    moveList: $('moveList'),
    coachCard: $('coachCard'),
    coachLogCard: $('coachLogCard'),
    coachText: $('coachText'),
    coachLog: $('coachLog'),
    cardTop: $('cardTop'),
    topName: $('topName'),
    topChips: $('topChips'),
    topMat: $('topMat'),
    thinking: $('thinking'),
    bottomName: $('bottomName'),
    bottomChips: $('bottomChips'),
    bottomMat: $('bottomMat'),
    undoBtn: $('undoBtn'),
    soundBtn: $('soundBtn'),
    navSoundBtn: $('navSoundBtn'),
    status: $('status'),
    difficulty: $('difficulty'),
    coachName: $('coachName'),
    coachElo: $('coachElo'),
    topElo: $('topElo'),
    bottomElo: $('bottomElo'),
    coachPickCard: $('coachPickCard'),
    coachBtns: document.querySelectorAll('[data-coach]'),
    eloRating: $('eloRating'),
    eloRecord: $('eloRecord'),
    eloPeak: $('eloPeak'),
    modeBtns: document.querySelectorAll('[data-mode]'),
    sideBtns: document.querySelectorAll('[data-side]')
  };

  UI.init(els);

  /* ---------------- helpers ---------------- */

  // In coach mode the bot opponent is the selected coach.
  const botName = () => (cfg.mode === 'coach' ? Coach.getCoach().name : 'Hopture Bot');

  // Opponent Elo for rated games. Everything is scaled from 100 upward:
  // the player starts at 100 and the bots sit just above that.
  const BOT_ELO = { easy: 100, medium: 250, hard: 500 };
  function botElo() {
    if (cfg.mode === 'hotseat') return null;
    return cfg.mode === 'coach' ? Coach.getCoach().elo : (BOT_ELO[cfg.level] || 250);
  }
  function aiLevel() { return cfg.mode === 'coach' ? Coach.getCoach().level : cfg.level; }
  function aiCustom() { return cfg.mode === 'coach' ? Coach.getCoach().custom : null; }

  function isHumanTurn() {
    return cfg.mode === 'hotseat' || state.turn === cfg.side;
  }

  // own crew piece OR own cannon (cannons are objects on the board)
  function isOwn(v, color) {
    return v === color || (E.isCannon(v) && v.col === color);
  }

  function pieceAt(r, c) {
    return (r >= 0 && r < E.ROWS && c >= 0 && c < E.COLS) ? state.board[r][c] : null;
  }

  function canAct() {
    return !aiThinking && !state.winner && isHumanTurn();
  }

  function snapshot() {
    return { snap: E.cloneState(state), logLen: moveLog.length };
  }

  function moveText(m) {
    if (m.type === 'shot') {
      return E.tileCode(m.from[0], m.from[1]) + ' fires ' +
             E.tileCode(m.cap[0], m.cap[1]) + ' x';
    }
    if (m.type === 'skip') return 'pass';
    if (m.type === 'push') {
      return E.tileCode(m.cannon.from[0], m.cannon.from[1]) + ' >> ' +
             E.tileCode(m.cannon.to[0], m.cannon.to[1]) + ' push';
    }
    let t = E.tileCode(m.from[0], m.from[1]) + ' -> ' + E.tileCode(m.to[0], m.to[1]);
    if (m.cap) t += ' x';
    if (m.type === 'cbonus') t += ' bonus';
    if (m.bonus) t += ' -> ' + E.tileCode(m.bonus.to[0], m.bonus.to[1]);
    return t;
  }

  function logMove(m, side, symbol) {
    moveLog.push({ side, text: moveText(m), symbol: symbol || null });
  }

  function playMoveSound(m) {
    if (m.type === 'shot') { Sfx.sfx('shot'); return; }
    if (m.type === 'push') { Sfx.sfx('push'); return; }
    if (m.cap) Sfx.sfx('capture');
    else if (m.type === 'bonus' || m.bonus) Sfx.sfx('bonus');
    else if (m.type === 'hop' || m.type === 'hop2' || m.type === 'shop' ||
             m.type === 'cmove' || m.type === 'cbonus') Sfx.sfx('hop');
    else Sfx.sfx('move');
  }

  function playEndSound() {
    if (state.winner === 'draw') Sfx.sfx('draw');
    else if (cfg.mode === 'hotseat') Sfx.sfx('win');
    else Sfx.sfx(state.winner === cfg.side ? 'win' : 'lose');
  }

  function statusText() {
    let msg;
    if (state.winner) return state.note || '';
    if (state.pending && canAct()) {
      const pv = pieceAt(state.pending[0], state.pending[1]);
      msg = E.isCannon(pv)
        ? 'Cannon bonus step - it moves one tile straight left or down (Black: right or up). Click that tile.'
        : 'Bonus step is mandatory - pick a glowing green tile.';
    } else if (state.hop && canAct()) {
      msg = 'Your turn.';              // the secret bonus hop stays hidden
    } else if (selected && isOwn(pieceAt(selected[0], selected[1]), state.turn) &&
               E.isCannon(pieceAt(selected[0], selected[1]))) {
      msg = 'Cannon selected - no highlights. To fire, drag it onto the exact tile the target stands on; dropping it anywhere else never fires. It moves by itself only on the bridge or a hatched tile; anywhere else it must be pushed.';
    } else if (aiThinking) {
      msg = botName() + ' is thinking...';
    } else if (cfg.mode === 'hotseat') {
      msg = selected ? 'Click a highlighted tile to move.'
                     : `${state.turn === 'w' ? 'White' : 'Black'} to move. Select a piece.`;
    } else if (isHumanTurn()) {
      msg = selected ? 'Click a highlighted tile, or pick another of your pieces.'
                     : 'Your turn. Select a piece.';
    } else {
      msg = botName() + ' to move.';
    }
    if (state.note && !state.winner) msg = state.note + ' ' + msg;
    return msg;
  }

  /* ---------------- render ---------------- */

  function render(animMove) {
    const legal = (!state.winner && isHumanTurn()) ? E.genMoves(state, state.turn) : [];
    const won = cfg.mode === 'hotseat' ? true : state.winner === cfg.side;
    UI.render(state, {
      legal,
      selected,
      canAct: canAct(),
      cfg,
      anim: animMove ? { move: animMove } : null,
      coachMsg: Coach.getMsg(),
      moveLog,
      aiThinking,
      historyLen: history.length,
      soundOn: Sfx.isEnabled(),
      gameId,
      elo: Elo.load(),
      eloResult,
      botElo: botElo(),
      showConfetti: !!(state.winner && state.winner !== 'draw' && won && endSoundFor === gameId),
      status: statusText()
    });
  }

  // light render while the AI thinks: indicator + status only, so the last
  // move's animation and VFX keep playing instead of being wiped
  function renderLight() {
    els.thinking.classList.toggle('on', aiThinking && cfg.mode !== 'hotseat');
    els.status.textContent = statusText();
  }

  /* ---------------- flow ---------------- */

  function onCellClick(r, c) {
    if (!canAct()) return;

    if (state.pending) {
      const legal = E.genMoves(state, state.turn);
      const m = legal.find(mv => E.same(mv.to, [r, c]));   // a glowing bonus target
      if (m) humanMove(m);
      return;
    }

    // Secret bonus-hop window: dropping/clicking on the hop tile plays it
    // silently, clicking the piece itself is a no-op, and anything else
    // declines the hop and passes the turn.
    if (state.hop) {
      const legal = E.genMoves(state, state.turn);
      const shop = legal.find(mv => mv.type === 'shop' && E.same(mv.to, [r, c]));
      if (shop) { humanMove(shop); return; }
      if (E.same(state.hop, [r, c])) return;
      const skip = legal.find(mv => mv.type === 'skip');
      if (skip) humanMove(skip);
      return;
    }

    const v = pieceAt(r, c);

    // clicking the selected piece again deselects it
    if (selected && E.same(selected, [r, c])) {
      selected = null;
      render();
      return;
    }

    // with a piece selected, any move aiming at this tile wins first - that
    // covers captures, cannon shots (the target may be YOUR own piece) and
    // pushes onto your own cannon or the golden arrow tile
    if (selected) {
      const legal = E.genMoves(state, state.turn);
      const mine = legal.filter(mv => E.same(mv.from, selected));
      // cannon shots are drag-only: clicking the target never fires
      let m = mine.find(mv => mv.type !== 'shot' && E.same(mv.to, [r, c]));
      if (!m) m = mine.find(mv => mv.cap && mv.type !== 'shot' && E.same(mv.cap, [r, c]));
      if (!m) m = mine.find(mv => mv.type === 'push' && mv.cannon && E.same(mv.cannon.to, [r, c]));
      if (m) {
        humanMove(m);
        return;
      }
    }

    if (isOwn(v, state.turn)) {
      selected = [r, c];
      Sfx.sfx('select');
      render();
      return;
    }

    selected = null;
    render();
  }

  function humanMove(m) {
    const side = state.turn;
    const coachOn = cfg.mode === 'coach';
    const noGrade = m.type === 'bonus' || m.type === 'cbonus' ||
                    m.type === 'skip' || m.type === 'shop';
    const info = (coachOn && !noGrade) ? AI.analyzeMove(state, m) : null;
    const predicted = coachOn && !noGrade ? Coach.checkPrediction(m) : false;

    history.push(snapshot());
    playMoveSound(m);
    logMove(m, side, info ? info.symbol : null);
    if (m.cap) m.capColor = state.board[m.cap[0]][m.cap[1]];
    state = E.normalize(E.applyMove(state, m));
    selected = null;

    if (info) {
      state.coach.push({ ...info, side, tile: m.to });
      Coach.afterHuman(state, side, info, predicted);
    } else if (coachOn) {
      Coach.plainBonus();
    }
    afterChange(m);
  }

  function afterChange(animMove) {
    // rated result: applies once per game (draws count as half)
    if (state.winner && eloFor !== gameId && cfg.mode !== 'hotseat') {
      eloFor = gameId;
      const score = state.winner === 'draw' ? 0.5 : (state.winner === cfg.side ? 1 : 0);
      eloResult = Elo.applyResult(botElo(), score);
    }
    render(animMove);
    if (state.winner) {
      if (endSoundFor !== gameId) {
        endSoundFor = gameId;
        playEndSound();
      }
      return;
    }
    if (!isHumanTurn()) {
      aiThinking = true;
      renderLight();
      const id = gameId;
      const delay = cfg.mode === 'coach' ? Coach.getCoach().think : 380;
      setTimeout(() => {
        if (id !== gameId) return;
        const aiColor = state.turn;
        const m = AI.chooseAIMove(state, aiLevel(), aiColor, aiCustom());
        aiThinking = false;
        if (!m) return;
        // classify the bot's own move too when the coach is watching
        const info = (cfg.mode === 'coach' && m.type !== 'bonus')
          ? AI.analyzeMove(state, m) : null;
        playMoveSound(m);
        logMove(m, aiColor, info ? info.symbol : null);
        if (m.cap) m.capColor = state.board[m.cap[0]][m.cap[1]];
        state = E.normalize(E.applyMove(state, m));
        if (info) state.coach.push({ ...info, side: aiColor, tile: m.to });
        if (cfg.mode === 'coach') {
          Coach.afterAI(state, cfg.side, m);
          // Archangle calls his shot: predict your next move and announce it
          if (Coach.getCoach().morse && !state.winner) {
            const pred = AI.predictMove(state, cfg.side, 2);
            if (pred) {
              Coach.setPrediction({ from: pred.from, to: pred.to });
              Coach.announcePrediction(
                E.tileCode(pred.from[0], pred.from[1]) + ' ' + E.tileCode(pred.to[0], pred.to[1]));
            }
          } else {
            Coach.clearPrediction();
          }
        }
        afterChange(m);
      }, delay);
    }
  }

  function undo() {
    if (aiThinking || history.length === 0) return;
    const h = history.pop();
    state = h.snap;
    moveLog.length = h.logLen;
    selected = null;
    endSoundFor = -1;
    if (cfg.mode === 'coach') Coach.undoLine();
    render();
  }

  function restart() {
    gameId++;
    history = [];
    moveLog = [];
    selected = null;
    aiThinking = false;
    endSoundFor = -1;
    eloResult = null;
    UI.clearArrows();
    state = E.normalize(E.initialState());
    if (cfg.mode === 'coach') Coach.intro(cfg.side);
    // hand the turn over to the bot when needed (e.g. when the player is black)
    afterChange(null);
    Sfx.sfx('start');
  }

  /* ---------------- state snapshot (debug copy) ---------------- */

  function stateSnapshot() {
    const white = [], black = [], cannons = [], boardText = [];
    for (let r = 0; r < E.ROWS; r++) {
      let line = '';
      for (let c = 0; c < E.COLS; c++) {
        const v = state.board[r][c];
        if (v === 'w') { white.push(E.tileCode(r, c)); line += 'W'; }
        else if (v === 'b') { black.push(E.tileCode(r, c)); line += 'B'; }
        else if (E.isCannon(v)) {
          cannons.push({ side: v.col, tile: E.tileCode(r, c),
                         canShoot: !v.shot, armed: E.onCannonSpot(r, c) });
          line += v.col === 'w' ? 'C' : 'K';
        }
        else line += E.PLAY[r][c] ? '.' : ' ';
      }
      boardText.push(line);
    }
    return {
      game: 'Hopture',
      mode: cfg.mode,
      humanSide: cfg.mode === 'hotseat' ? null : (cfg.side === 'w' ? 'white' : 'black'),
      aiDifficulty: cfg.mode === 'hotseat' ? null : cfg.level,
      turn: state.turn === 'w' ? 'white' : 'black',
      pendingBonusFrom: state.pending ? E.tileCode(state.pending[0], state.pending[1]) : null,
      pendingIsCannon: !!(state.pending && E.isCannon(state.board[state.pending[0]][state.pending[1]])),
      secretHopFrom: state.hop ? E.tileCode(state.hop[0], state.hop[1]) : null,
      winner: state.winner,
      lastMove: state.last ? { from: E.tileCode(...state.last.from), to: E.tileCode(...state.last.to) } : null,
      turnsWithoutCapture: state.stall,
      stallLimit: E.RULES.stallLimit,
      captured: {
        whiteLost: state.kills.w.filter(v => v === 'w').length + state.kills.b.filter(v => v === 'w').length,
        blackLost: state.kills.w.filter(v => v === 'b').length + state.kills.b.filter(v => v === 'b').length
      },
      specialTiles: { white: E.tileCode(...E.RULES.special.w.tile), black: E.tileCode(...E.RULES.special.b.tile) },
      cannonSpots: E.RULES.cannonSpots.map(t => E.tileCode(t[0], t[1])),
      white, black, cannons,
      boardText
    };
  }

  async function copyState() {
    const text = JSON.stringify(stateSnapshot(), null, 2);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
    }
    const copyBtn = $('copyBtn');
    copyBtn.textContent = ok ? 'Copied!' : 'Copy failed';
    setTimeout(() => { copyBtn.textContent = 'Copy state'; }, 1500);
  }

  /* ---------------- events ---------------- */

  let suppressClick = false;   // swallow the synthetic click after a drag
  let drag = null;             // active drag session

  boardEl.addEventListener('click', e => {
    if (suppressClick) return;
    // The pieces layer sits above the cells, so a click can land on a piece
    // element instead of a cell — translate the piece key back to its tile.
    const piece = e.target.closest('.piece[data-k]');
    if (piece) {
      const k = +piece.dataset.k;
      onCellClick(Math.floor(k / E.COLS), k % E.COLS);
      return;
    }
    const cell = e.target.closest('.cell[data-r]');
    if (cell) onCellClick(+cell.dataset.r, +cell.dataset.c);
  });

  /* ----- drag & drop, chess.com style ----- */

  function clearCellHov() {
    const h = boardEl.querySelector('.cell.hov');
    if (h) h.classList.remove('hov');
  }

  function showDragHints(from, legal) {
    const cell = boardEl.querySelector(`.cell[data-r="${from[0]}"][data-c="${from[1]}"]`);
    if (cell) cell.classList.add('sel');
    // no circle guides whenever a cannon is involved, and the secret hop
    // never shows hints either
    const cnDrag = E.isCannon(pieceAt(from[0], from[1]));
    for (const m of legal) {
      if (cnDrag || m.type === 'push' || m.type === 'shot' ||
          m.type === 'shop' || m.type === 'skip') continue;
      const d = document.createElement('div');
      d.className = (m.cap ? 'ring' : 'dot')
        + (m.type === 'shot' ? ' shot' : '')
        + ((m.type === 'bonus' || m.type === 'cbonus') ? ' bonus' : '');
      d.style.width = `calc(100%/${E.COLS})`;
      d.style.height = `calc(100%/${E.ROWS})`;
      d.classList.add('draghint');
      const pos = m.type === 'shot' ? m.cap : m.to;
      UI.placeTile(d, pos[0], pos[1]);
      els.fx.appendChild(d);
    }
  }

  function clearDragHints(from) {
    els.fx.querySelectorAll('.draghint').forEach(d => d.remove());
    const cell = boardEl.querySelector(`.cell[data-r="${from[0]}"][data-c="${from[1]}"]`);
    if (cell && !(selected && E.same(selected, from))) cell.classList.remove('sel');
  }

  function snapBack(el, from) {
    el.style.transition = 'transform .2s cubic-bezier(.25,.7,.3,1)';
    UI.placeTile(el, from[0], from[1]);
    setTimeout(() => { el.style.transition = ''; }, 220);
  }

  boardEl.addEventListener('pointerdown', e => {
    if (drag || !canAct()) return;
    if (e.button !== 0) return;      // right button is for drawing arrows
    const piece = e.target.closest('.piece[data-k]');
    if (!piece) return;
    const k = +piece.dataset.k;
    const from = [Math.floor(k / E.COLS), k % E.COLS];
    if (!isOwn(pieceAt(from[0], from[1]), state.turn)) return;
    const legal = E.genMoves(state, state.turn)
      .filter(m => E.same(m.from, from) && m.type !== 'skip');
    if (!legal.length) return;
    e.preventDefault();
    drag = { el: piece, from, legal, moved: false,
             startX: e.clientX, startY: e.clientY };
    piece.classList.add('dragging');
    document.body.classList.add('dragging-piece');
    showDragHints(from, legal);
  });

  window.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return;
    drag.moved = true;
    const rect = els.board.getBoundingClientRect();
    const w = rect.width / E.COLS, h = rect.height / E.ROWS;
    drag.el.style.transform =
      `translate(${e.clientX - rect.left - w / 2}px, ${e.clientY - rect.top - h / 2}px)`;
    const t = UI.tileFromPoint(e.clientX, e.clientY);
    const valid = t && drag.legal.some(m => E.same(m.to, t) ||
                  (m.cap && E.same(m.cap, t)) ||
                  (m.type === 'push' && m.cannon && E.same(m.cannon.to, t)));
    clearCellHov();
    if (valid) {
      const cell = boardEl.querySelector(`.cell[data-r="${t[0]}"][data-c="${t[1]}"]`);
      if (cell) cell.classList.add('hov');
    }
  });

  function endDrag(e, cancelled) {
    const d = drag;
    drag = null;
    if (!d) return;
    d.el.classList.remove('dragging');
    document.body.classList.remove('dragging-piece');
    clearCellHov();
    clearDragHints(d.from);

    // a press without movement = plain click (select / deselect the piece)
    if (!d.moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 350);
      onCellClick(d.from[0], d.from[1]);
      return;
    }
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);

    const t = cancelled ? null : UI.tileFromPoint(e.clientX, e.clientY);
    if (t) {
      // firing is drag-only and exact: the drop has to land on the tile the
      // target piece stands on. Dropping it backward, upward, short, or on
      // the cannon itself never fires - the cannon just snaps back.
      const shot = d.legal.find(m => m.type === 'shot' && E.same(m.cap, t));
      if (shot) { humanMove(shot); return; }
      // dropping onto another capturable piece counts as that capture
      const capMove = d.legal.find(m => m.cap && E.same(m.cap, t));
      if (capMove) { humanMove(capMove); return; }
      let m = d.legal.find(mv => mv.type !== 'shot' && E.same(mv.to, t));
      if (!m) m = d.legal.find(mv => mv.type === 'push' && mv.cannon && E.same(mv.cannon.to, t));
      if (m) { humanMove(m); return; }
      // dropped on another own piece -> switch selection
      if (isOwn(pieceAt(t[0], t[1]), state.turn)) { onCellClick(t[0], t[1]); return; }
    }
    snapBack(d.el, d.from);
  }

  window.addEventListener('pointerup', e => endDrag(e, false));
  window.addEventListener('pointercancel', e => endDrag(e, true));

  /* ----- right-click drag arrows, chess.com style ----- */

  let arrowDrag = null;

  boardEl.addEventListener('contextmenu', e => e.preventDefault());

  boardEl.addEventListener('pointerdown', e => {
    if (e.button !== 2) return;
    const t = UI.tileFromPoint(e.clientX, e.clientY);
    if (!t) return;
    e.preventDefault();
    arrowDrag = { from: t };
  });

  window.addEventListener('pointermove', e => {
    if (!arrowDrag || !(e.buttons & 2)) return;
    const t = UI.tileFromPoint(e.clientX, e.clientY);
    if (t) UI.previewArrow(arrowDrag.from, t);
  });

  window.addEventListener('pointerup', e => {
    if (!arrowDrag) return;
    const d = arrowDrag;
    arrowDrag = null;
    const t = UI.tileFromPoint(e.clientX, e.clientY);
    if (!t || E.same(d.from, t)) UI.clearArrows();   // plain right-click clears all
    else UI.commitArrow(d.from, t);
  });

  window.addEventListener('pointercancel', () => {
    if (arrowDrag) { arrowDrag = null; UI.clearArrows(); }
  });

  els.modeBtns.forEach(b =>
    b.addEventListener('click', () => { if (cfg.mode !== b.dataset.mode) { cfg.mode = b.dataset.mode; restart(); } }));
  els.sideBtns.forEach(b =>
    b.addEventListener('click', () => { if (cfg.side !== b.dataset.side) { cfg.side = b.dataset.side; restart(); } }));
  els.difficulty.addEventListener('change', e => { cfg.level = e.target.value; render(); });

  els.coachBtns.forEach(b =>
    b.addEventListener('click', () => {
      if (cfg.coachId !== b.dataset.coach) {
        cfg.coachId = b.dataset.coach;
        Coach.setCoach(cfg.coachId);
        restart();
      }
    }));

  $('eloResetBtn').addEventListener('click', () => {
    Elo.reset();
    eloResult = null;
    render();
  });

  const toggleSound = () => { Sfx.toggle(); render(); };
  els.soundBtn.addEventListener('click', toggleSound);
  els.navSoundBtn.addEventListener('click', toggleSound);

  els.undoBtn.addEventListener('click', undo);
  $('restartBtn').addEventListener('click', restart);
  $('againBtn').addEventListener('click', restart);
  $('copyBtn').addEventListener('click', copyState);
  $('endUndoBtn').addEventListener('click', undo);

  const rulesLink = document.getElementById('navRules');
  const rulesPanel = document.getElementById('rulesPanel');
  if (rulesLink && rulesPanel) {
    rulesLink.addEventListener('click', e => {
      e.preventDefault();
      rulesPanel.open = true;
      rulesPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  // preload the sound engine on the first user gesture (autoplay policy)
  document.addEventListener('pointerdown', () => Sfx.load(), { once: true });

  /* ---------------- boot ---------------- */

  restart();
})();
