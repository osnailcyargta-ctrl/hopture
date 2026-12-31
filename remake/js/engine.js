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
   behaviour from a C-style script (the Hopture Piece Language, interpreted
   by window.HoptureCustom): directions like Dir.Forward, movement primitives
   step/jump/run/fly, capture rules and skills (teleport, spawn, swap,
   strike, fire, shield) with turn cooldowns and real-time timers. A missing
   definition degrades to plain diagonal steps so the piece can never
   softlock the game.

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
  // Crew that carries a twist (armor, bomb, crown) is { kind: 'crew', col, ... }.
  const isCannon = v => !!v && typeof v === 'object' && v.kind === 'cannon';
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
    return !!v && pieceCol(v) === opp(color) && !isCannon(v) && !isShielded(v, now);
  }

  /* ---------------- twists: the 20 optional rules ----------------
     s.mods is a plain { id: true } object that never changes during a game.
     Every twist is pure state logic, so the search plays them correctly. */

  const TWISTS = [
    ['chain', "Boarding Party", 'Keep capturing with the same crew while a target is in reach.'],
    ['atomic', "Powder Blast", 'Captures explode and kill all crew around the victim. The captor survives.'],
    ['traitor', "Press Gang", 'Captured crew are forced onto your side. The second capture kills them.'],
    ['flying', "Rope Swing", 'Capture from any distance down a clear line.'],
    ['skewer', "Cutlass Sweep", 'Jump two enemies in a row and take both.'],
    ['ring', "Walk the Plank", 'Shove an enemy overboard when the edge is right behind it.'],
    ['armor', "Iron Rim", 'Every crew survives its first hit.'],
    ['bomb', "Powder Keg", 'One crew per side carries a keg. Whoever hops it dies too.'],
    ['grave', "X Marks the Spot", 'Each capture leaves a trap on the tile of the victim.'],
    ['must', "No Quarter", 'If you can capture, you must.'],
    ['reload', "Powder Monkey", 'Every hop capture reloads your cannons.'],
    ['salvo', "Broadside", 'Cannons carry three shots.'],
    ['rail', "Chain Shot", 'Cannon shots pierce every crew in the row and stop at a cannon.'],
    ['revive', "Fresh Recruits", 'Every second kill brings one of your crew back.'],
    ['double', "Fair Wind", 'Two moves per turn. White opens with one.'],
    ['last', "Last Pirate", 'Your last crew moves twice per turn.'],
    ['crown', "Captain's Hat", 'Reach the far column behind the enemy to slide any distance, any direction.'],
    ['portal', "Whirlpools", 'Enter one, exit the other. Enemy crew on the exit get crushed.'],
    ['hill', "Raise the Flag", 'Hold the bridge center through three enemy turns to win.'],
    ['fall', "Sinking Ship", 'The outer tiles fall away, two at a time.']
  ].map(([id, name, desc]) => ({ id, name, desc }));

  const PORTALS = [[2, 4], [6, 6]];
  const HILL = [4, 5];
  const HILL_GOAL = 3;
  const BOMBERS = [[2, 2], [6, 8]];
  const FALL_FROM = 8, FALL_EVERY = 4, FALL_KEEP = 15;

  // Mirrored tile pairs, farthest from the bridge first.
  const FALL_ORDER = (() => {
    const pairs = [];
    let left = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!PLAY[r][c]) continue;
        left++;
        if (r * COLS + c < 4 * COLS + 5) pairs.push([[r, c], [8 - r, 10 - c]]);
      }
    }
    const d = ([[r, c]]) => Math.hypot(r - 4, c - 5);
    pairs.sort((a, b) => d(b) - d(a));
    return pairs.slice(0, Math.floor((left - FALL_KEEP) / 2));
  })();

  const isHole = (s, r, c) => s.holes.length > 0 && s.holes.includes(r * COLS + c);
  const nextFall = s => (s.mods.fall && FALL_ORDER[s.holes.length / 2]) || [];
  const canFire = (s, cn) => cn.shot < (s.mods.salvo ? 3 : 1);
  const extraMoves = (s, col) =>
    (s.mods.double ? 1 : 0) + (s.mods.last && countPieces(s, col) === 1 ? 1 : 0);

  // Hit the body on `at`. Returns true when it left the board.
  // how: hop | edge | shot | blast | mine | void
  function strike(n, by, at, how) {
    const [r, c] = at;
    const v = n.board[r][c];
    if (!v) return false;
    if (v.armor && how !== 'void' && how !== 'edge') {
      n.board[r][c] = { ...v, armor: 0 };
      n.fx.push({ t: 'armor', at });
      return false;
    }
    n.kills[by].push(pieceCol(v));
    if (n.mods.traitor && how === 'hop' && !v.turned) {
      n.board[r][c] = { ...(typeof v === 'object' ? v : { kind: 'crew' }), col: by, turned: 1 };
      n.fx.push({ t: 'turn', at });
      return false;
    }
    n.board[r][c] = null;
    n.fx.push({ t: 'die', at, v, how });
    if (n.mods.grave && how === 'hop') n.mines.push(r * COLS + c);
    return true;
  }

  // Everything a move sets off after the bodies have moved.
  function runTwists(n, color, m, killsBefore) {
    const foe = opp(color);
    const isHop = m.type === 'capture' || m.type === 'ringout';
    n.at = m.type === 'skill' ? n.last.to : m.to;

    if (isHop) {
      const victims = m.caps || [m.cap];
      const boom = n.fx.some(e => e.t === 'die' && e.v.bomb);
      if (n.mods.atomic) {
        for (const [vr, vc] of victims) {
          n.fx.push({ t: 'blast', at: [vr, vc] });
          for (const [dr, dc] of ALL8) {
            const a = [vr + dr, vc + dc];
            if (!inPlay(...a) || same(a, n.at) || victims.some(x => same(x, a))) continue;
            const v = n.board[a[0]][a[1]];
            if (v && !isCannon(v) && !isShielded(v)) strike(n, color, a, 'blast');
          }
        }
      }
      if (boom) {
        n.fx.push({ t: 'blast', at: n.at });
        strike(n, foe, n.at, 'blast');
      }
      if (n.mods.reload) {
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
          const v = n.board[r][c];
          if (isCannon(v) && v.col === color && v.shot) {
            v.shot = 0;
            n.fx.push({ t: 'reload', at: [r, c] });
          }
        }
      }
    }

    const landed = same(m.from, m.to) ? [] : [n.at];
    if (m.cannon) landed.push(m.cannon.to);
    for (const at of landed) {
      const k = tkey(at), mi = n.mines.indexOf(k);
      if (mi >= 0 && n.board[at[0]][at[1]]) {
        n.mines.splice(mi, 1);
        n.fx.push({ t: 'blast', at });
        if (!isCannon(n.board[at[0]][at[1]])) strike(n, foe, at, 'mine');
      }
      const v = n.board[at[0]][at[1]];
      if (!v) continue;
      if (n.mods.portal) {
        const pi = PORTALS.findIndex(p => same(p, at));
        if (pi >= 0) {
          const out = PORTALS[1 - pi];
          if (capturable(n.board[out[0]][out[1]], color)) strike(n, color, out, 'blast');
          if (n.board[out[0]][out[1]] === null && !isHole(n, ...out)) {
            n.board[at[0]][at[1]] = null;
            n.board[out[0]][out[1]] = v;
            n.fx.push({ t: 'portal', from: at, to: out });
            if (at === n.at) n.at = out;
          }
        }
      }
    }

    if (n.mods.crown) {
      const [r, c] = n.at;
      const v = n.board[r][c];
      const crew = typeof v === 'string' || (v && v.kind === 'crew');
      if (crew && !v.king && pieceCol(v) === color && c === (color === 'w' ? COLS - 1 : 0)) {
        n.board[r][c] = { ...(typeof v === 'object' ? v : { kind: 'crew', col: v }), king: 1 };
        n.fx.push({ t: 'crown', at: [r, c] });
      }
    }

    if (n.mods.revive) {
      const taken = list => list.filter(v => v === foe).length;
      const due = Math.floor(taken(n.kills[color]) / 2) - Math.floor(killsBefore / 2);
      for (let i = 0; i < due && countPieces(n, color) < 4; i++) {
        const spot = START_PIECES.find(([r, c, col]) => col === color && canLandOn(n, color, r, c));
        if (!spot) break;
        n.board[spot[0]][spot[1]] = color;
        n.fx.push({ t: 'revive', at: [spot[0], spot[1]] });
      }
    }

    if (n.mods.fall && n.turnNo >= FALL_FROM && n.turnNo % FALL_EVERY === 0) {
      for (const at of nextFall(n).slice()) {
        n.fx.push({ t: 'fall', at });
        strike(n, foe, at, 'void');
      }
      const pair = nextFall(n);
      for (const at of pair) n.holes = n.holes.concat(tkey(at));
      n.mines = n.mines.filter(k => !n.holes.includes(k));
    }
  }

  function hasHop(s, color, at) {
    return genMoves(s, color).some(m => same(m.from, at) && (m.type === 'capture' || m.type === 'ringout'));
  }

  // Decides who moves next once the base rules have run.
  function settle(n, color, m) {
    n.chain = null;
    if (n.winner) return n;
    if (n.pending && pieceCol(n.board[n.pending[0]][n.pending[1]]) !== color) {
      n.pending = null;
      n.turn = opp(color);
    }
    if (n.pending) return n;

    if (n.mods.chain && (m.type === 'capture' || m.type === 'ringout')) {
      const v = n.board[n.at[0]][n.at[1]];
      if (v && pieceCol(v) === color && hasHop(n, color, n.at)) {
        n.chain = n.at;
        n.turn = color;
        return n;
      }
    }
    if (n.left > 0) {
      n.left--;
      n.turn = color;
      return n;
    }
    n.left = extraMoves(n, n.turn);

    if (n.mods.hill) {
      const v = n.board[HILL[0]][HILL[1]];
      const col = v && !isCannon(v) ? pieceCol(v) : null;
      if (!col) n.hill = null;
      else if (!n.hill || n.hill.col !== col) n.hill = { col, n: 0 };
      else if (col !== color) {
        n.hill = { col, n: n.hill.n + 1 };
        if (n.hill.n >= HILL_GOAL) { n.winner = col; n.note = 'by holding the bridge'; }
      }
    }
    return n;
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
    if (!inPlay(r, c) || s.board[r][c] !== null || isHole(s, r, c)) return false;
    const sp = specialOwner(r, c);
    return !sp || sp === color;
  }

  /* ---------------- state ---------------- */

  function newBoard() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  }

  function initialState(mods) {
    const board = newBoard();
    mods = mods || {};
    for (const [r, c, col] of START_PIECES) board[r][c] = col;
    board[0][2] = cannon('w');
    board[4][2] = cannon('w');
    board[4][8] = cannon('b');
    board[8][8] = cannon('b');
    if (mods.armor || mods.bomb) {
      for (const [r, c] of START_PIECES) {
        if (isCannon(board[r][c])) continue;
        const bomb = mods.bomb && BOMBERS.some(b => same(b, [r, c])) ? 1 : 0;
        if (mods.armor || bomb) board[r][c] = { kind: 'crew', col: board[r][c], armor: mods.armor ? 1 : 0, bomb };
      }
    }
    return { mods, holes: [], mines: [], hill: null, chain: null, left: 0, fx: [], at: null,
             board, turn: 'w', kills: { w: [], b: [] }, winner: null, passes: 0,
             last: null, note: '', stall: 0, coach: [], pending: null, turnNo: 0 };
  }

  function cloneState(s) {
    return {
      board: s.board.map(row => row.map(v => (v && typeof v === 'object') ? { ...v } : v)),  // custom cd/shieldUntil ride along
      mods: s.mods,
      holes: s.holes,
      mines: s.mines.slice(),
      hill: s.hill,
      chain: s.chain,
      left: s.left,
      fx: [],
      at: null,
      turn: s.turn,
      kills: { w: s.kills.w.slice(), b: s.kills.b.slice() },
      winner: s.winner,
      passes: s.passes,
      last: s.last,
      note: s.note,
      stall: s.stall,
      turnNo: s.turnNo || 0,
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
        if (v && !isCannon(v) && pieceCol(v) === col) n++;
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

  // The cannon's own move set - the crew move set minus EVERY hop: diagonal
  // steps and bridge links only, no hop movement and no hop-capture. The
  // cannon's only attack is its shot (and crew push/pull to reposition it).
  // Used while the cannon stands on the bridge or a hatched tile. A cannon
  // can also never long-hop over two enemy bodies.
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
    if (canFire(s, cn)) {
      const caps = [];
      const dir = color === 'w' ? 1 : -1;
      for (let cc = c + dir; cc >= 0 && cc < COLS; cc += dir) {
        const j = s.board[r][cc];
        if (j) {
          if (isShielded(j)) break;    // a shielded body stops the shot cold
          caps.push([r, cc]);
          if (!s.mods.rail || isCannon(j)) break;
        }
      }
      if (caps.length) {
        const m = { from, to: from, cap: caps[0], type: 'shot', dir };
        if (caps.length > 1) m.caps = caps;
        out.push(m);
      }
    }
  }

  /* ---------------- custom pieces ----------------
     Their whole behaviour lives in an interpreted definition from
     window.HoptureCustom: movement kinds (step / hop / slide), capture
     directions and skills (blink, dash, snipe, shield) with a turn
     cooldown. A missing definition degrades to plain diagonal steps so
     the piece can never softlock the game. */

  // The whole behaviour of a custom piece lives in its Hopture Piece
  // Language script (js/custom.js). Missing or broken script: degrade to
  // plain diagonal steps so the piece can never softlock the game.
  function genCustomMoves(s, r, c, pc, out) {
    const reg = (typeof window !== 'undefined' && window.HoptureCustom) || null;
    const def = reg ? reg.get(pc.def) : null;
    if (!def || !def.ok) {
      const color = pc.col;
      for (const [dr, dc] of DIAG) {
        if (canLandOn(s, color, r + dr, c + dc)) {
          out.push({ from: [r, c], to: [r + dr, c + dc], cap: null, type: 'step' });
        }
      }
      return;
    }
    reg.genMovesInto(s, r, c, pc, out);
  }

  function genMoves(s, color) {
    let out = genBase(s, color);
    if (s.pending && s.turn === color) return out;
    if (s.holes.length) out = out.filter(m => !isHole(s, m.to[0], m.to[1]));
    if (s.chain && s.turn === color) {
      return out.filter(m => same(m.from, s.chain) && (m.type === 'capture' || m.type === 'ringout'));
    }
    if (s.mods.must) {
      const hits = out.filter(m => m.cap && pieceCol(s.board[m.cap[0]][m.cap[1]]) !== color);
      if (hits.length) return hits;
    }
    return out;
  }

  function genBase(s, color) {
    // Pending bonus step (crew or cannon): both use the SAME fixed step
    // pair - White steps straight left or down, Black straight right or
    // up - exactly like every other bonus step. One tile onto an empty
    // tile, no capture, no skipping. It happens right in this turn.
    if (s.pending && s.turn === color) {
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

        if (v.king) {
          for (const [dr, dc] of ALL8) {
            for (let i = 1; canLandOn(s, color, r + i * dr, c + i * dc); i++) {
              base.push({ from, to: [r + i * dr, c + i * dc], cap: null, type: 'slide' });
            }
          }
        }

        // Rule 1: diagonal step
        for (const [dr, dc] of v.king ? [] : DIAG) {
          if (canLandOn(s, color, r + dr, c + dc)) {
            base.push({ from, to: [r + dr, c + dc], cap: null, type: 'step' });
          }
        }

        // Bridge links
        for (const [tr, tc] of (v.king ? [] : LINK_ADJ.get(r * COLS + c) || [])) {
          if (canLandOn(s, color, tr, tc)) {
            base.push({ from, to: [tr, tc], cap: null, type: 'step' });
          }
        }

        // Rule 2 (hop) and capture
        for (const [dr, dc] of ALL8) {
          const jr = r + dr, jc = c + dc;
          if (!inPlay(jr, jc)) continue;
          const j = s.board[jr][jc];
          if (j === null) {
            if (s.mods.flying) {
              let i = 2;
              while (inPlay(r + i * dr, c + i * dc) && !isHole(s, r + i * dr, c + i * dc) &&
                     s.board[r + i * dr][c + i * dc] === null) i++;
              const vr = r + i * dr, vc = c + i * dc;
              if (!isHole(s, jr, jc) && inPlay(vr, vc) && capturable(s.board[vr][vc], color) &&
                  canLandOn(s, color, vr + dr, vc + dc)) {
                base.push({ from, to: [vr + dr, vc + dc], cap: [vr, vc], type: 'capture' });
              }
            }
            continue;
          }

          if (s.mods.skewer && capturable(j, color) && inPlay(r + 2 * dr, c + 2 * dc) &&
              capturable(s.board[r + 2 * dr][c + 2 * dc], color) &&
              canLandOn(s, color, r + 3 * dr, c + 3 * dc)) {
            base.push({ from, to: [r + 3 * dr, c + 3 * dc], cap: [jr, jc],
                        caps: [[jr, jc], [r + 2 * dr, c + 2 * dc]], type: 'capture' });
          }
          if (s.mods.ring && capturable(j, color) && (specialOwner(jr, jc) || color) === color &&
              (!inPlay(jr + dr, jc + dc) || isHole(s, jr + dr, jc + dc))) {
            base.push({ from, to: [jr, jc], cap: [jr, jc], type: 'ringout', dir: [dr, dc] });
          }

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
          if (pieceCol(j) === color && !RULES.allowHopOverFriendly) continue;
          if (pieceCol(j) === enemy && !RULES.allowHopOverEnemy) continue;
          // a cannon body may always be hopped over - it is just dead weight
          base.push({ from, to: [lr, lc], cap: null, type: 'hop' });
        }

        // Alternative movement: ONE single hop over two enemy bodies lined
        // up diagonally, landing straight behind the second one. One hop,
        // not two hops in a row - and nothing is captured.
        for (const [dr, dc] of DIAG) {
          const e1 = inPlay(r + dr, c + dc) ? s.board[r + dr][c + dc] : null;
          const e2 = inPlay(r + 2 * dr, c + 2 * dc) ? s.board[r + 2 * dr][c + 2 * dc] : null;
          if (s.mods.skewer && e1 && e2 && capturable(e1, color) && capturable(e2, color)) continue;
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

  function finishTurn(n, color, quiet, m, before) {
    tickCooldowns(n);
    n.turnNo = (n.turnNo || 0) + 1;   // completed turns - read by scripts as `turn`
    n.stall = quiet ? n.stall + 1 : 0;
    runTwists(n, color, m, before.kills[color].filter(v => v !== color).length);
    if (countPieces(n, opp(color)) === 0 && countPieces(n, color) === 0) {
      n.winner = 'draw';
      n.note = 'Nobody survived.';
    } else if (countPieces(n, opp(color)) === 0) {
      n.winner = color;
    } else if (countPieces(n, color) === 0) {
      n.winner = opp(color);            // a side can even shoot its last crew
    } else if (n.stall >= RULES.stallLimit) {
      n.winner = 'draw';
      n.note = `No capture in ${RULES.stallLimit} turns. Draw.`;
    }
    return n;
  }

  const applyMove = (s, m) => settle(applyBase(s, m), s.turn, m);

  function applyBase(s, m) {
    const color = s.turn;

    // A bonus step ends the turn right away: it is mandatory, there is no
    // skip, and the turn simply moves on to the opponent.
    if (m.type === 'bonus') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      n.board[m.from[0]][m.from[1]] = null;
      n.board[m.to[0]][m.to[1]] = s.board[m.from[0]][m.from[1]];
      n.last = { from: m.from, to: m.to };
      n.pending = null;
      finishTurn(n, color, true, m, s);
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
      n.board[cfr][cfc] = s.board[pr][pc];
      n.last = { from: m.from, to: m.cannon.to };
      finishTurn(n, color, true, m, s);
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
      n.board[tr][tc] = s.board[pr][pc];
      n.board[pr][pc] = { ...cn };
      n.last = { from: m.from, to: m.to };
      finishTurn(n, color, true, m, s);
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

    // Custom piece skill: the script's actions execute in order - teleport
    // / swap relocate or trade, strike / fire remove a target, spawn drops
    // a copy, shield wraps the piece for real seconds. Using a skill
    // starts its cooldown. All of it is handled by the language runtime.
    if (m.type === 'skill') {
      const n = cloneState(s);
      n.note = '';
      n.passes = 0;
      const reg = (typeof window !== 'undefined' && window.HoptureCustom) || null;
      if (reg) reg.execSkill(n, m, color);
      finishTurn(n, color, !m.cap, m, s);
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
      const caps = m.caps || [m.cap];
      const [cr, cc] = caps[caps.length - 1];
      for (const at of caps) strike(n, color, at, 'shot');
      n.board[m.from[0]][m.from[1]] = { ...cn, shot: cn.shot + 1 };
      n.last = { from: m.from, to: [cr, cc] };
      finishTurn(n, color, false, m, s);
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
      n.board[m.to[0]][m.to[1]] = { ...cn };
      n.last = { from: m.from, to: m.to };
      n.pending = null;
      finishTurn(n, color, !m.cap, m, s);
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
    // for the mandatory bonus step - crew only, a custom piece follows its
    // own script and never earns the corner bonus.
    const moved = s.board[m.from[0]][m.from[1]];
    const n = applyMainMove(s, m);
    n.pending = null;
    if (!n.winner && !isCustom(moved) && specialOwner(m.to[0], m.to[1]) === color) {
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

    // move the ACTUAL piece - a crew string or a custom piece object. Writing
    // the bare color here would silently turn every custom piece into plain
    // crew on its first normal move.
    const v = s.board[m.from[0]][m.from[1]];
    n.board[m.from[0]][m.from[1]] = null;
    const how = m.type === 'strike' ? 'shot' : m.type === 'ringout' || same(m.cap || m.from, m.to) ? 'edge' : 'hop';
    if (m.cap) for (const at of m.caps || [m.cap]) strike(n, color, at, how);
    n.board[m.to[0]][m.to[1]] = v;

    n.last = { from: m.from, to: m.to };

    finishTurn(n, color, !m.cap, m, s);
    n.turn = opp(color);
    return n;
  }

  // A side with no legal move passes. Two passes in a row = draw.
  // A pending bonus with no open bonus tile counts as a forced pass too.
  function normalize(s) {
    while (!s.winner && genMoves(s, s.turn).length === 0) {
      s.passes++;
      s.pending = null;
      s.chain = null;
      if (s.passes >= 2) {
        s.winner = 'draw';
        s.note = 'Neither side has a legal move. Draw.';
        break;
      }
      const who = s.turn === 'w' ? 'White' : 'Black';
      s.note = `${who} has no legal move and passes.`;
      s.turn = opp(s.turn);
      s.left = extraMoves(s, s.turn);
    }
    return s;
  }

  return {
    ROWS, COLS, LAYOUT, PLAY, START_PIECES, DIAG, ORTHO, ALL8, RULES, LEVELS,
    opp, inPlay, dirIn, same, tkey, tileCode, specialOwner, canLandOn,
    isCannon, isCustom, isShielded, capturable, pieceCol, onCannonSpot,
    makeCannon: cannon, makeCustom: custom,
    initialState, cloneState, countPieces, genMoves, moveKey,
    applyMove, applyMainMove, normalize,
    TWISTS, PORTALS, HILL, HILL_GOAL, isHole, nextFall, canFire
  };
})();
