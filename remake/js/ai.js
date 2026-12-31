/* =========================================================================
   Hopture AI — minimax + alpha-beta, iterative deepening.
   Also contains the coach's move classifier (analyzeMove).
   ========================================================================= */
window.HoptureAI = (function () {
  "use strict";

  const E = window.HoptureEngine;
  const TIMEOUT = {};
  // A draw scores badly for the AI, so it presses for a win instead of shuffling.
  const DRAW_SCORE = -150;

  function evaluate(s, ai, myMovesArg) {
    const op = E.opp(ai);
    let score = (E.countPieces(s, ai) - E.countPieces(s, op)) * 100;        // material (crew only)
    const myMoves = myMovesArg || E.genMoves(s, ai);
    const opMoves = E.genMoves(s, op);
    score += (myMoves.length - opMoves.length) * 4;                         // mobility
    score += (myMoves.filter(m => m.cap).length) * 6;                       // capture threats (incl. cannon shots)
    score -= (opMoves.filter(m => m.cap).length) * 6;
    // Urge to trade when ahead: simplifying converts the advantage.
    const matDiff = E.countPieces(s, ai) - E.countPieces(s, op);
    const total = E.countPieces(s, ai) + E.countPieces(s, op);
    if (matDiff > 0) score += matDiff * (12 - total) * 3;
    for (let r = 0; r < E.ROWS; r++) {                                      // positioning
      for (let c = 0; c < E.COLS; c++) {
        const v = E.pieceCol(s.board[r][c]);
        if (!v) continue;
        const centrality = Math.max(0, 6 - (Math.abs(r - 4) + Math.abs(c - 5)));
        score += v === ai ? centrality : -centrality;
        const o = s.board[r][c];
        if (o.kind === 'crew') {
          const extra = (o.king ? 60 : 0) + (o.armor ? 45 : 0);
          score += v === ai ? extra : -extra;
        }
      }
    }

    if (s.hill) score += (s.hill.col === ai ? 1 : -1) * (20 + s.hill.n * 90);
    for (const [r, c] of E.nextFall(s)) {
      const v = E.pieceCol(s.board[r][c]);
      if (v) score += v === ai ? -40 : 40;
    }

    // The AI always leans forward a little, and presses hard as the stall
    // clock (rule 3) climbs: pieces are rewarded for closing in.
    const aggression = Math.max(0.4, Math.min(1, (s.stall - 4) / 12));
    if (aggression > 0) {
      for (let r = 0; r < E.ROWS; r++) {
        for (let c = 0; c < E.COLS; c++) {
          if (E.pieceCol(s.board[r][c]) !== ai) continue;
          let nearest = 99;
          for (let r2 = 0; r2 < E.ROWS; r2++) {
            for (let c2 = 0; c2 < E.COLS; c2++) {
              if (E.pieceCol(s.board[r2][c2]) !== op) continue;
              nearest = Math.min(nearest, Math.abs(r - r2) + Math.abs(c - c2));
            }
          }
          if (nearest < 99) score += Math.round(aggression * (12 - nearest) * 6);
        }
      }
    }
    return score;
  }

  function orderMoves(moves) {
    return moves.sort((a, b) => (b.cap ? 1 : 0) - (a.cap ? 1 : 0));
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function search(s, depth, alpha, beta, ai, deadline) {
    if (Date.now() > deadline) throw TIMEOUT;
    if (s.winner) {
      if (s.winner === ai) return 100000 + depth;
      if (s.winner === 'draw') return DRAW_SCORE;
      return -100000 - depth;
    }

    const moves = orderMoves(E.genMoves(s, s.turn));
    // Stall pressure (rule 3): the longer the game goes without a capture, the
    // less a quiet position is worth — the search starts paying for captures.
    const stallPressure = Math.max(0, s.stall - 25) * 12;
    if (depth === 0 || moves.length === 0) return evaluate(s, ai, moves) - stallPressure;

    const maximizing = s.turn === ai;
    let best = maximizing ? -Infinity : Infinity;

    for (const m of moves) {
      const child = E.normalize(E.applyMove(s, m));
      const v = search(child, depth - 1, alpha, beta, ai, deadline);
      if (maximizing) {
        if (v > best) best = v;
        if (v > alpha) alpha = v;
      } else {
        if (v < best) best = v;
        if (v < beta) beta = v;
      }
      if (beta <= alpha) break;
    }
    return best;
  }

  function chooseAIMove(s, level, aiColor, override) {
    const cfg = { ...(E.LEVELS[level] || E.LEVELS.medium), ...(override || {}) };
    let moves = shuffle(E.genMoves(s, aiColor));
    if (moves.length === 0) return null;
    // Never fire at own bodies while any other move exists - shooting your
    // own crew or cannon is suicide, not a stall reset.
    const safe = moves.filter(m => !(m.type === 'shot' &&
      E.pieceCol(s.board[m.cap[0]][m.cap[1]]) === aiColor));
    if (safe.length) moves = safe;
    if (moves.length === 1) return moves[0];
    if (cfg.randomChance && Math.random() < cfg.randomChance) return moves[0];

    // The stall clock (rule 3) is far deeper than the search can see. When it is
    // running low, hunt captures — a lost position is worse than a bold one.
    const mustHunt = s.stall >= E.RULES.stallLimit - 20;
    const pool = mustHunt
      ? (moves.filter(m => m.cap).length ? moves.filter(m => m.cap) : moves)
      : moves;

    const deadline = Date.now() + cfg.ms;
    let best = pool[0];

    for (let d = 1; d <= cfg.depth; d++) {
      let curBest = null, curScore = -Infinity, finished = true;
      try {
        for (const m of orderMoves(pool.slice())) {
          const child = E.normalize(E.applyMove(s, m));
          const sc = search(child, d - 1, curScore, Infinity, aiColor, deadline);
          if (sc > curScore) { curScore = sc; curBest = m; }
        }
      } catch (err) {
        if (err !== TIMEOUT) throw err;
        finished = false;
      }
      if (!finished) break;
      best = curBest;
    }
    return best;
  }

  /* ---------------- coach classifier (heuristic, eval-based) ---------------- */

  // Position key shared with js/book.js (generated opening theory).
  function posKey(s) {
    const ps = [];
    for (let r = 0; r < E.ROWS; r++) {
      for (let c = 0; c < E.COLS; c++) {
        const v = s.board[r][c];
        if (!v) continue;
        if (E.isCannon(v)) {
          ps.push('c' + v.col + r + ',' + c +
                  (v.shot ? 'S' : '') + (E.onCannonSpot(r, c) ? 'A' : ''));
        } else {
          ps.push(v + r + ',' + c);
        }
      }
    }
    ps.sort();
    return ps.join(';') + '|t:' + s.turn;
  }

  function analyzeMove(s, played) {
    const color = s.turn;
    const root = E.genMoves(s, color);
    // Grading budget: with custom pieces the tree explodes and the old
    // full-width depth-3 pass with NO deadline froze the tab for seconds
    // after every move ("the game lags"). Fewer moves -> deeper look.
    const depth = root.length > 24 ? 2 : 3;
    const deadline = Date.now() + 900;

    const scored = [];
    for (const mv of root) {
      const child = E.normalize(E.applyMove(s, mv));
      let sc;
      try {
        sc = search(child, depth - 1, -Infinity, Infinity, color, deadline);
      } catch (err) {
        if (err !== TIMEOUT) throw err;
        // budget gone: a static score keeps the grades sane without hanging
        sc = evaluate(child, color);
      }
      scored.push({ key: E.moveKey(mv), score: sc });
    }
    scored.sort((a, b) => b.score - a.score);

    const best = scored[0];
    const mine = scored.find(x => x.key === E.moveKey(played));
    const playedScore = mine ? mine.score : best.score;
    // Mate scores dwarf everything else (100000 vs a few hundred). Without
    // normalizing, ONE forced win inside the horizon made every other move
    // look like a -100000 loss -> every quiet move got graded '??' blunder.
    const MATE = 90000;
    const bestWins = best.score >= MATE, playedWins = playedScore >= MATE;
    const playedDies = playedScore <= -MATE;
    let loss = Math.max(0, best.score - playedScore);
    if (bestWins && playedWins) loss = 0;
    else if (bestWins && !playedWins) loss = Math.min(loss, 60);   // skipped a forced win: ?!, not ?? 
    if (playedDies && !bestWins) loss = Math.max(loss, 140);       // walked into a loss: real blunder
    const isBest = loss === 0 && best.score === playedScore;
    const second = scored.length > 1 ? scored[1].score : null;

    // Does the move hang one of your pieces - and can it be defended? If
    // EVERY capture the opponent can make is answered by one of our
    // captures, it is just an even trade (all pieces are worth the same):
    // a guarded hang is never a blunder, at most an inaccuracy.
    let after = E.normalize(E.applyMove(s, played));
    let oppTakes = [];
    if (after.pending) {
      // the move landed on the own hatched corner: the forced bonus step
      // finishes the turn - judge the hang after the worst bonus option.
      let worstTakes = null, worstState = null;
      for (const bm of E.genMoves(after, color)) {
        const st = E.normalize(E.applyMove(after, bm));
        const takes = E.genMoves(st, E.opp(color))
          .filter(x => x.cap && E.pieceCol(st.board[x.cap[0]][x.cap[1]]) === color);
        if (!worstTakes || takes.length > worstTakes.length) {
          worstTakes = takes; worstState = st;
        }
      }
      if (worstState) after = worstState;
      oppTakes = worstTakes || [];
    } else {
      oppTakes = E.genMoves(after, E.opp(color))
        .filter(x => x.cap && E.pieceCol(after.board[x.cap[0]][x.cap[1]]) === color);
    }
    let guarded = false;
    if (oppTakes.length) {
      guarded = true;
      for (const oc of oppTakes) {
        const s2 = E.normalize(E.applyMove(after, oc));
        if (!E.genMoves(s2, color).some(y => y.cap)) { guarded = false; break; }
      }
    }

    // Real opening book: a move is "book" only when the position is a known
    // theory position AND the played move is one of its theory lines. Play a
    // bad first move and you simply get its real grade — never a free book.
    const book = window.HoptureBook;
    const classic = !Object.keys(s.mods).length;
    const entry = classic && book && book[posKey(s)];
    const inBook = !!(entry && entry.indexOf(E.moveKey(played)) !== -1);

    let symbol = null;
    if (inBook) symbol = 'book';
    else if (isBest && oppTakes.length && !guarded &&
             playedScore >= evaluate(s, color) - 50) symbol = '!!';
    else if (isBest && second !== null && best.score - second >= 60) symbol = '!';
    else if (guarded) {
      if (loss >= 240) symbol = '?';          // guarded but still a real mistake
      else if (loss >= 50) symbol = '?!';     // a trade the engine dislikes
    } else if (loss >= 130) symbol = '??';    // truly hanging, no recapture
    else if (loss >= 80) symbol = '?';
    else if (loss >= 45) symbol = '?!';

    const acc = Math.round(Math.max(0, Math.min(100, 100 - loss / 3)));
    return { symbol, loss, acc };
  }

  // Predict the move `color` is most likely to play next: a shallow search
  // for their strongest move. Used by the Archangle coach to call shots.
  function predictMove(s, color, depth) {
    const d = depth || 2;
    const moves = E.genMoves(s, color);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    const deadline = Date.now() + 500;
    let best = null, bestScore = -Infinity;
    for (const m of moves) {
      const child = E.normalize(E.applyMove(s, m));
      let sc;
      try {
        sc = search(child, d - 1, -Infinity, Infinity, color, deadline);
      } catch (err) {
        if (err !== TIMEOUT) throw err;
        sc = evaluate(child, color);
      }
      if (sc > bestScore) { bestScore = sc; best = m; }
    }
    return best;
  }

  return { evaluate, chooseAIMove, analyzeMove, search, posKey, predictMove };
})();
