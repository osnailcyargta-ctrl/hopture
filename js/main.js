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

  let cfg = { mode: 'bot', side: 'w', level: 'medium', coachId: 'arka', prevMode: 'bot',
              sandbox: { legal: true, illegal: true, noDraw: true, noEnd: true, deleteMode: false },
              bvb: { w: 400, b: 400, running: false } };
  let state = null;
  let history = [];            // { snap, logLen } snapshots for undo
  let moveLog = [];            // [{ side, text }]
  let selected = null;         // [r, c] of selected piece
  let aiThinking = false;
  let aiSeq = 0;               // generation counter: bumps on undo so a
                               // pending bot timer is discarded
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

  // Bot vs Bot: each side gets its own Elo, mapped onto search strength.
  function bvbOverride(color) {
    const raw = color === 'w' ? cfg.bvb.w : cfg.bvb.b;
    const elo = Math.max(100, Math.min(1000, Math.round(+raw || 400)));
    const depth = elo >= 600 ? 6 : elo >= 450 ? 5 : elo >= 300 ? 4 : elo >= 150 ? 3 : 2;
    const randomChance = elo < 180 ? 0.35 : elo < 280 ? 0.15 : elo < 400 ? 0.05 : 0;
    return { depth, randomChance, ms: 300 + depth * 180 };
  }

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
    if (cfg.mode === 'sandbox') return true;
    if (cfg.mode === 'bvb') return false;      // two bots, no human
    return cfg.mode === 'hotseat' || state.turn === cfg.side;
  }

  // own crew piece OR own cannon / custom piece (both are objects on the board)
  function isOwn(v, color) {
    return v === color || ((E.isCannon(v) || E.isCustom(v)) && v.col === color);
  }

  function pieceAt(r, c) {
    return (r >= 0 && r < E.ROWS && c >= 0 && c < E.COLS) ? state.board[r][c] : null;
  }

  function canAct() {
    if (cfg.mode === 'sandbox') return !state.winner;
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
    if (m.type === 'push') {
      return E.tileCode(m.cannon.from[0], m.cannon.from[1]) + ' >> ' +
             E.tileCode(m.cannon.to[0], m.cannon.to[1]) + ' push';
    }
    if (m.type === 'pull') {
      return E.tileCode(m.cannon.from[0], m.cannon.from[1]) + ' << ' +
             E.tileCode(m.cannon.to[0], m.cannon.to[1]) + ' pull';
    }
    if (m.type === 'skill') {
      const pv = pieceAt(m.from[0], m.from[1]);
      const def = (pv && window.HoptureCustom) ? window.HoptureCustom.get(pv.def) : null;
      const sk = (def && def.skills && def.skills[m.skill]) || null;
      let t = E.tileCode(m.from[0], m.from[1]) + ' ' + (sk ? sk.name : 'skill');
      if (m.spawn) t += ' spawns ' + E.tileCode(m.spawn[0], m.spawn[1]);
      if (m.cap) t += ' ' + E.tileCode(m.cap[0], m.cap[1]) + ' x';
      return t;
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
    if (m.type === 'push' || m.type === 'pull') { Sfx.sfx('push'); return; }
    if (m.type === 'skill') { Sfx.sfx(m.cap ? 'capture' : 'bonus'); return; }
    if (m.cap) Sfx.sfx('capture');
    else if (m.type === 'bonus' || m.bonus) Sfx.sfx('bonus');
    else if (m.type === 'hop' || m.type === 'hop2' || m.type === 'jump' ||
             m.type === 'cmove' || m.type === 'cbonus') Sfx.sfx('hop');
    else Sfx.sfx('move');
  }

  function playEndSound() {
    if (state.winner === 'draw') Sfx.sfx('draw');
    else if (cfg.mode === 'hotseat' || cfg.mode === 'bvb') Sfx.sfx('win');
    else Sfx.sfx(state.winner === cfg.side ? 'win' : 'lose');
  }

  function statusText() {
    let msg;
    if (state.winner) return state.note || '';
    if (cfg.mode === 'sandbox') {
      if (cfg.sandbox.deleteMode) return 'SANDBOX - click any piece to delete it.';
      const parts = [];
      if (cfg.sandbox.legal) parts.push('legal');
      if (cfg.sandbox.illegal) parts.push('free (illegal)');
      const label = parts.length ? parts.join(' + ') + ' moves'
                                 : 'moves off - add / delete only';
      return 'SANDBOX - ' + label + (selected ? ' - drag anywhere.' : ' - pick any piece.');
    }
    if (cfg.mode === 'bvb') {
      if (aiThinking) return 'The bots are thinking...';
      return cfg.bvb.running ? 'Bot vs Bot - running.' : 'Bot vs Bot - stopped.';
    }
    if (state.pending && canAct()) {
      const pv = pieceAt(state.pending[0], state.pending[1]);
      msg = E.isCannon(pv)
        ? 'Cannon bonus step - left or down (Black: right or up).'
        : 'Bonus step - pick a green tile.';
    } else if (selected && isOwn(pieceAt(selected[0], selected[1]), state.turn) &&
               E.isCannon(pieceAt(selected[0], selected[1]))) {
      msg = 'Cannon selected - drag it onto the exact target tile to fire.';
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
    let legal;
    if (state.winner || !isHumanTurn()) {
      legal = [];
    } else if (cfg.mode === 'sandbox') {
      // sandbox: every piece is selectable and movable - but only the move
      // kinds whose lever is flipped on actually generate
      legal = cfg.sandbox.legal
        ? E.genMoves(state, 'w').concat(E.genMoves(state, 'b'))
        : [];
    } else {
      legal = E.genMoves(state, state.turn);
    }
    const won = (cfg.mode === 'hotseat' || cfg.mode === 'bvb')
      ? true : state.winner === cfg.side;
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
      sandbox: cfg.mode === 'sandbox' ? { ...cfg.sandbox } : null,
      bvb: cfg.mode === 'bvb' ? { ...cfg.bvb } : null,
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

    if (cfg.mode === 'sandbox') { sandboxClick(r, c); return; }

    if (state.pending) {
      const legal = E.genMoves(state, state.turn);
      const m = legal.find(mv => E.same(mv.to, [r, c]));   // a green bonus target
      if (m) humanMove(m);
      return;
    }

    const v = pieceAt(r, c);

    // clicking the selected piece again deselects it
    if (selected && E.same(selected, [r, c])) {
      selected = null;
      render();
      return;
    }

    // with a piece selected, the move that aims at this tile wins - captures
    // (victim tile OR the landing tile behind the victim) before plain moves
    if (selected) {
      const legal = E.genMoves(state, state.turn);
      const mine = legal.filter(mv => E.same(mv.from, selected));
      const m = pickMove(mine, r, c);
      if (m) {
        humanMove(m);
        return;
      }
      // nothing matched: an enemy piece sits there - say WHY it is no target
      if (v && E.pieceCol(v) !== state.turn) {
        if (E.isCannon(v)) UI.toast('Cannons can never be captured. Hop over them, or fire your own cannon.');
        else if (E.isShielded(v)) UI.toast('That piece is shielded right now - wait for the shield to run out.');
        else UI.toast('No capture there. Click one of the highlighted tiles.');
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

  // Which move does a click / drop on tile [r, c] execute? Captures come
  // FIRST: the victim tile itself, then a capture's landing tile behind the
  // victim (the user hops "over" the enemy and clicks the far side), then a
  // plain move, then a skill spawn drop, then a cannon push. Cannon shots
  // stay drag-only and are matched by the caller before this runs.
  function pickMove(mine, r, c) {
    let m = mine.find(mv => mv.cap && mv.type !== 'shot' && E.same(mv.cap, [r, c]));
    if (!m) m = mine.find(mv => mv.cap && mv.type !== 'shot' && E.same(mv.to, [r, c]));
    if (!m) m = mine.find(mv => mv.type !== 'shot' && E.same(mv.to, [r, c]));
    if (!m) m = mine.find(mv => mv.spawn && E.same(mv.spawn, [r, c]));
    if (!m) m = mine.find(mv => mv.type === 'push' && mv.cannon && E.same(mv.cannon.to, [r, c]));
    return m || null;
  }

  function humanMove(m) {
    const side = state.turn;
    const coachOn = cfg.mode === 'coach';
    const noGrade = m.type === 'bonus' || m.type === 'cbonus';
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

  /* ---------------- sandbox mode ----------------
     Dev tool: the rules melt away. Every piece of both sides is movable,
     legal moves and free (illegal) moves can be toggled independently,
     pieces can be added / deleted, the draw limit and even the whole
     game-over check can be switched off. */

  function sandboxPost(ns) {
    if (cfg.sandbox.noEnd) { ns.winner = null; ns.note = ''; }
    else if (ns.winner === 'draw' && cfg.sandbox.noDraw) {
      ns.winner = null; ns.note = ''; ns.stall = 0;
    }
  }

  function selectSandbox(r, c) {
    const v = pieceAt(r, c);
    if (v && E.pieceCol(v)) { selected = [r, c]; Sfx.sfx('select'); }
    else selected = null;
    render();
  }

  function sandboxExecute(m) {
    const mover = E.pieceCol(pieceAt(m.from[0], m.from[1]));
    history.push(snapshot());
    playMoveSound(m);
    logMove(m, mover, null);
    if (m.cap) m.capColor = state.board[m.cap[0]][m.cap[1]];
    const s2 = E.cloneState(state);
    s2.turn = mover;                       // the piece's own side moves, turn be damned
    const ns = E.applyMove(s2, m);
    ns.pending = null;                     // no forced bonus steps while testing
    sandboxPost(ns);
    state = ns;
    selected = null;
    afterChange(m);
  }

  function sandboxIllegal(from, to) {
    const v = pieceAt(from[0], from[1]);
    if (!v || !E.inPlay(to[0], to[1])) return;
    const col = E.pieceCol(v);
    const t = pieceAt(to[0], to[1]);
    if (t && E.pieceCol(t) === col) return;      // own piece: never an illegal capture
    history.push(snapshot());
    const s2 = E.cloneState(state);
    if (t) {
      s2.kills[col].push(E.pieceCol(t));
      s2.board[to[0]][to[1]] = null;
    }
    s2.board[from[0]][from[1]] = null;
    s2.board[to[0]][to[1]] = v;
    s2.last = { from, to };
    s2.pending = null;
    sandboxPost(s2);
    state = s2;
    moveLog.push({ side: col,
      text: E.tileCode(from[0], from[1]) + ' -> ' + E.tileCode(to[0], to[1]) +
            (t ? ' x' : '') + ' illegal', symbol: null });
    selected = null;
    Sfx.sfx(t ? 'capture' : 'move');
    afterChange(null);
  }

  function sandboxClick(r, c) {
    if (cfg.sandbox.deleteMode) {
      if (pieceAt(r, c)) removePiece(r, c);
      return;
    }
    if (!cfg.sandbox.legal && !cfg.sandbox.illegal) { selected = null; render(); return; }
    if (!E.inPlay(r, c)) return;
    const selV = selected ? pieceAt(selected[0], selected[1]) : null;
    if (!selV) { selectSandbox(r, c); return; }
    if (E.same(selected, [r, c])) { selected = null; render(); return; }
    const col = E.pieceCol(selV);
    const legal = cfg.sandbox.legal ?
      E.genMoves(state, col).filter(m => E.same(m.from, selected)) : [];
    const m = pickMove(legal, r, c);
    if (m) { sandboxExecute(m); return; }
    const tv = pieceAt(r, c);
    if (cfg.sandbox.illegal &&
        (!tv || E.pieceCol(tv) !== col)) {
      sandboxIllegal(selected, [r, c]);       // empty tile or enemy: free move
      return;
    }
    selectSandbox(r, c);                      // own piece: switch selection
  }

  /* ---------------- dev placements (add / delete pieces) ---------------- */

  function placePiece(r, c, spec) {
    if (!E.inPlay(r, c)) return false;
    const parts = String(spec).split(':');
    let v = null;
    if (parts[0] === 'crew') v = parts[1] === 'b' ? 'b' : 'w';
    else if (parts[0] === 'cannon') v = E.makeCannon(parts[1] === 'b' ? 'b' : 'w');
    else if (parts[0] === 'custom') {
      const def = window.HoptureCustom.get(parts[1]);
      if (def) v = E.makeCustom(parts[2] === 'b' ? 'b' : 'w', def.id);
    }
    if (!v) return false;
    history.push(snapshot());
    state = E.cloneState(state);
    state.pending = null;
    state.board[r][c] = v;
    selected = null;
    afterChange(null);
    return true;
  }

  function removePiece(r, c) {
    if (!pieceAt(r, c)) return;
    history.push(snapshot());
    state = E.cloneState(state);
    state.pending = null;
    state.board[r][c] = null;
    selected = null;
    afterChange(null);
  }

  function afterChange(animMove) {
    // rated result: applies once per game (draws count as half) - only the
    // human modes are rated; sandbox and bot vs bot never touch the Elo
    if (state.winner && eloFor !== gameId && (cfg.mode === 'bot' || cfg.mode === 'coach')) {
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
    if (!isHumanTurn() && !(cfg.mode === 'bvb' && !cfg.bvb.running)) {
      aiThinking = true;
      renderLight();
      const id = gameId;
      const seq = aiSeq;
      const delay = cfg.mode === 'coach' ? Coach.getCoach().think
                  : cfg.mode === 'bvb' ? 450 : 380;
      setTimeout(() => {
        if (id !== gameId || seq !== aiSeq) return;
        if (cfg.mode === 'bvb' && !cfg.bvb.running) { aiThinking = false; render(); return; }
        const aiColor = state.turn;
        // in bot vs bot every ply is undoable; vs Bot keeps the "undo my
        // last move + the bot's reply" behaviour and stays one snapshot deep
        if (cfg.mode === 'bvb') history.push(snapshot());
        const m = AI.chooseAIMove(state, aiLevel(), aiColor,
          cfg.mode === 'bvb' ? bvbOverride(aiColor) : aiCustom());
        aiThinking = false;
        if (!m) return;
        // classify the bot's own move too when the coach is watching
        const info = (cfg.mode === 'coach' && m.type !== 'bonus' && m.type !== 'cbonus')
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
    if (history.length === 0) return;
    if (cfg.mode === 'bvb') {
      // spectator undo: kill the running bot loop and any pending timer first
      cfg.bvb.running = false;
      aiThinking = false;
      aiSeq++;
    } else if (aiThinking) {
      return;
    }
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

  /* ---------------- mode switching (dev panel + sandbox) ---------------- */

  function setMode(m) {
    if (cfg.mode === m) return;
    if (cfg.mode === 'bvb') cfg.bvb.running = false;
    if (m === 'sandbox') {
      cfg.prevMode = cfg.mode;
      cfg.mode = 'sandbox';
      selected = null;
      render();
      return;
    }
    cfg.mode = m;
    restart();
  }

  // leaving the sandbox keeps the edited position, it only restores the rules
  function exitSandbox() {
    if (cfg.mode !== 'sandbox') return;
    cfg.mode = cfg.prevMode || 'bot';
    selected = null;
    state = E.normalize(state);
    render();
  }

  function bvbStart() {
    if (cfg.mode !== 'bvb') return;
    cfg.bvb.running = true;
    if (!aiThinking) afterChange(null);
    else render();
  }

  function bvbStop() {
    cfg.bvb.running = false;
    aiThinking = false;
    render();
  }

  /* ---------------- state snapshot (debug copy) ---------------- */

  function stateSnapshot() {
    const white = [], black = [], cannons = [], customs = [], boardText = [];
    const reg = window.HoptureCustom;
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
        else if (E.isCustom(v)) {
          const def = reg ? reg.get(v.def) : null;
          customs.push({ side: v.col, tile: E.tileCode(r, c),
                         piece: def ? def.name : v.def, shielded: E.isShielded(v),
                         cooldown: v.cd || 0 });
          line += v.col === 'w' ? 'U' : 'V';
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
      white, black, cannons, customs,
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
    // guiding dots stay for every piece, cannon included - the user wants
    // the plain chess.com-style markers, no special cannon treatment
    for (const m of legal) {
      const d = document.createElement('div');
      d.className = (m.cap ? 'ring' : 'dot')
        + (m.type === 'shot' ? ' shot' : '')
        + ((m.type === 'bonus' || m.type === 'cbonus') ? ' bonus' : '');
      d.style.width = `calc(100%/${E.COLS})`;
      d.style.height = `calc(100%/${E.ROWS})`;
      d.classList.add('draghint');
      // a capture that keeps the piece on its own tile (custom strike) marks
      // the victim, not the tile under the piece
      const stays = m.cap && m.to[0] === m.from[0] && m.to[1] === m.from[1];
      const pos = m.type === 'shot' ? m.cap
                : (m.type === 'push' && m.cannon) ? m.cannon.to
                : stays ? m.cap
                : m.cap ? m.cap                     // the capture ring belongs on the VICTIM
                : (m.spawn ? m.spawn : m.to);
      UI.placeTile(d, pos[0], pos[1]);
      els.fx.appendChild(d);
      // a hop-capture lands BEHIND the victim: ring on the victim, dot on the
      // landing tile - clicking or dropping on either tile executes the kill
      if (m.cap && !stays && !(m.to[0] === m.cap[0] && m.to[1] === m.cap[1])) {
        const d2 = document.createElement('div');
        d2.className = 'dot draghint';
        d2.style.width = `calc(100%/${E.COLS})`;
        d2.style.height = `calc(100%/${E.ROWS})`;
        UI.placeTile(d2, m.to[0], m.to[1]);
        els.fx.appendChild(d2);
      }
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
    const v = pieceAt(from[0], from[1]);

    let legal = [];
    if (cfg.mode === 'sandbox') {
      if (cfg.sandbox.deleteMode || (!cfg.sandbox.legal && !cfg.sandbox.illegal)) return;
      if (!v || !E.pieceCol(v)) return;
      if (cfg.sandbox.legal) {
        legal = E.genMoves(state, E.pieceCol(v)).filter(m => E.same(m.from, from));
      }
      // legal-only needs a legal target; with free moves on anything drags
      if (cfg.sandbox.legal && !cfg.sandbox.illegal && !legal.length) return;
    } else {
      if (!isOwn(v, state.turn)) return;
      legal = E.genMoves(state, state.turn).filter(m => E.same(m.from, from));
      if (!legal.length) return;
    }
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
                  (m.spawn && E.same(m.spawn, t)) ||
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
      // sandbox moves are applied by their own piece's side, never by state.turn
      const exec = cfg.mode === 'sandbox' ? sandboxExecute : humanMove;
      // firing is drag-only and exact: the drop has to land on the tile the
      // target piece stands on. Dropping it backward, upward, short, or on
      // the cannon itself never fires - the cannon just snaps back.
      const shot = d.legal.find(m => m.type === 'shot' && E.same(m.cap, t));
      if (shot) { exec(shot); return; }
      // everything else: captures (victim tile or the landing behind it)
      // before plain moves, spawn drops and pushes
      const m = pickMove(d.legal, t[0], t[1]);
      if (m) { exec(m); return; }
      // sandbox fallback: the drop was not a legal move - if free moves are
      // on, the piece simply goes there anyway (capturing whatever sits on
      // the target). Dropping on an own piece switches selection instead.
      if (cfg.mode === 'sandbox' && cfg.sandbox.illegal && E.inPlay(t[0], t[1])) {
        const tv = pieceAt(t[0], t[1]);
        const col = E.pieceCol(pieceAt(d.from[0], d.from[1]));
        if (!tv || E.pieceCol(tv) !== col) { sandboxIllegal(d.from, t); return; }
        onCellClick(t[0], t[1]);
        return;
      }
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

  /* ---------------- sandbox sidebar card ----------------
     Two physical lever switches (legal / free moves) flip independently and
     two smaller toggles kill the draw limit / the game-over check. */

  const sbCard = $('sandboxCard');
  if (sbCard) {
    const SB_KEYS = { sbLegal: 'legal', sbIllegal: 'illegal', sbNoDraw: 'noDraw', sbNoEnd: 'noEnd' };
    const syncSbControls = () => {
      for (const [id, key] of Object.entries(SB_KEYS)) {
        const b = $(id);
        if (b) b.setAttribute('aria-pressed', cfg.sandbox[key] ? 'true' : 'false');
      }
    };
    for (const [id, key] of Object.entries(SB_KEYS)) {
      $(id).addEventListener('click', () => {
        window.HoptureMain.sandbox.set({ [key]: !cfg.sandbox[key] });
        syncSbControls();                       // cfg was just patched by set()
        Sfx.sfx('select');
      });
    }
    syncSbControls();
    $('sbDelete').addEventListener('click', () =>
      window.HoptureMain.sandbox.set({ deleteMode: !cfg.sandbox.deleteMode }));
    $('sbAdd').addEventListener('click', () => {
      if (window.HoptureDev) window.HoptureDev.open('pieces');
    });
    $('sbExit').addEventListener('click', exitSandbox);
  }

  /* ---------------- dev panel bridge ----------------
     The panel itself lives in js/dev.js; it drives the game through this
     tiny API. There is no visible button anywhere - the panel is a secret. */

  window.HoptureMain = {
    restart, undo,
    mode: () => cfg.mode,
    setMode,
    place: placePiece,
    remove: removePiece,
    bvb: {
      setElo(w, b) {
        const cl = x => Math.max(100, Math.min(1000, Math.round(+x || 400)));
        cfg.bvb.w = cl(w); cfg.bvb.b = cl(b);
        render();
      },
      elos: () => ({ w: cfg.bvb.w, b: cfg.bvb.b }),
      start: bvbStart,
      stop: bvbStop,
      running: () => cfg.bvb.running
    },
    sandbox: {
      set(patch) { Object.assign(cfg.sandbox, patch || {}); selected = null; render(); },
      get: () => ({ ...cfg.sandbox }),
      enter() { setMode('sandbox'); },
      exit: exitSandbox
    },
    refresh: () => render()
  };

  // replace the two remaining native selects with custom dropdowns - no
  // browser-default popup anywhere on the page
  UI.customSelect(els.difficulty);
  UI.customSelect($('devAddType'));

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
