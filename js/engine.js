/* =========================================================================
   Hopture engine — board geometry, rules, move generation, game state.
   Pure logic: no DOM, no rendering. Shared by human play, AI and coach.
   ========================================================================= */
window.HoptureEngine = (function () {
  "use strict";

  const ROWS = 9, COLS = 11;

  // '#' = playable tile (checker tiles inside the silhouette). Anything else = outside.
  const LAYOUT = [
    "#####______",
    "#####______",
    "#####______",
    "#####______",
    "###########",
    "______#####",
    "______#####",
    "______#####",
    "______#####"
  ];

  const START_PIECES = [
    [0, 0, 'w'], [0, 2, 'w'], [2, 0, 'w'], [2, 2, 'w'], [4, 0, 'w'], [4, 2, 'w'],
    [4, 8, 'b'], [4, 10, 'b'], [6, 8, 'b'], [6, 10, 'b'], [8, 8, 'b'], [8, 10, 'b']
  ];

  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ALL8 = [...DIAG, [-1, 0], [1, 0], [0, -1], [0, 1]];

  const RULES = {
    captureDirs: ALL8,            // capture from every direction by hopping
    captureLanding: 2,            // landing distance for a capture
    allowHopOverFriendly: true,   // diagonal hop over own piece = movement only
    allowHopOverEnemy: true,
    links: [[[4, 4], [4, 5]], [[4, 5], [4, 6]]],   // bridge links (sideways steps)
    bridgeTiles: [[4, 5]],        // rendering only
    stallLimit: 50,               // quiet turns allowed before the game is a draw
    // Special corner tiles. Landing on your own one gives an optional bonus step.
    special: {
      w: { tile: [0, 4], bonus: [[0, -1], [1, 0]] },   // left or down
      b: { tile: [8, 6], bonus: [[0, 1], [-1, 0]] }    // right or up
    }
  };

  const LEVELS = {
    easy:   { depth: 2, ms: 400,  randomChance: 0.35, rating: 1110 },
    medium: { depth: 3, ms: 900,  randomChance: 0,    rating: 1200 },
    hard:   { depth: 5, ms: 1200, randomChance: 0,    rating: 1440 }
  };

  const PLAY = LAYOUT.map(row => [...row].map(ch => ch === '#'));

  const LINK_ADJ = new Map();
  for (const [a, b] of RULES.links) {
    for (const [x, y] of [[a, b], [b, a]]) {
      const k = x[0] * COLS + x[1];
      if (!LINK_ADJ.has(k)) LINK_ADJ.set(k, []);
      LINK_ADJ.get(k).push(y);
    }
  }

  const opp = c => (c === 'w' ? 'b' : 'w');
  const inPlay = (r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS && PLAY[r][c];
  const dirIn = (list, dr, dc) => list.some(([a, b]) => a === dr && b === dc);
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const tkey = p => p[0] * COLS + p[1];
  const tileCode = (r, c) => String.fromCharCode(97 + c) + (r + 1);

  function specialOwner(r, c) {
    for (const col of ['w', 'b']) {
      const t = RULES.special[col].tile;
      if (t[0] === r && t[1] === c) return col;
    }
    return null;
  }

  // Can `color` land on (r,c) in the current position?
  function canLandOn(s, color, r, c) {
    if (!inPlay(r, c) || s.board[r][c] !== null) return false;
    const sp = specialOwner(r, c);
    return !sp || sp === color;
  }

  /* ---------------- state ---------------- */

  function newBoard() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  }

  function initialState() {
    const board = newBoard();
    for (const [r, c, col] of START_PIECES) board[r][c] = col;
    return { board, turn: 'w', lost: { w: 0, b: 0 }, winner: null, passes: 0,
             last: null, note: '', stall: 0, coach: [], pending: null };
  }

  function cloneState(s) {
    return {
      board: s.board.map(row => row.slice()),
      turn: s.turn,
      lost: { ...s.lost },
      winner: s.winner,
      passes: s.passes,
      last: s.last,
      note: s.note,
      stall: s.stall,
      coach: s.coach.slice(),
      pending: s.pending ? [...s.pending] : null
    };
  }

  function countPieces(s, col) {
    let n = 0;
    for (const row of s.board) for (const v of row) if (v === col) n++;
    return n;
  }

  /* ---------------- move generation ----------------
     Move: { from, to, cap, type, bonus? }   bonus = { from, to } (optional) */

  function genMoves(s, color) {
    // Turn is continuing after a landing on a special tile: the bonus step is
    // mandatory — there is no skip. If no bonus tile is open the side passes.
    if (s.pending) {
      const [pr, pc] = s.pending;
      const out = [];
      for (const [dr, dc] of RULES.special[color].bonus) {
        if (canLandOn(s, color, pr + dr, pc + dc)) {
          out.push({ from: [pr, pc], to: [pr + dr, pc + dc], cap: null, type: 'bonus' });
        }
      }
      return out;
    }

    const enemy = opp(color);
    const k = RULES.captureLanding;
    const base = [];

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (s.board[r][c] !== color) continue;
        const from = [r, c];

        // A piece already standing on its own special tile has no moves.
        if (specialOwner(r, c) === color) continue;

        // Rule 1: diagonal step
        for (const [dr, dc] of DIAG) {
          if (canLandOn(s, color, r + dr, c + dc)) {
            base.push({ from, to: [r + dr, c + dc], cap: null, type: 'step' });
          }
        }

        // Bridge links
        for (const [tr, tc] of (LINK_ADJ.get(r * COLS + c) || [])) {
          if (canLandOn(s, color, tr, tc)) {
            base.push({ from, to: [tr, tc], cap: null, type: 'step' });
          }
        }

        // Rule 2 (hop) and capture
        for (const [dr, dc] of ALL8) {
          const jr = r + dr, jc = c + dc;
          if (!inPlay(jr, jc)) continue;
          const j = s.board[jr][jc];
          if (j === null) continue;

          if (j === enemy && dirIn(RULES.captureDirs, dr, dc)) {
            const lr = r + k * dr, lc = c + k * dc;
            if (canLandOn(s, color, lr, lc)) {
              base.push({ from, to: [lr, lc], cap: [jr, jc], type: 'capture' });
            }
            continue;
          }

          if (dr === 0 || dc === 0) continue;          // hops are diagonal only
          const lr = r + 2 * dr, lc = c + 2 * dc;
          if (!canLandOn(s, color, lr, lc)) continue;
          if (j === color && !RULES.allowHopOverFriendly) continue;
          if (j === enemy && !RULES.allowHopOverEnemy) continue;
          base.push({ from, to: [lr, lc], cap: null, type: 'hop' });
        }
      }
    }

    return base;
  }

  const moveKey = m => `${m.type}|${m.from}|${m.to}|${m.cap || ''}`;

  function applyMove(s, m) {
    const color = s.turn;

    // A bonus step ends the turn (it is mandatory, there is no skip).
    if (m.type === 'bonus') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      n.board[m.from[0]][m.from[1]] = null;
      n.board[m.to[0]][m.to[1]] = color;
      n.last = { from: m.from, to: m.to };
      n.pending = null;
      n.turn = opp(color);
      return n;
    }

    // Main move. Landing on your own special tile keeps the turn open for the bonus step.
    const n = applyMainMove(s, m);
    n.pending = null;
    if (!n.winner && specialOwner(m.to[0], m.to[1]) === color) {
      n.pending = [m.to[0], m.to[1]];
      n.turn = color;
    }
    return n;
  }

  function applyMainMove(s, m) {
    const color = s.turn;
    const n = cloneState(s);
    n.note = '';
    n.passes = 0;

    n.board[m.from[0]][m.from[1]] = null;
    if (m.cap) {
      const [cr, cc] = m.cap;
      n.lost[n.board[cr][cc]]++;
      n.board[cr][cc] = null;
    }
    n.board[m.to[0]][m.to[1]] = color;

    let finalTo = m.to;
    if (m.bonus) {
      n.board[m.to[0]][m.to[1]] = null;
      n.board[m.bonus.to[0]][m.bonus.to[1]] = color;
      finalTo = m.bonus.to;
    }

    n.last = { from: m.from, to: finalTo };

    // Stall counts every quiet turn, from the very start: camping is punished
    // by rule 3, so both sides must seek contact.
    n.stall = m.cap ? 0 : s.stall + 1;

    if (countPieces(n, opp(color)) === 0) {
      n.winner = color;
    } else if (n.stall >= RULES.stallLimit) {
      n.winner = 'draw';
      n.note = `No capture in ${RULES.stallLimit} turns. Draw.`;
    }
    n.turn = opp(color);
    return n;
  }

  // A side with no legal move passes. Two passes in a row = draw.
  // A pending bonus with no open bonus tile counts as a forced pass too.
  function normalize(s) {
    while (!s.winner && genMoves(s, s.turn).length === 0) {
      s.passes++;
      s.pending = null;
      if (s.passes >= 2) {
        s.winner = 'draw';
        s.note = 'Neither side has a legal move. Draw.';
        break;
      }
      const who = s.turn === 'w' ? 'White' : 'Black';
      s.note = `${who} has no legal move and passes.`;
      s.turn = opp(s.turn);
    }
    return s;
  }

  return {
    ROWS, COLS, LAYOUT, PLAY, START_PIECES, DIAG, ALL8, RULES, LEVELS,
    opp, inPlay, dirIn, same, tkey, tileCode, specialOwner, canLandOn,
    initialState, cloneState, countPieces, genMoves, moveKey,
    applyMove, applyMainMove, normalize
  };
})();
