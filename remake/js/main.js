/* Game flow, setup and input. Wires engine, search, coach, sound and UI. */
(function () {
  "use strict";

  const E = window.HoptureEngine, Brain = window.HoptureBrain, Coach = window.HoptureCoach;
  const Sfx = window.HoptureSound, UI = window.HoptureUI, Elo = window.HoptureElo, Art = window.HoptureArt;
  const $ = id => document.getElementById(id);
  const boardEl = $('board');

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  const SETUP_KEY = 'hopture_setup_v1';

  // What the New game tab shows. It becomes cfg when a game starts.
  const setup = { mode: 'bot', side: 'w', level: 'medium', coachId: 'arka', mods: [], ...store.get(SETUP_KEY, {}) };
  setup.mods = setup.mods.filter(id => E.TWISTS.some(t => t.id === id));

  const cfg = { mode: 'bot', side: 'w', level: 'medium', coachId: 'arka', mods: {}, prevMode: 'bot',
                sandbox: { legal: true, illegal: true, noDraw: true, noEnd: true, deleteMode: false },
                bvb: { w: 400, b: 400, running: false } };

  let state = null;
  let startState = null;
  let history = [];            // { snap, logLen } before each of your moves
  let log = [];                // [{ side, text, symbol, acc, before, state, move, combo }]
  let viewAt = null;           // index into log while looking back, null = live
  let selected = null;
  let aiThinking = false;
  let live = false;            // bots wait until Play or your first move
  let turnSeq = 0;             // bumps to discard a pending bot reply
  let grading = Promise.resolve();
  let gameId = 0, endFor = -1, eloFor = -1, eloResult = null;
  let jump = true;             // next render cuts animations short

  UI.init({
    board: boardEl, cells: $('cells'), pieces: $('pieces'), hints: $('hints'), frame: $('boardFrame'),
    overlay: $('overlay'), ovCard: $('ovCard'), evalFill: $('evalFill'), evalText: $('evalText'),
    moveList: $('moveList'), coachText: $('coachText'), active: $('active'), arrowGroup: $('arrowGroup'),
    cardTop: $('cardTop'), cardBottom: $('cardBottom'), undoBtn: $('undoBtn')
  });

  const wait = ms => new Promise(r => setTimeout(r, ms));

  /* ---------------- helpers ---------------- */

  function bvbOverride(color) {
    const elo = Math.max(100, Math.min(1000, Math.round(+cfg.bvb[color] || 400)));
    const depth = elo >= 600 ? 6 : elo >= 450 ? 5 : elo >= 300 ? 4 : elo >= 150 ? 3 : 2;
    const randomChance = elo < 180 ? 0.35 : elo < 280 ? 0.15 : elo < 400 ? 0.05 : 0;
    return { depth, randomChance, ms: 300 + depth * 180 };
  }

  const BOTS = [['easy', 'Easy', 100], ['medium', 'Medium', 250], ['hard', 'Hard', 500]];
  const bot = () => BOTS.find(b => b[0] === cfg.level);
  const foeElo = () => (cfg.mode === 'coach' ? Coach.getCoach().elo : bot()[2]);

  function isHumanTurn() {
    if (cfg.mode === 'sandbox' || cfg.mode === 'hotseat') return true;
    return cfg.mode !== 'bvb' && state.turn === cfg.side;
  }
  const isOwn = (v, color) => !!v && E.pieceCol(v) === color;
  const pieceAt = (r, c, s = state) => (r >= 0 && r < E.ROWS && c >= 0 && c < E.COLS ? s.board[r][c] : null);

  function canAct() {
    if (viewAt !== null || state.winner) return false;
    return cfg.mode === 'sandbox' || (!aiThinking && isHumanTurn());
  }
  const snapshot = () => ({ snap: E.cloneState(state), logLen: log.length });

  function moveText(m, s) {
    const T = at => E.tileCode(at[0], at[1]);
    if (m.type === 'shot') return `${T(m.from)}⁕${(m.caps || [m.cap]).map(T).join('⁕')}`;
    if (m.type === 'push' || m.type === 'pull') return `${T(m.cannon.from)}${m.type === 'push' ? '»' : '«'}${T(m.cannon.to)}`;
    if (m.type === 'skill') {
      const def = window.HoptureCustom.get((pieceAt(...m.from, s) || {}).def);
      const sk = def && def.skills && def.skills[m.skill];
      return `${T(m.from)} ${sk ? sk.name : 'skill'}${m.spawn ? ' ' + T(m.spawn) : m.cap ? '×' + T(m.cap) : ''}`;
    }
    return T(m.from) + (m.cap ? '×' : '-') + T(m.to);
  }

  /* ---------------- render ---------------- */

  function players() {
    const you = { name: 'You', elo: Elo.load().rating, avatar: Art.you };
    const plain = c => ({ name: c === 'w' ? 'White' : 'Black', avatar: Art.side(c) });
    if (cfg.mode === 'hotseat' || cfg.mode === 'sandbox') return { w: plain('w'), b: plain('b') };
    if (cfg.mode === 'bvb') return { w: { ...plain('w'), elo: cfg.bvb.w, avatar: Art.bot('medium') }, b: { ...plain('b'), elo: cfg.bvb.b, avatar: Art.bot('hard') } };
    const c = Coach.getCoach();
    const foe = cfg.mode === 'coach' ? { name: c.name, elo: c.elo, avatar: Art.coach(c.avatar) }
      : { name: bot()[1] + ' Bot', elo: bot()[2], avatar: Art.bot(cfg.level) };
    return cfg.side === 'w' ? { w: you, b: foe } : { w: foe, b: you };
  }

  function context(extra) {
    const at = viewAt === null ? log.length - 1 : viewAt;
    const entry = log[at];
    const live_ = canAct();
    let legal = [];
    if (live_) {
      legal = cfg.mode !== 'sandbox' ? E.genMoves(state, state.turn)
        : cfg.sandbox.legal ? E.genMoves(state, 'w').concat(E.genMoves(state, 'b')) : [];
    }
    return {
      legal, selected, canAct: live_, log, at, gameId, aiThinking, mode: cfg.mode, jump,
      badge: entry && entry.symbol && entry.state.board[entry.state.at[0]][entry.state.at[1]]
        ? { symbol: entry.symbol, tile: entry.state.at } : null,
      players: players(),
      coachMsg: cfg.mode === 'coach' ? Coach.getMsg() : '',
      morse: cfg.mode === 'coach' && Coach.getCoach().morse,
      sandbox: cfg.mode === 'sandbox' ? cfg.sandbox : null,
      eloResult, canUndo: history.length > 0,
      ...extra
    };
  }

  function render(anim) {
    const shown = viewAt === null ? state : viewAt < 0 ? startState : log[viewAt].state;
    UI.render(shown, context({ anim }));
    jump = false;
  }

  /* ---------------- playing a move ---------------- */

  function commit(m, dropped) {
    const prev = state, side = m.side || state.turn;
    if (m.cap) m.capColor = prev.board[m.cap[0]][m.cap[1]];
    const last = log[log.length - 1];
    if (viewAt !== null) { viewAt = null; jump = true; }
    state = E.normalize(E.applyMove(prev, m));
    const entry = { side, text: moveText(m, prev), symbol: null, before: prev, state, move: m,
      combo: m.cap && isOwn(m.capColor, E.opp(side)) ? 1 + (last && last.side === side && last.combo || 0) : 0 };
    log.push(entry);
    selected = state.chain && isHumanTurn() ? state.chain : null;
    if (!live) { live = true; openTab('game'); }
    afterChange({ move: m, prev, dropped, combo: entry.combo });
    if (state.note && !state.winner) UI.toast(state.note);
    return entry;
  }

  // Grade a move in the background; the badge pops in when it is ready.
  const gradeable = m => cfg.mode === 'coach' && m.type !== 'bonus' && m.type !== 'cbonus';
  async function grade(entry) {
    const info = await Brain.ask('analyzeMove', entry.before, entry.move);
    if (!log.includes(entry)) return null;
    entry.symbol = info.symbol;
    entry.acc = info.acc;
    return info;
  }

  function humanMove(m, dropped) {
    const matched = cfg.mode === 'coach' && gradeable(m) && Coach.checkPrediction(m);
    history.push(snapshot());
    let done;
    if (cfg.mode === 'coach') grading = new Promise(r => { done = r; });
    const entry = commit(m, dropped);
    if (cfg.mode !== 'coach') return;
    if (!gradeable(m)) { Coach.plainBonus(); render(); done(); return; }
    grade(entry).then(info => {
      if (info) { Coach.afterHuman(entry.state, entry.side, info, matched); render(); }
      done();
    });
  }

  async function botTurn() {
    const seq = ++turnSeq, color = state.turn;
    aiThinking = true;
    render();
    await grading;
    if (seq !== turnSeq) return;
    const coach = cfg.mode === 'coach' ? Coach.getCoach() : null;
    const [m] = await Promise.all([
      Brain.ask('chooseAIMove', state, coach ? coach.level : cfg.level, color,
        cfg.mode === 'bvb' ? bvbOverride(color) : coach ? coach.custom : null),
      wait(UI.busy() + (coach ? Math.min(coach.think, 900) : 420))
    ]);
    if (seq !== turnSeq) return;
    aiThinking = false;
    if (!m) { render(); return; }
    if (cfg.mode === 'bvb') history.push(snapshot());
    const entry = commit(m);
    if (!coach) return;
    const info = gradeable(m) ? await grade(entry) : null;
    if (!log.includes(entry) || log[log.length - 1] !== entry) { if (info) render(); return; }
    Coach.afterAI(state, cfg.side, m);
    if (coach.morse && !state.winner && isHumanTurn()) {
      const pred = await Brain.ask('predictMove', state, cfg.side, 2);
      if (log[log.length - 1] !== entry) return;
      if (pred) {
        Coach.setPrediction({ from: pred.from, to: pred.to });
        Coach.announcePrediction(E.tileCode(...pred.from) + ' ' + E.tileCode(...pred.to));
      }
    } else Coach.clearPrediction();
    render();
  }

  function afterChange(anim) {
    // twists change how strong a side is, so only classic games are rated
    if (state.winner && eloFor !== gameId && (cfg.mode === 'bot' || cfg.mode === 'coach') && !Object.keys(cfg.mods).length) {
      eloFor = gameId;
      eloResult = Elo.applyResult(foeElo(), state.winner === 'draw' ? 0.5 : state.winner === cfg.side ? 1 : 0);
      renderSetup();
    }
    render(anim);
    if (state.winner) { finish(); return; }
    if (live && !isHumanTurn() && !(cfg.mode === 'bvb' && !cfg.bvb.running)) botTurn();
  }

  async function finish() {
    if (endFor === gameId) return;
    const id = endFor = gameId;
    await wait(UI.busy() + 450);
    await grading;
    if (id !== endFor || gameId !== id || !state.winner) return;
    const w = state.winner, two = cfg.mode === 'hotseat' || cfg.mode === 'bvb' || cfg.mode === 'sandbox';
    const color = w === 'w' ? 'White' : 'Black';
    const kind = w === 'draw' ? 'draw' : two || w === cfg.side ? 'win' : 'lose';
    Sfx.sfx(kind);
    UI.showEnd(state, context({
      end: {
        kind,
        title: w === 'draw' ? 'Draw' : two ? `${color} won` : kind === 'win' ? 'You won!' : `${players()[w].name} won`,
        sub: state.note || 'by capturing every crew',
        review: cfg.mode === 'coach' ? log.filter(e => e.side === cfg.side && e.acc !== undefined) : []
      }
    }));
  }

  /* ---------------- clicks ---------------- */

  function onCellClick(r, c, wasSelected) {
    if (viewAt !== null) { go(log.length - 1); return; }
    if (!canAct()) return;
    if (cfg.mode === 'sandbox') { sandboxClick(r, c); return; }

    const legal = E.genMoves(state, state.turn);
    if (state.pending) {
      const m = legal.find(mv => E.same(mv.to, [r, c]));
      if (m) humanMove(m);
      return;
    }
    if (wasSelected || (selected && E.same(selected, [r, c]))) { selected = state.chain; render(); return; }

    const v = pieceAt(r, c);
    if (selected) {
      const m = pickMove(legal.filter(mv => E.same(mv.from, selected)), r, c);
      if (m) { humanMove(m); return; }
      if (v && !isOwn(v, state.turn) && E.isCannon(v)) UI.toast('Only another cannon can destroy a cannon.');
      else if (E.isShielded(v)) UI.toast('Shielded.');
    }
    if (isOwn(v, state.turn)) { select(r, c, legal); return; }
    selected = state.chain;
    render();
  }

  function select(r, c, legal) {
    if (state.mods.must && !state.chain && !legal.some(m => E.same(m.from, [r, c])) && legal.some(m => m.cap)) UI.toast('No Quarter: you must capture.');
    selected = state.chain || [r, c];
    Sfx.sfx('select');
    render();
  }

  // Captures first (victim tile, then the landing tile), then plain moves,
  // spawns and pushes. A click never fires at your own piece: that takes a drag.
  function pickMove(mine, r, c, drag) {
    const at = [r, c], hit = m => (m.caps || (m.cap ? [m.cap] : [])).some(t => E.same(t, at));
    const quiet = mine.filter(m => m.type !== 'shot');
    return quiet.find(m => m.cap && m.caps && E.same(m.to, at)) ||
      quiet.find(m => m.cap && E.same(m.cap, at) && !m.caps) || quiet.find(m => m.cap && hit(m)) ||
      quiet.find(m => m.cap && E.same(m.to, at)) ||
      quiet.find(m => m.type !== 'push' && E.same(m.to, at)) ||
      mine.find(m => m.spawn && E.same(m.spawn, at)) ||
      mine.find(m => m.type === 'push' && (E.same(m.cannon.to, at) || (drag && E.same(m.to, at)))) ||
      mine.find(m => m.type === 'shot' && hit(m) && (drag || !isOwn(pieceAt(r, c), E.pieceCol(pieceAt(...m.from))))) || null;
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
    const prev = state;
    if (m.cap) m.capColor = prev.board[m.cap[0]][m.cap[1]];
    const s2 = E.cloneState(state);
    s2.turn = mover;                       // the piece's own side moves, turn be damned
    const ns = E.applyMove(s2, m);
    ns.pending = ns.chain = null;          // no forced follow-ups while testing
    sandboxPost(ns);
    state = ns;
    log.push({ side: mover, text: moveText(m, prev), before: prev, state, move: m });
    selected = null;
    afterChange({ move: m, prev });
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
    s2.at = to;
    sandboxPost(s2);
    if (!s2.winner && !cfg.sandbox.noEnd && !E.countPieces(s2, E.opp(col))) s2.winner = col;
    const prev = state;
    state = s2;
    log.push({ side: col, text: E.tileCode(...from) + (t ? '×' : '-') + E.tileCode(...to), before: prev, state,
               move: { type: 'free', from, to, cap: null } });
    selected = null;
    jump = true;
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
    jump = true;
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
    jump = true;
    afterChange(null);
  }

  /* ---------------- game control ---------------- */

  function undo() {
    if (!history.length) return;
    turnSeq++;
    aiThinking = false;
    cfg.bvb.running = false;
    const h = history.pop();
    state = h.snap;
    log.length = h.logLen;
    viewAt = null;
    selected = null;
    endFor = -1;
    grading = Promise.resolve();
    jump = true;
    UI.hideEnd();
    if (cfg.mode === 'coach') Coach.undoLine();
    render();
  }

  function restart() {
    gameId++;
    turnSeq++;
    history = []; log = [];
    viewAt = null; selected = null; aiThinking = false; eloResult = null;
    grading = Promise.resolve();
    jump = true;
    UI.hideEnd();
    UI.clearArrows();
    state = startState = E.normalize(E.initialState(cfg.mods));
    state.at = [0, 0];
    UI.setFlip(cfg.side === 'w' || (cfg.mode !== 'bot' && cfg.mode !== 'coach'));
    if (cfg.mode === 'coach') Coach.intro(cfg.side);
    afterChange(null);
  }

  // Look back through the game. Stepping forward replays the animation.
  function go(i) {
    i = Math.max(-1, Math.min(log.length - 1, i));
    const from = viewAt === null ? log.length - 1 : viewAt;
    if (i === from) return;
    viewAt = i === log.length - 1 ? null : i;
    selected = null;
    const e = log[i];
    if (i === from + 1 && e.move.type !== 'free') render({ move: e.move, prev: e.before, combo: e.combo });
    else { jump = true; Sfx.sfx('select'); render(); }
  }

  /* ---------------- mode switching (dev panel and sandbox) ---------------- */

  function setMode(m) {
    if (cfg.mode === m) return;
    cfg.bvb.running = false;
    if (m === 'sandbox') {
      turnSeq++;
      aiThinking = false;
      cfg.prevMode = cfg.mode;
      cfg.mode = 'sandbox';
      selected = null;
      viewAt = null;
      openTab('game');
      render();
      return;
    }
    cfg.mode = m;
    live = false;
    openTab('game');
    restart();
  }

  function exitSandbox() {
    if (cfg.mode !== 'sandbox') return;
    cfg.mode = cfg.prevMode === 'bvb' ? 'hotseat' : cfg.prevMode;
    selected = null;
    state = E.normalize(E.cloneState(state));
    state.at = [0, 0];
    jump = true;
    afterChange(null);
  }

  function bvbStart() {
    if (cfg.mode !== 'bvb') return;
    cfg.bvb.running = true;
    live = true;
    if (!aiThinking) afterChange(null);
  }
  function bvbStop() {
    cfg.bvb.running = false;
    turnSeq++;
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
        if (!E.isCannon(v) && !E.isCustom(v) && E.pieceCol(v) === 'w') { white.push(E.tileCode(r, c)); line += 'W'; }
        else if (!E.isCannon(v) && !E.isCustom(v) && E.pieceCol(v) === 'b') { black.push(E.tileCode(r, c)); line += 'B'; }
        else if (E.isCannon(v)) {
          cannons.push({ side: v.col, tile: E.tileCode(r, c),
                         canShoot: E.canFire(state, v), armed: E.onCannonSpot(r, c) });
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
      twists: Object.keys(state.mods),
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

  /* ---------------- New game tab ---------------- */

  function openTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + name));
    document.querySelectorAll('[data-tab-go]').forEach(b => b.classList.toggle('on', b.dataset.tabGo === name));
  }

  function applySetup() {
    cfg.bvb.running = false;
    Object.assign(cfg, { mode: setup.mode, level: setup.level, coachId: setup.coachId,
      side: setup.side === 'r' ? (Math.random() < .5 ? 'w' : 'b') : setup.side,
      mods: Object.fromEntries(setup.mods.map(id => [id, true])) });
    Coach.setCoach(cfg.coachId);
    restart();
  }

  // Before the first move the board follows the setup; after it, Play applies it.
  function changeSetup(patch) {
    Object.assign(setup, patch);
    store.set(SETUP_KEY, setup);
    Sfx.sfx('select');
    renderSetup();
    if (!live && cfg.mode !== 'sandbox') applySetup();
  }

  $('twists').innerHTML = E.TWISTS.map(t =>
    `<button data-twist="${t.id}">${Art.twist(t.id)}<span><b>${t.name}</b>${t.desc}</span><i class="swt"><i class="knob"></i></i></button>`).join('');

  function renderSetup() {
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === setup.mode));
    document.querySelectorAll('[data-side]').forEach(b => b.classList.toggle('on', b.dataset.side === setup.side));
    $('sides').hidden = $('foes').hidden = setup.mode === 'hotseat';
    const foes = setup.mode === 'coach'
      ? Coach.COACHES.map(c => [c.id, c.name, c.elo, Art.coach(c.avatar), c.id === setup.coachId])
      : BOTS.map(([id, name, elo]) => [id, name, elo, Art.bot(id), id === setup.level]);
    $('foes').innerHTML = foes.map(([id, name, elo, art, on]) =>
      `<button data-foe="${id}" class="${on ? 'on' : ''}"><div class="avatar">${art}</div><b>${name}</b><small>${elo}</small></button>`).join('');
    document.querySelectorAll('[data-twist]').forEach(b => {
      const on = setup.mods.includes(b.dataset.twist);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.lastElementChild.setAttribute('aria-pressed', on);
    });
    $('twistCount').textContent = setup.mods.length || '';
    $('twistClear').hidden = !setup.mods.length;
    const p = Elo.load();
    $('eloRating').textContent = p.rating;
    $('eloPeak').textContent = p.peak;
    $('eloRecord').innerHTML = `<b>${p.wins}</b>W <b>${p.losses}</b>L <b>${p.draws}</b>D`;
    $('eloResetBtn').hidden = !p.games;
  }

  $('modeSeg').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) changeSetup({ mode: b.dataset.mode }); });
  $('sides').addEventListener('click', e => { const b = e.target.closest('[data-side]'); if (b) changeSetup({ side: b.dataset.side }); });
  $('foes').addEventListener('click', e => {
    const b = e.target.closest('[data-foe]');
    if (b) changeSetup(setup.mode === 'coach' ? { coachId: b.dataset.foe } : { level: b.dataset.foe });
  });
  $('twists').addEventListener('click', e => {
    const b = e.target.closest('[data-twist]');
    if (!b) return;
    const id = b.dataset.twist;
    changeSetup({ mods: setup.mods.includes(id) ? setup.mods.filter(x => x !== id) : [...setup.mods, id] });
  });
  $('twistClear').addEventListener('click', () => changeSetup({ mods: [] }));
  $('twistRandom').addEventListener('click', () => {
    const ids = E.TWISTS.map(t => t.id), mods = [];
    while (mods.length < 3) mods.push(...ids.splice(Math.floor(Math.random() * ids.length), 1));
    changeSetup({ mods });
    document.querySelectorAll('.twists .on').forEach((b, i) => {
      if (!i) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      b.animate([{ transform: 'scale(.96)' }, { transform: 'scale(1.02)' }, { transform: 'none' }], { duration: 320, delay: i * 70 });
    });
  });
  $('eloResetBtn').addEventListener('click', () => { Elo.reset(); eloResult = null; renderSetup(); render(); });

  function start() {
    live = true;
    openTab('game');
    applySetup();
    scrollTo({ top: 0, behavior: 'smooth' });
    Sfx.sfx('start');
  }
  $('playBtn').addEventListener('click', start);
  $('againBtn').addEventListener('click', () => { live = true; restart(); Sfx.sfx('start'); });
  $('endNewBtn').addEventListener('click', () => { UI.hideEnd(); openTab('new'); });
  $('endUndoBtn').addEventListener('click', undo);
  $('ovClose').addEventListener('click', UI.hideEnd);
  $('overlay').addEventListener('pointerdown', e => { if (e.target === e.currentTarget) UI.hideEnd(); });
  document.querySelectorAll('[data-tab-go]').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tabGo)));

  $('moveList').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) go(+b.dataset.i); });
  const cursor = () => (viewAt === null ? log.length - 1 : viewAt);
  $('navFirst').addEventListener('click', () => go(-1));
  $('navPrev').addEventListener('click', () => go(cursor() - 1));
  $('navNext').addEventListener('click', () => go(cursor() + 1));
  $('navLast').addEventListener('click', () => go(log.length - 1));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') UI.hideEnd();
    if (e.target.closest('input, textarea') || $('devPanel').classList.contains('open')) return;
    const step = { ArrowLeft: () => go(cursor() - 1), ArrowRight: () => go(cursor() + 1), ArrowUp: () => go(-1), ArrowDown: () => go(log.length - 1) }[e.key];
    if (step) { e.preventDefault(); step(); }
  });

  $('flipBtn').addEventListener('click', () => { UI.setFlip(!boardEl.classList.contains('flipped')); jump = true; render(); });
  $('undoBtn').addEventListener('click', undo);
  $('soundBtn').addEventListener('click', () => { Sfx.toggle(); render(); Sfx.sfx('select'); });
  $('copyBtn').addEventListener('click', copyState);

  /* ---------------- drag and drop ---------------- */

  let drag = null;

  boardEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 || drag) return;
    UI.clearArrows();
    const t = UI.tileFromPoint(e.clientX, e.clientY);
    if (!t || !E.inPlay(...t)) return;
    e.preventDefault();
    const v = canAct() ? pieceAt(...t) : null;
    const el = v && boardEl.querySelector(`.piece[data-k="${E.tkey(t)}"]`);
    const sandbox = cfg.mode === 'sandbox';
    const mine = v && (sandbox ? !cfg.sandbox.deleteMode && (cfg.sandbox.legal || cfg.sandbox.illegal) : isOwn(v, state.turn));
    if (!el || !mine || state.pending) { onCellClick(...t); return; }

    const all = E.genMoves(state, E.pieceCol(v));
    // the pressed piece may be the target of the selected one (friendly push)
    if (selected && !E.same(selected, t)) {
      const m = pickMove(all.filter(x => E.same(x.from, selected)), ...t);
      if (m && !sandbox) { humanMove(m); return; }
    }
    const was = selected && E.same(selected, t);
    if (!was) { if (sandbox) { selected = t; Sfx.sfx('select'); render(); } else select(...t, all); }
    const legal = sandbox && !cfg.sandbox.legal ? [] : all.filter(m => E.same(m.from, t));
    if (state.chain && !E.same(state.chain, t)) return;
    drag = { el, from: t, legal, was, moved: false, x: e.clientX, y: e.clientY, id: e.pointerId };
  });

  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.el.classList.add('dragging');
      document.body.classList.add('dragging-piece');
    }
    const b = boardEl.getBoundingClientRect(), w = b.width / E.COLS, h = b.height / E.ROWS;
    drag.el.style.transform = `translate(${e.clientX - b.left - w / 2}px, ${e.clientY - b.top - h / 2}px)`;
    const t = UI.tileFromPoint(e.clientX, e.clientY);
    const ok = t && (cfg.mode === 'sandbox' && cfg.sandbox.illegal ? E.inPlay(...t) : pickMove(drag.legal, ...t, true));
    clearHover();
    if (ok) boardEl.querySelector(`.cell[data-r="${t[0]}"][data-c="${t[1]}"]`).classList.add('hov');
  });
  const clearHover = () => { const h = boardEl.querySelector('.cell.hov'); if (h) h.classList.remove('hov'); };

  function endDrag(e, cancelled) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    clearHover();
    document.body.classList.remove('dragging-piece');
    if (!d.moved) { if (d.was && !cancelled) onCellClick(...d.from, true); return; }
    const back = d.el.style.transform;
    const snapBack = () => {
      d.el.classList.remove('dragging');
      UI.setPos(d.el, ...d.from);
      d.el.animate([{ transform: back }, { transform: d.el.style.transform }], { duration: 180, easing: 'cubic-bezier(.25,.7,.3,1)' });
    };
    const t = cancelled ? null : UI.tileFromPoint(e.clientX, e.clientY);
    const m = t && pickMove(d.legal, ...t, true);
    if (m) {
      // the shooter and the pusher end somewhere else than the pointer
      const stays = E.same(m.from, m.to) || m.type === 'push' || m.type === 'pull' || !E.same(m.to, t);
      if (stays) snapBack(); else d.el.classList.remove('dragging');
      if (cfg.mode === 'sandbox') sandboxExecute(m); else humanMove(m, !stays);
      return;
    }
    if (t && cfg.mode === 'sandbox' && cfg.sandbox.illegal && E.inPlay(...t) && !E.same(t, d.from) &&
        !isOwn(pieceAt(...t), E.pieceCol(pieceAt(...d.from)))) {
      d.el.classList.remove('dragging');
      sandboxIllegal(d.from, t);
      return;
    }
    snapBack();
  }
  window.addEventListener('pointerup', e => endDrag(e, false));
  window.addEventListener('pointercancel', e => endDrag(e, true));

  /* ----- right-click arrows ----- */

  let arrow = null;
  boardEl.addEventListener('contextmenu', e => e.preventDefault());
  boardEl.addEventListener('pointerdown', e => {
    const t = e.button === 2 && UI.tileFromPoint(e.clientX, e.clientY);
    if (t && E.inPlay(...t)) arrow = t;
  });
  window.addEventListener('pointermove', e => {
    const t = arrow && UI.tileFromPoint(e.clientX, e.clientY);
    if (t && E.inPlay(...t)) UI.previewArrow(arrow, t);
  });
  window.addEventListener('pointerup', e => {
    if (!arrow || e.button !== 2) return;
    const t = UI.tileFromPoint(e.clientX, e.clientY), from = arrow;
    arrow = null;
    if (t && E.inPlay(...t)) UI.commitArrow(from, t); else UI.previewArrow(from, from);
  });

  /* ---------------- sandbox controls ---------------- */

  for (const [id, key] of Object.entries({ sbLegal: 'legal', sbIllegal: 'illegal', sbNoDraw: 'noDraw', sbNoEnd: 'noEnd', sbDelete: 'deleteMode' })) {
    $(id).addEventListener('click', () => { window.HoptureMain.sandbox.set({ [key]: !cfg.sandbox[key] }); Sfx.sfx('select'); });
  }
  $('sbAdd').addEventListener('click', () => window.HoptureDev.open('pieces'));
  $('sbExit').addEventListener('click', exitSandbox);

  /* ---------------- bridge for js/dev.js ---------------- */

  window.HoptureMain = {
    restart, undo, setMode, place: placePiece, remove: removePiece,
    mode: () => cfg.mode,
    state: () => state,
    bvb: {
      setElo(w, b) {
        const cl = x => Math.max(100, Math.min(1000, Math.round(+x || 400)));
        cfg.bvb.w = cl(w); cfg.bvb.b = cl(b);
        render();
      },
      elos: () => ({ w: cfg.bvb.w, b: cfg.bvb.b }),
      start: bvbStart, stop: bvbStop, running: () => cfg.bvb.running
    },
    sandbox: {
      set(patch) { Object.assign(cfg.sandbox, patch); selected = null; render(); },
      get: () => ({ ...cfg.sandbox }),
      enter() { setMode('sandbox'); },
      exit: exitSandbox
    }
  };

  UI.customSelect($('devAddType'));
  document.addEventListener('pointerdown', () => Sfx.load(), { once: true });

  renderSetup();
  openTab('new');
  applySetup();
})();
