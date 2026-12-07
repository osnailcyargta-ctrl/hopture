/* =========================================================================
   Hopture Elo — real Elo rating for the human player, stored in
   localStorage. The scale starts at 100. Bots and coaches have fixed
   Elo values scaled from 100 upward (their strength identity); only
   the player's rating moves after each rated game.
   ========================================================================= */
window.HoptureElo = (function () {
  "use strict";

  const KEY = "hopture_elo_v2";   // v2: the scale now starts at 100
  const K = 32;                 // standard K-factor
  const START = 100;
  const HISTORY_MAX = 30;

  const DEFAULTS = () => ({
    rating: START,
    peak: START,
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    history: []               // [{ opp, score, delta, ts }] newest first
  });

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return DEFAULTS();
      const p = JSON.parse(raw);
      return Object.assign(DEFAULTS(), p);
    } catch (e) {
      return DEFAULTS();
    }
  }

  function save(p) {
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* private mode */ }
  }

  // expected score for player `a` against opponent `b`
  function expected(a, b) {
    return 1 / (1 + Math.pow(10, (b - a) / 400));
  }

  // score: 1 win, 0.5 draw, 0 loss. Returns { delta, rating }.
  function applyResult(oppElo, score) {
    const p = load();
    const delta = Math.round(K * (score - expected(p.rating, oppElo)));
    p.rating += delta;
    p.games++;
    if (score === 1) p.wins++;
    else if (score === 0) p.losses++;
    else p.draws++;
    if (p.rating > p.peak) p.peak = p.rating;
    p.history.unshift({ opp: oppElo, score, delta, ts: Date.now() });
    if (p.history.length > HISTORY_MAX) p.history.length = HISTORY_MAX;
    save(p);
    return { delta, rating: p.rating };
  }

  function reset() {
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    return load();
  }

  return { load, applyResult, reset, expected, K, START };
})();
