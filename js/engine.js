/* =========================================================================
   Hopture engine — board geometry, rules, move generation, game state.
   Pure logic: no DOM, no rendering. Shared by human play, AI and coach.

   Cannon rules: a cannon cannot move normally. It only moves by itself
   while standing on a hatched tile or the bridge. On the bridge it moves
   like a crew piece; on its own hatched corner it gets a special move
   instead - an L-shaped leap over anything to an empty tile. Anywhere
   else its movement is being pushed: a crew piece standing right beside
   it (same row or column, never diagonal) shoves it one tile and steps
   into its tile. Each cannon fires once per game, straight ahead only
   (white fires right, black fires left); the first body in the line is
   hit, even your own, and cannon bodies can be hit too.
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

  // Living crew only: 4 per side. The white crew column nearest the bridge
  // (col 2) holds cannon / crew / cannon on rows 0 / 2 / 4; black mirrors on col 8.
  const START_PIECES = [
    [0, 0, 'w'], [2, 0, 'w'], [4, 0, 'w'], [2, 2, 'w'],
    [4, 8, 'b'], [4, 10, 'b'], [6, 8, 'b'], [6, 10, 'b'], [8, 8, 'b'], [8, 10, 'b']
  ];

  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const ALL8 = [...DIAG, ...ORTHO];
  // special-move leaps: knight-jump offsets (used only on a hatched corner)
  const LEAPS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];

  const RULES = {
    captureDirs: ALL8,            // capture from every direction by hopping
    captureLanding: 2,            // landing distance for a capture
    allowHopOverFriendly: true,   // diagonal hop over own piece = movement only
    allowHopOverEnemy: true,
    links: [[[4, 4], [4, 5]], [[4, 5], [4, 6]]],   // bridge links (sideways steps)
    bridgeTiles: [[4, 4], [4, 5], [4, 6]],          // the crossing zone (rendering)
    stallLimit: 50,               // quiet turns allowed before the game is a draw
    // Special corner tiles. Landing on your own one gives a mandatory bonus step.
    special: {
      w: { tile: [0, 4], bonus: [[0, -1], [1, 0]] },   // left or down
      b: { tile: [8, 6], bonus: [[0, 1], [-1, 0]] }    // right or up
    },
    // Tiles where a cannon "comes alive": the bridge crossing plus the two
    // hatched corners. Push a cannon onto one of these and it may make a
    // single normal move - once it leaves, it is stuck again forever.
    cannonSpots: [[4, 4], [4, 5], [4, 6], [0, 4], [8, 6]]
  };

  const LEVELS = {
    easy:   { depth: 2, ms: 400,  randomChance: 0.35 },
    medium: { depth: 3, ms: 900,  randomChance: 0 },
    hard:   { depth: 5, ms: 1200, randomChance: 0 }
  };

  const PLAY = LAYOUT.map(row => [...row].map(ch => ch === '#'));
  const CANNON_ACTIVE = new Set(RULES.cannonSpots.map(([r, c]) => r * COLS + c));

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

  // A cannon is stored as an object; crew pieces are the plain 'w'/'b' strings.
  const isCannon = v => !!v && typeof v === 'object';
  const pieceCol = v => (isCannon(v) ? v.col : v);
  const cannon = col => ({ c: 1, col, shot: 0, armed: 0, moved: 0 });
  const onCannonSpot = (r, c) => CANNON_ACTIVE.has(r * COLS + c);

  function specialOwner(r, c) {
    for (const col of ['w', 'b']) {
      const t = RULES.special[col].tile;
      if (t[0] === r && t[1] === c) return col;
    }
    return null;
  }

  // Can `color` land on (r,c) in the current position? (Cannons and crew use
  // the same rule: occupied tiles are out, the enemy corner is out.)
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
    board[0][2] = cannon('w');
    board[4][2] = cannon('w');
    board[4][8] = cannon('b');
    board[8][8] = cannon('b');
    return { board, turn: 'w', kills: { w: [], b: [] }, winner: null, passes: 0,
             last: null, note: '', stall: 0, coach: [], pending: null };
  }

  function cloneState(s) {
    return {
      board: s.board.map(row => row.map(v => (v && typeof v === 'object') ? { ...v } : v)),
      turn: s.turn,
      kills: { w: s.kills.w.slice(), b: s.kills.b.slice() },
      winner: s.winner,
      passes: s.passes,
      last: s.last,
      note: s.note,
      stall: s.stall,
      coach: s.coach.slice(),
      pending: s.pending ? [...s.pending] : null
    };
  }

  // Living pieces only - a cannon never counts toward material or the win.
  function countPieces(s, col) {
    let n = 0;
    for (const row of s.board) for (const v of row) if (v === col) n++;
    return n;
  }

  /* ---------------- move generation ----------------
     Move: { from, to, cap, type }  types:
       step | hop | capture | bonus   - crew pieces (as before)
       push                           - crew shoves its own cannon one tile;
                                        pusher and cannon both advance
                                        (m.cannon = { from, to })
       shot                           - cannon fires straight ahead once
       cmove                          - cannon's one-time normal move (bridge)
       cleap                          - cannon's special move on a hatched
                                        corner: L-shaped leap to an empty tile
     */

  function genCannonMoves(s, r, c, cn, out) {
    const color = cn.col;
    const from = [r, c];

    // One-time "came alive" move after being pushed onto an active tile.
    // Bridge tile: the cannon moves like a crew piece. Own hatched corner:
    // special move instead - an L-shaped leap to an empty tile, over
    // anything in between.
    if (cn.armed && !cn.moved && CANNON_ACTIVE.has(r * COLS + c)) {
      if (specialOwner(r, c) === color) {
        for (const [dr, dc] of LEAPS) {
          if (canLandOn(s, color, r + dr, c + dc)) {
            out.push({ from, to: [r + dr, c + dc], cap: null, type: 'cleap' });
          }
        }
      } else {
        for (const [dr, dc] of DIAG) {
          if (canLandOn(s, color, r + dr, c + dc)) {
            out.push({ from, to: [r + dr, c + dc], cap: null, type: 'cmove' });
          }
        }
        for (const [tr, tc] of (LINK_ADJ.get(r * COLS + c) || [])) {
          if (canLandOn(s, color, tr, tc)) {
            out.push({ from, to: [tr, tc], cap: null, type: 'cmove' });
          }
        }
        for (const [dr, dc] of ALL8) {
          const jr = r + dr, jc = c + dc;
          if (!inPlay(jr, jc)) continue;
          const j = s.board[jr][jc];
          if (!j) continue;

          if (pieceCol(j) === opp(color) && dirIn(RULES.captureDirs, dr, dc)) {
            const lr = r + 2 * dr, lc = c + 2 * dc;
            if (canLandOn(s, color, lr, lc)) {
              out.push({ from, to: [lr, lc], cap: [jr, jc], type: 'cmove' });   // crew or cannon
            }
            continue;
          }
          if (dr === 0 || dc === 0) continue;          // hops are diagonal only
          const lr = r + 2 * dr, lc = c + 2 * dc;
          if (!canLandOn(s, color, lr, lc)) continue;  // hop over own body (crew or cannon)
          out.push({ from, to: [lr, lc], cap: null, type: 'cmove' });
        }
      }
    }

    // The shot: once per game, straight ahead - white fires right, black
    // fires left. The first body in the line is hit whatever it is, even
    // your own piece, and cannon bodies are hit too.
    if (!cn.shot) {
      const dir = color === 'w' ? 1 : -1;
      for (let cc = c + dir; cc >= 0 && cc < COLS; cc += dir) {
        const j = s.board[r][cc];
        if (j) { out.push({ from, to: from, cap: [r, cc], type: 'shot', dir }); break; }
      }
    }
  }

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
        const v = s.board[r][c];
        if (!v || pieceCol(v) !== color) continue;
        const from = [r, c];

        if (isCannon(v)) {
          genCannonMoves(s, r, c, v, base);
          continue;
        }

        // A crew piece already standing on its own special tile has no moves.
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

          if (!isCannon(j) && j === enemy && dirIn(RULES.captureDirs, dr, dc)) {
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
          // a cannon body may always be hopped over - it is just dead weight
          base.push({ from, to: [lr, lc], cap: null, type: 'hop' });
        }

        // Rule 5: shove your own cannon. The pusher must stand directly
        // beside it - same row or column, never diagonally. Both advance:
        // the cannon slides one tile away from the pusher and the pusher
        // steps into the tile the cannon just left.
        for (const [dr, dc] of ORTHO) {
          const sr = r + dr, sc = c + dc;
          if (!inPlay(sr, sc)) continue;
          const j = s.board[sr][sc];
          if (!isCannon(j) || j.col !== color) continue;
          const lr = sr + dr, lc = sc + dc;
          if (!canLandOn(s, color, lr, lc)) continue;
          base.push({ from, to: [sr, sc], cap: null, type: 'push',
                      cannon: { from: [sr, sc], to: [lr, lc] } });
        }
      }
    }

    return base;
  }

  const moveKey = m => `${m.type}|${m.from}|${m.to}|${m.cap || ''}`;

  function finishTurn(n, color, quiet) {
    n.stall = quiet ? n.stall + 1 : 0;
    if (countPieces(n, opp(color)) === 0) {
      n.winner = color;
    } else if (countPieces(n, color) === 0) {
      n.winner = opp(color);            // a side can even shoot its last crew
    } else if (n.stall >= RULES.stallLimit) {
      n.winner = 'draw';
      n.note = `No capture in ${RULES.stallLimit} turns. Draw.`;
    }
    return n;
  }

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

    // Crew piece shoves its own cannon one tile along their shared row or
    // column. Both advance: the cannon slides one tile away and the pusher
    // steps into the tile the cannon just left.
    if (m.type === 'push') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const [pr, pc] = m.from;
      const [cfr, cfc] = m.cannon.from;
      const [ctr, ctc] = m.cannon.to;
      const cn = s.board[cfr][cfc];
      const nc = { ...cn };
      if (!nc.moved && CANNON_ACTIVE.has(ctr * COLS + ctc)) nc.armed = 1;
      n.board[cfr][cfc] = null;
      n.board[ctr][ctc] = nc;
      n.board[pr][pc] = null;
      n.board[cfr][cfc] = color;
      n.last = { from: m.from, to: m.cannon.to };
      finishTurn(n, color, true);
      if (!n.winner && specialOwner(cfr, cfc) === color) {
        n.pending = [cfr, cfc];          // pusher landed on its own corner
        n.turn = color;
      } else {
        n.turn = opp(color);
      }
      return n;
    }

    // Cannon broadside: the target (even your own piece) is removed, the
    // cannon stays exactly where it stands and can never fire again.
    if (m.type === 'shot') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const cn = s.board[m.from[0]][m.from[1]];
      const [cr, cc] = m.cap;
      n.kills[color].push(pieceCol(s.board[cr][cc]));
      n.board[cr][cc] = null;
      n.board[m.from[0]][m.from[1]] = { ...cn, shot: 1 };
      n.last = { from: m.from, to: [cr, cc] };
      finishTurn(n, color, false);
      n.turn = opp(color);
      return n;
    }

    // Cannon's one-time move off an active tile: normal move on the bridge,
    // special L-leap on its own hatched corner. Either way it ends up stuck
    // again afterwards (armed: 0, moved: 1).
    if (m.type === 'cmove' || m.type === 'cleap') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const cn = s.board[m.from[0]][m.from[1]];
      n.board[m.from[0]][m.from[1]] = null;
      if (m.cap) {
        const [cr, cc] = m.cap;
        n.kills[color].push(pieceCol(s.board[cr][cc]));
        n.board[cr][cc] = null;
      }
      n.board[m.to[0]][m.to[1]] = { ...cn, armed: 0, moved: 1 };
      n.last = { from: m.from, to: m.to };
      finishTurn(n, color, !m.cap);
      n.turn = opp(color);
      return n;
    }

    // Main crew move. Landing on your own special tile keeps the turn open
    // for the mandatory bonus step.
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
      n.kills[color].push(pieceCol(n.board[cr][cc]));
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

    finishTurn(n, color, !m.cap);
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
    ROWS, COLS, LAYOUT, PLAY, START_PIECES, DIAG, ORTHO, ALL8, RULES, LEVELS,
    opp, inPlay, dirIn, same, tkey, tileCode, specialOwner, canLandOn,
    isCannon, pieceCol, onCannonSpot,
    initialState, cloneState, countPieces, genMoves, moveKey,
    applyMove, applyMainMove, normalize
  };
})();
