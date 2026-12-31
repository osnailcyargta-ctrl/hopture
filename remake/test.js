// node test.js - classic play must match the original engine, and every twist mix must stay sane.
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const load = dir => {
  const w = {};
  const ctx = vm.createContext({ window: w, console, Date, Math });
  for (const f of ['engine', 'ai']) vm.runInContext(fs.readFileSync(path.join(dir, `js/${f}.js`), 'utf8'), ctx);
  return { E: w.HoptureEngine, AI: w.HoptureAI };
};
const { E: N, AI } = load(__dirname);
const pick = a => a[Math.floor(Math.random() * a.length)];
const core = s => JSON.stringify([s.board, s.turn, s.kills, s.winner, s.stall, s.pending, s.passes, s.last]);
const plays = (E, s) => JSON.stringify(E.genMoves(s, s.turn));

const old = path.join(__dirname, '..');
if (fs.existsSync(path.join(old, 'js/engine.js'))) {
  const { E: O } = load(old);
  for (let g = 0; g < 300; g++) {
    let a = O.normalize(O.initialState()), b = N.normalize(N.initialState());
    for (let i = 0; i < 200 && !a.winner; i++) {
      assert.equal(plays(N, b), plays(O, a));
      const m = pick(O.genMoves(a, a.turn));
      a = O.normalize(O.applyMove(a, m)); b = N.normalize(N.applyMove(b, m));
      assert.equal(core(b), core(a));
    }
  }
}

const seen = {}, wins = {};
function playout(mods) {
  let s = N.normalize(N.initialState(mods));
  for (let i = 0; i < 1500 && !s.winner; i++) {
    const moves = N.genMoves(s, s.turn);
    assert(moves.length, 'side to move has a move');
    const caps = moves.filter(m => m.cap);
    const before = JSON.stringify(s);
    const m = caps.length && Math.random() < .5 ? pick(caps) : pick(moves);
    const n = N.normalize(N.applyMove(s, m));
    assert.equal(JSON.stringify(s), before, 'applyMove never mutates its input');
    for (const e of n.fx) seen[e.t] = (seen[e.t] || 0) + 1;
    for (const k of n.holes) assert.equal(n.board[Math.floor(k / 11)][k % 11], null, 'nothing stands on a hole');
    if (n.chain) assert(N.genMoves(n, n.turn).length, 'a chain always has a capture');
    if (!n.winner) assert(N.countPieces(n, 'w') && N.countPieces(n, 'b'));
    AI.evaluate(n, 'w');
    s = n;
  }
  assert(s.winner, 'every game ends');
  return s.winner;
}
const ids = N.TWISTS.map(t => t.id);
assert.equal(ids.length, 20);
for (const id of ids) {
  const w = { w: 0, b: 0, draw: 0 };
  for (let g = 0; g < 200; g++) w[playout({ [id]: true })]++;
  wins[id] = w;
}
for (let g = 0; g < 3000; g++) {
  const mods = {};
  for (const id of ids) if (Math.random() < .25) mods[id] = true;
  playout(mods);
}
for (const t of ['armor', 'turn', 'die', 'blast', 'reload', 'portal', 'crown', 'revive', 'fall']) assert(seen[t], t + ' never happened');
if (process.argv[2]) console.table(wins);
console.log('ok', seen);
