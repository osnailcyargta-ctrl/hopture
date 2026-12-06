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

  const $ = id => document.getElementById(id);

  const boardEl = $('board');

  let cfg = { mode: 'bot', side: 'w', level: 'medium' };
  let state = null;
  let history = [];            // { snap, logLen } snapshots for undo
  let moveLog = [];            // [{ side, text }]
  let selected = null;         // [r, c] of selected piece
  let aiThinking = false;
  let gameId = 0;
  let endSoundFor = -1;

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
    topName: $('topName'),
    topRating: $('topRating'),
    topChips: $('topChips'),
    topMat: $('topMat'),
    thinking: $('thinking'),
    bottomName: $('bottomName'),
    bottomRating: $('bottomRating'),
    bottomChips: $('bottomChips'),
    bottomMat: $('bottomMat'),
    skipBtn: $('skipBtn'),
    undoBtn: $('undoBtn'),
    soundBtn: $('soundBtn'),
    navSoundBtn: $('navSoundBtn'),
    status: $('status'),
    difficulty: $('difficulty'),
    modeBtns: document.querySelectorAll('[data-mode]'),
    sideBtns: document.querySelectorAll('[data-side]')
  };

  UI.init(els);

  /* ---------------- helpers ---------------- */

  function isHumanTurn() {
    return cfg.mode === 'hotseat' || state.turn === cfg.side;
  }

  function canAct() {
    return !aiThinking && !state.winner && isHumanTurn();
  }

  function snapshot() {
    return { snap: E.cloneState(state), logLen: moveLog.length };
  }

  function moveText(m) {
    if (m.type === 'skip') return '-';
    let t = E.tileCode(m.from[0], m.from[1]) + ' -> ' + E.tileCode(m.to[0], m.to[1]);
    if (m.cap) t += ' x';
    if (m.bonus) t += ' -> ' + E.tileCode(m.bonus.to[0], m.bonus.to[1]);
    return t;
  }

  function logMove(m, side) {
    moveLog.push({ side, text: moveText(m) });
  }

  function playMoveSound(m) {
    if (m.type === 'skip') return;
    if (m.cap) Sfx.sfx('capture');
    else if (m.type === 'bonus' || m.bonus) Sfx.sfx('bonus');
    else if (m.type === 'hop') Sfx.sfx('hop');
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
      msg = 'Bonus step available - pick a glowing green tile, or skip.';
    } else if (aiThinking) {
      msg = 'Hopture Bot is thinking...';
    } else if (cfg.mode === 'hotseat') {
      msg = selected ? 'Click a highlighted tile to move.'
                     : `${state.turn === 'w' ? 'White' : 'Black'} to move. Select a piece.`;
    } else if (isHumanTurn()) {
      msg = selected ? 'Click a highlighted tile, or pick another of your pieces.'
                     : 'Your turn. Select a piece.';
    } else {
      msg = 'Hopture Bot to move.';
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
      showConfetti: !!(state.winner && state.winner !== 'draw' && won && endSoundFor === gameId),
      status: statusText()
    });
  }

  /* ---------------- flow ---------------- */

  function onCellClick(r, c) {
    if (!canAct()) return;

    if (state.pending) {
      const legal = E.genMoves(state, state.turn);
      const m = legal.find(mv => E.same(mv.to, [r, c]));   // bonus target, or the landed piece = skip
      if (m) humanMove(m);
      return;
    }

    const v = state.board[r][c];
    if (v === state.turn) {
      const deselect = selected && E.same(selected, [r, c]);
      selected = deselect ? null : [r, c];
      if (!deselect) Sfx.sfx('select');
      render();
      return;
    }

    if (selected) {
      const legal = E.genMoves(state, state.turn);
      const m = legal.find(mv => E.same(mv.from, selected) && E.same(mv.to, [r, c]));
      if (m) {
        humanMove(m);
        return;
      }
    }
    selected = null;
    render();
  }

  function humanMove(m) {
    const side = state.turn;
    const coachOn = cfg.mode === 'coach';
    const humanMoveNo = moveLog.filter(x => x.side === side).length;
    const info = (coachOn && m.type !== 'skip' && m.type !== 'bonus')
      ? AI.analyzeMove(state, m, humanMoveNo)
      : null;

    history.push(snapshot());
    playMoveSound(m);
    logMove(m, side);
    if (m.cap) m.capColor = state.board[m.cap[0]][m.cap[1]];
    state = E.normalize(E.applyMove(state, m));
    selected = null;

    if (info) {
      state.coach.push({ ...info, side, tile: m.to });
      Coach.afterHuman(state, side, info);
    } else if (coachOn) {
      if (m.type === 'bonus') Coach.plainBonus();
      else Coach.plainNext(state, side);
    }
    afterChange(m);
  }

  function afterChange(animMove) {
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
      render();
      const id = gameId;
      setTimeout(() => {
        if (id !== gameId) return;
        const aiColor = state.turn;
        const m = AI.chooseAIMove(state, cfg.level, aiColor);
        aiThinking = false;
        if (!m) return;
        playMoveSound(m);
        logMove(m, aiColor);
        if (m.cap) m.capColor = state.board[m.cap[0]][m.cap[1]];
        state = E.normalize(E.applyMove(state, m));
        if (cfg.mode === 'coach') Coach.afterAI(state, cfg.side, m);
        afterChange(m);
      }, 380);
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
    state = E.normalize(E.initialState());
    if (cfg.mode === 'coach') Coach.intro();
    render();
    Sfx.sfx('start');
  }

  /* ---------------- state snapshot (debug copy) ---------------- */

  function stateSnapshot() {
    const white = [], black = [], boardText = [];
    for (let r = 0; r < E.ROWS; r++) {
      let line = '';
      for (let c = 0; c < E.COLS; c++) {
        const v = state.board[r][c];
        if (v === 'w') { white.push(E.tileCode(r, c)); line += 'W'; }
        else if (v === 'b') { black.push(E.tileCode(r, c)); line += 'B'; }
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
      winner: state.winner,
      lastMove: state.last ? { from: E.tileCode(...state.last.from), to: E.tileCode(...state.last.to) } : null,
      turnsWithoutCapture: state.stall,
      stallLimit: E.RULES.stallLimit,
      captured: { whiteLost: state.lost.w, blackLost: state.lost.b },
      specialTiles: { white: E.tileCode(...E.RULES.special.w.tile), black: E.tileCode(...E.RULES.special.b.tile) },
      white,
      black,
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

  boardEl.addEventListener('click', e => {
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

  els.modeBtns.forEach(b =>
    b.addEventListener('click', () => { if (cfg.mode !== b.dataset.mode) { cfg.mode = b.dataset.mode; restart(); } }));
  els.sideBtns.forEach(b =>
    b.addEventListener('click', () => { if (cfg.side !== b.dataset.side) { cfg.side = b.dataset.side; restart(); } }));
  els.difficulty.addEventListener('change', e => { cfg.level = e.target.value; render(); });

  const toggleSound = () => { Sfx.toggle(); render(); };
  els.soundBtn.addEventListener('click', toggleSound);
  els.navSoundBtn.addEventListener('click', toggleSound);

  els.undoBtn.addEventListener('click', undo);
  $('restartBtn').addEventListener('click', restart);
  $('againBtn').addEventListener('click', restart);
  $('copyBtn').addEventListener('click', copyState);
  $('endUndoBtn').addEventListener('click', undo);

  els.skipBtn.addEventListener('click', () => {
    if (!canAct()) return;
    const sk = E.genMoves(state, state.turn).find(m => m.type === 'skip');
    if (sk) humanMove(sk);
  });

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
