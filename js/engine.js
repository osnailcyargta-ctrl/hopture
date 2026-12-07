/* =========================================================================
   Hopture engine — board geometry, rules, move generation, game state.
   Pure logic: no DOM, no rendering. Shared by human play, AI and coach.

   Cannon rules: a cannon cannot move normally. Its primary movement is
   being pushed: a crew piece standing right beside it (same row or
   column, never diagonal) shoves it one tile and steps into its tile.
   While it stands on the bridge or a hatched tile it can move by itself
   like a crew piece. Landing on its own hatched corner - by push or by
   its own step - earns the mandatory bonus step in that same turn: the
   same fixed step pair every piece gets (White straight left or down,
   Black straight right or up), so the side simply moves twice.
   Each cannon fires once per game, straight ahead only (white fires
   right, black fires left); the first body in the line is hit, even
   your own, and cannon bodies can be hit too.

   Pull: whenever a crew piece stands beside its own cannon it may also
   PULL it: the piece steps one tile back (away from the cannon, along
   their shared row or column) and the cannon follows into the tile the
   piece just left. Push advances the pair, pull retreats it - so a
   cannon with a blocked tile ahead never has to stay stuck.

   Custom pieces (dev tool): pieces of kind 'custom' read their whole
   behaviour from an interpreted definition (window.HoptureCustom):
   movement kinds, capture directions and skills with a turn cooldown
   and a real-time timer. They count as crew for the win condition and
   can be captured like crew - unless a shield skill is running.

   Long hop (secret alternative movement): any crew piece may make ONE
   single hop along a straight diagonal line over TWO enemy bodies,
   landing straight behind the second one. One hop, not two hops in a
   row; nothing is captured. Cannons can never long-hop. Never written
   in the rules page, never specially highlighted - found only by play.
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
    // Tiles where a cannon can move by itself: the bridge crossing plus
    // the two hatched corners. Pushing is the only way to get it there.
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

  // A cannon or a custom piece is stored as an object; crew pieces are the
  // plain 'w'/'b' strings.
  const isCannon = v => !!v && typeof v === 'object' && v.kind !== 'custom';
  const isCustom = v => !!v && typeof v === 'object' && v.kind === 'custom';
  const pieceCol = v => (v && typeof v === 'object' ? v.col : v);
  const cannon = col => ({ kind: 'cannon', c: 1, col, shot: 0 });
  const custom = (col, defId) => ({ kind: 'custom', col, def: defId, cd: 0, shieldUntil: 0 });
  const onCannonSpot = (r, c) => CANNON_ACTIVE.has(r * COLS + c);

  // A shield skill makes a piece uncapturable for a few real seconds.
  const isShielded = (v, now) =>
    isCustom(v) && (v.shieldUntil || 0) > (now === undefined ? Date.now() : now);

  // Can `v` be captured by a hop / slide / snipe of `color`? Enemy crew yes,
  // enemy custom pieces yes (unless shielded), cannons never.
  function capturable(v, color, now) {
    const e = opp(color);
    if (v === e) return true;
    return isCustom(v) && v.col === e && !isShielded(v, now);
  }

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
      board: s.board.map(row => row.map(v => (v && typeof v === 'object') ? { ...v } : v)),  // custom cd/shieldUntil ride along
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
  // Custom pieces are crew: they count, they can win and lose the game.
  function countPieces(s, col) {
    let n = 0;
    for (const row of s.board) {
      for (const v of row) {
        if (v === col) n++;
        else if (isCustom(v) && v.col === col) n++;
      }
    }
    return n;
  }

  /* ---------------- move generation ----------------
     Move: { from, to, cap, type }  types:
       step | hop | capture | bonus   - crew pieces (as before)
       hop2                           - SECRET alternative movement for crew:
                                        ONE single hop over two enemy bodies
                                        lined up on a straight diagonal
                                        (no capture, never advertised)
       push                           - crew shoves its own cannon one tile;
                                        pusher and cannon both advance
                                        (m.cannon = { from, to })
       shot                           - cannon fires straight ahead once
       cmove                          - cannon's own move while it stands on
                                        the bridge or a hatched tile
       cbonus                         - the cannon's bonus step: the same
                                        fixed step pair as a crew bonus,
                                        in the same turn it took the corner
     */

  // The cannon's own move set - exactly the crew move set: diagonal steps,
  // bridge links, diagonal hops and hop-captures (a capture can hit a
  // cannon too). Used while the cannon stands on the bridge or a hatched
  // tile. A cannon can never long-hop over two enemy bodies.
  function genCannonNormal(s, r, c, color, out, type) {
    for (const [dr, dc] of DIAG) {
      if (canLandOn(s, color, r + dr, c + dc)) {
        out.push({ from: [r, c], to: [r + dr, c + dc], cap: null, type });
      }
    }
    for (const [tr, tc] of (LINK_ADJ.get(r * COLS + c) || [])) {
      if (canLandOn(s, color, tr, tc)) {
        out.push({ from: [r, c], to: [tr, tc], cap: null, type });
      }
    }
    for (const [dr, dc] of ALL8) {
      const jr = r + dr, jc = c + dc;
      if (!inPlay(jr, jc)) continue;
      const j = s.board[jr][jc];
      if (!j) continue;

      if (pieceCol(j) === opp(color) && !isShielded(j) && dirIn(RULES.captureDirs, dr, dc)) {
        const lr = r + 2 * dr, lc = c + 2 * dc;
        if (canLandOn(s, color, lr, lc)) {
          out.push({ from: [r, c], to: [lr, lc], cap: [jr, jc], type });   // crew, custom or cannon
        }
        continue;
      }
      if (dr === 0 || dc === 0) continue;          // hops are diagonal only
      const lr = r + 2 * dr, lc = c + 2 * dc;
      if (!canLandOn(s, color, lr, lc)) continue;  // hop over own body (crew or cannon)
      out.push({ from: [r, c], to: [lr, lc], cap: null, type });
    }
  }

  function genCannonMoves(s, r, c, cn, out) {
    const color = cn.col;
    const from = [r, c];

    // While it stands on the bridge or a hatched tile the cannon moves by
    // itself like a crew piece. Anywhere else its only movement is a push.
    if (CANNON_ACTIVE.has(r * COLS + c)) {
      genCannonNormal(s, r, c, color, out, 'cmove');
    }

    // The shot: once per game, straight ahead - white fires right, black
    // fires left. The first body in the line is hit whatever it is, even
    // your own piece, and cannon bodies are hit too.
    if (!cn.shot) {
      const dir = color === 'w' ? 1 : -1;
      for (let cc = c + dir; cc >= 0 && cc < COLS; cc += dir) {
        const j = s.board[r][cc];
        if (j) {
          if (isShielded(j)) break;    // a shielded body stops the shot cold
          out.push({ from, to: from, cap: [r, cc], type: 'shot', dir }); break;
        }
      }
    }
  }

  /* ---------------- custom pieces ----------------
     Their whole behaviour lives in an interpreted definition from
     window.HoptureCustom: movement kinds (step / hop / slide), capture
     directions and skills (blink, dash, snipe, shield) with a turn
     cooldown. A missing definition degrades to plain diagonal steps so
     the piece can never softlock the game. */

  function genCustomMoves(s, r, c, pc, out) {
    const color = pc.col;
    const reg = (typeof window !== 'undefined' && window.HoptureCustom) || null;
    const def = reg ? reg.get(pc.def) : null;
    const from = [r, c];

    if (!def) {
      for (const [dr, dc] of DIAG) {
        if (canLandOn(s, color, r + dr, c + dc)) {
          out.push({ from, to: [r + dr, c + dc], cap: null, type: 'step' });
        }
      }
      return;
    }

    const dirsOf = d => (d === 'diag' ? DIAG : d === 'orth' ? ORTHO : ALL8);

    for (const mv of def.moves) {
      const dirs = dirsOf(mv.dirs);
      if (mv.kind === 'step') {
        for (const [dr, dc] of dirs) {
          if (canLandOn(s, color, r + dr, c + dc)) {
            out.push({ from, to: [r + dr, c + dc], cap: null, type: 'step' });
          }
        }
      } else if (mv.kind === 'hop') {
        for (const [dr, dc] of dirs) {
          const jr = r + dr, jc = c + dc;
          if (!inPlay(jr, jc) || s.board[jr][jc] === null) continue;
          const lr = r + 2 * dr, lc = c + 2 * dc;
          if (canLandOn(s, color, lr, lc)) {
            out.push({ from, to: [lr, lc], cap: null, type: 'hop' });
          }
        }
      } else if (mv.kind === 'slide') {
        for (const [dr, dc] of dirs) {
          for (let i = 1; i <= mv.n; i++) {
            const tr = r + i * dr, tc = c + i * dc;
            if (!inPlay(tr, tc)) break;
            const v = s.board[tr][tc];
            if (v === null) {
              out.push({ from, to: [tr, tc], cap: null, type: 'slide' });
              continue;
            }
            if (capturable(v, color)) {
              out.push({ from, to: [tr, tc], cap: [tr, tc], type: 'slide' });
            }
            break;                       // the first body always stops the slide
          }
        }
      }
    }

    // Hop-capture, the same shape as the crew capture (never cannons).
    if (def.capture !== 'none') {
      for (const [dr, dc] of dirsOf(def.capture)) {
        const jr = r + dr, jc = c + dc;
        if (!inPlay(jr, jc)) continue;
        if (!capturable(s.board[jr][jc], color)) continue;
        const lr = r + 2 * dr, lc = c + 2 * dc;
        if (canLandOn(s, color, lr, lc)) {
          out.push({ from, to: [lr, lc], cap: [jr, jc], type: 'capture' });
        }
      }
    }

    // Skills: usable while the piece's cooldown is at zero. blink and dash
    // move the piece, snipe captures at range without moving, shield makes
    // it uncapturable for `timer` real seconds.
    def.skills.forEach((sk, si) => {
      if ((pc.cd || 0) > 0) return;
      if (sk.effect === 'blink') {
        const R = sk.arg || 2;
        for (let dr = -R; dr <= R; dr++) {
          for (let dc = -R; dc <= R; dc++) {
            if (!dr && !dc) continue;
            if (canLandOn(s, color, r + dr, c + dc)) {
              out.push({ from, to: [r + dr, c + dc], cap: null, type: 'skill', skill: si });
            }
          }
        }
      } else if (sk.effect === 'dash') {
        const R = sk.arg || 3;
        for (const [dr, dc] of ALL8) {
          for (let i = 1; i <= R; i++) {
            const tr = r + i * dr, tc = c + i * dc;
            if (!inPlay(tr, tc)) break;
            if (s.board[tr][tc] === null) {
              out.push({ from, to: [tr, tc], cap: null, type: 'skill', skill: si });
              continue;
            }
            break;
          }
        }
      } else if (sk.effect === 'snipe') {
        const R = sk.arg || 2;
        for (const [dr, dc] of ALL8) {
          for (let i = 1; i <= R; i++) {
            const tr = r + i * dr, tc = c + i * dc;
            if (!inPlay(tr, tc)) break;
            const v = s.board[tr][tc];
            if (v === null) continue;
            if (capturable(v, color)) {
              out.push({ from, to: from, cap: [tr, tc], type: 'skill', skill: si });
            }
            break;
          }
        }
      } else if (sk.effect === 'shield') {
        if (!isShielded(pc)) {
          out.push({ from, to: from, cap: null, type: 'skill', skill: si });
        }
      }
    });
  }

  function genMoves(s, color) {
    // Pending bonus step (crew or cannon): both use the SAME fixed step
    // pair - White steps straight left or down, Black straight right or
    // up - exactly like every other bonus step. One tile onto an empty
    // tile, no capture, no skipping. It happens right in this turn.
    if (s.pending) {
      const [pr, pc] = s.pending;
      const out = [];
      const cn = isCannon(s.board[pr][pc]);
      for (const [dr, dc] of RULES.special[color].bonus) {
        if (canLandOn(s, color, pr + dr, pc + dc)) {
          out.push({ from: [pr, pc], to: [pr + dr, pc + dc], cap: null,
                     type: cn ? 'cbonus' : 'bonus' });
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

        // A custom piece is played straight from its definition.
        if (isCustom(v)) {
          if (specialOwner(r, c) !== color) genCustomMoves(s, r, c, v, base);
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

          if (!isCannon(j) && capturable(j, color) && dirIn(RULES.captureDirs, dr, dc)) {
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

        // Alternative movement: ONE single hop over two enemy bodies lined
        // up diagonally, landing straight behind the second one. One hop,
        // not two hops in a row - and nothing is captured.
        for (const [dr, dc] of DIAG) {
          const e1 = inPlay(r + dr, c + dc) ? s.board[r + dr][c + dc] : null;
          const e2 = inPlay(r + 2 * dr, c + 2 * dc) ? s.board[r + 2 * dr][c + 2 * dc] : null;
          if (!e1 || !e2 || pieceCol(e1) !== enemy || pieceCol(e2) !== enemy) continue;
          if (canLandOn(s, color, r + 3 * dr, c + 3 * dc)) {
            base.push({ from, to: [r + 3 * dr, c + 3 * dc], cap: null, type: 'hop2' });
          }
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

        // Rule 5b: pull your own cannon. Same shared row or column, but
        // backwards: the piece steps one tile away from the cannon and the
        // cannon follows into the tile the piece just left. Push advances
        // the pair, pull retreats it - a cannon with a blocked tile ahead
        // can always be pulled back instead, so it is never stuck.
        for (const [dr, dc] of ORTHO) {
          const sr = r + dr, sc = c + dc;
          if (!inPlay(sr, sc)) continue;
          const j = s.board[sr][sc];
          if (!isCannon(j) || j.col !== color) continue;
          const br = r - dr, bc = c - dc;
          if (!canLandOn(s, color, br, bc)) continue;
          base.push({ from, to: [br, bc], cap: null, type: 'pull',
                      cannon: { from: [sr, sc], to: [r, c] } });
        }
      }
    }

    return base;
  }

  const moveKey = m => `${m.type}|${m.from}|${m.to}|${m.cap || ''}`;

  // Every custom piece's skill cooldown ticks down once per turn played
  // (either side). A skill sets cooldown+1, so it ticks to its full value
  // at the end of the very move that used it.
  function tickCooldowns(s) {
    for (const row of s.board) {
      for (const v of row) {
        if (v && typeof v === 'object' && v.kind === 'custom' && (v.cd || 0) > 0) v.cd--;
      }
    }
  }

  function finishTurn(n, color, quiet) {
    tickCooldowns(n);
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

    // A bonus step ends the turn right away: it is mandatory, there is no
    // skip, and the turn simply moves on to the opponent.
    if (m.type === 'bonus') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      n.board[m.from[0]][m.from[1]] = null;
      n.board[m.to[0]][m.to[1]] = color;
      n.last = { from: m.from, to: m.to };
      n.pending = null;
      finishTurn(n, color, true);
      n.turn = opp(color);
      return n;
    }

    // Crew piece shoves its own cannon one tile along their shared row or
    // column. Both advance: the cannon slides one tile away and the pusher
    // steps into the tile the cannon just left. If the push drops the
    // cannon onto its own hatched corner, the cannon gets its bonus move
    // in this same turn; if the pusher instead lands on its own corner,
    // the pusher gets the crew bonus step.
    if (m.type === 'push') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const [pr, pc] = m.from;
      const [cfr, cfc] = m.cannon.from;
      const [ctr, ctc] = m.cannon.to;
      const cn = s.board[cfr][cfc];
      n.board[cfr][cfc] = null;
      n.board[ctr][ctc] = { ...cn };
      n.board[pr][pc] = null;
      n.board[cfr][cfc] = color;
      n.last = { from: m.from, to: m.cannon.to };
      finishTurn(n, color, true);
      if (!n.winner && specialOwner(ctr, ctc) === color) {
        n.pending = [ctr, ctc];          // cannon dropped onto its own corner
        n.turn = color;
      } else if (!n.winner && specialOwner(cfr, cfc) === color) {
        n.pending = [cfr, cfc];          // pusher landed on its own corner
        n.turn = color;
      } else {
        n.turn = opp(color);
      }
      return n;
    }

    // Pull: the mirror of the push. The piece retreats one tile away from
    // its own cannon and the cannon follows into the tile the piece just
    // left, so the pair falls back together and the cannon never sits
    // stuck behind a blocked tile. Corner bonuses apply exactly like a
    // push: cannon onto its own corner, or the retreating piece onto its.
    if (m.type === 'pull') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const [pr, pc] = m.from;              // the piece's tile - the cannon lands here
      const [tr, tc] = m.to;                // the piece retreats here
      const [cfr, cfc] = m.cannon.from;
      const cn = s.board[cfr][cfc];
      n.board[cfr][cfc] = null;
      n.board[pr][pc] = null;
      n.board[tr][tc] = color;
      n.board[pr][pc] = { ...cn };
      n.last = { from: m.from, to: m.to };
      finishTurn(n, color, true);
      if (!n.winner && specialOwner(pr, pc) === color) {
        n.pending = [pr, pc];               // cannon pulled onto its own corner
        n.turn = color;
      } else if (!n.winner && specialOwner(tr, tc) === color) {
        n.pending = [tr, tc];               // the retreating piece hit its own corner
        n.turn = color;
      } else {
        n.turn = opp(color);
      }
      return n;
    }

    // Custom piece skill: blink / dash relocate the piece, snipe removes a
    // piece at range without moving, shield wraps it for a few real
    // seconds. Using a skill starts its cooldown.
    if (m.type === 'skill') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const [fr, fc] = m.from;
      const pc = { ...s.board[fr][fc] };
      const reg = (typeof window !== 'undefined' && window.HoptureCustom) || null;
      const def = reg ? reg.get(pc.def) : null;
      const sk = (def && def.skills[m.skill]) || null;
      if (sk) pc.cd = (sk.cooldown || 0) + 1;
      if (m.cap) {
        const [cr, cc] = m.cap;
        n.kills[color].push(pieceCol(s.board[cr][cc]));
        n.board[cr][cc] = null;
      }
      n.board[fr][fc] = null;
      n.board[m.to[0]][m.to[1]] = pc;
      if (sk && sk.effect === 'shield') {
        pc.shieldUntil = Date.now() + (sk.timer || sk.arg || 5) * 1000;
      }
      n.last = { from: m.from, to: m.to };
      finishTurn(n, color, !m.cap);
      n.turn = opp(color);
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

    // The cannon's own move: a normal move while it stands on the bridge
    // or a hatched tile ('cmove'), or its bonus move in the same turn a
    // push dropped it onto its own hatched corner ('cbonus').
    if (m.type === 'cmove' || m.type === 'cbonus') {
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
      n.board[m.to[0]][m.to[1]] = { ...cn };
      n.last = { from: m.from, to: m.to };
      n.pending = null;
      finishTurn(n, color, !m.cap);
      // A cannon that WALKS onto its own hatched corner (its own move, not
      // the bonus step) earns the same mandatory bonus step a crew piece
      // would get - same turn, then the turn ends.
      if (m.type === 'cmove' && !n.winner && specialOwner(m.to[0], m.to[1]) === color) {
        n.pending = [m.to[0], m.to[1]];
        n.turn = color;
      } else {
        n.turn = opp(color);
      }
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
    isCannon, isCustom, isShielded, capturable, pieceCol, onCannonSpot,
    makeCannon: cannon, makeCustom: custom,
    initialState, cloneState, countPieces, genMoves, moveKey,
    applyMove, applyMainMove, normalize
  };
})();
