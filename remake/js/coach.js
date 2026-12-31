/* =========================================================================
   Hopture Coach — four coaches with fixed Elo values. "Play with Coach"
   mode plays against the selected coach bot and shows their lines in the
   bubble. Archangle, the strongest, speaks in Morse code (serious, short
   English) and calls out his prediction of your next move.
   ========================================================================= */
window.HoptureCoach = (function () {
  "use strict";

  const E = window.HoptureEngine;

  const pick = arr => arr[Math.floor(Math.random() * arr.length)];

  /* ---------------- Morse code ---------------- */

  const MORSE = {
    A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.",
    H: "....", I: "..", J: ".---", K: "-.-", L: ".-..", M: "--", N: "-.",
    O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-", U: "..-",
    V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
    "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-",
    "5": ".....", "6": "-....", "7": "--...", "8": "---..", "9": "----."
  };

  function toMorse(text) {
    return String(text).toUpperCase().split(/\s+/).map(word =>
      [...word].map(ch => MORSE[ch] || "").filter(Boolean).join(" ")
    ).filter(Boolean).join(" / ");
  }

  /* ---------------- coach line sets (plain, no poetry) ---------------- */

  const L_NARA = {
    intro: ["Hi, I'm Nara. I'll talk you through your moves."],
    introBlack: ["You have black, so I go first."],
    "!!": ["Whoa, brilliant! New players rarely find that.", "You gave up a piece and came out stronger. Nice."],
    "!": ["Great! Best move on the board."],
    book: ["Standard opening move. Safe."],
    "?!": ["Hmm, okay, but there was something better."],
    "?": ["Not quite. One of your crew is exposed now."],
    "??": ["Ouch, blunder. That crew can be taken right away."],
    bonus: ["Good use of the bonus step."],
    aiCapture: ["You lost one. No worries, keep going."],
    threat: ["Careful, one of your crew is under attack."],
    opportunity: ["You can capture something right now."],
    ahead: ["You're ahead. Keep your crew safe."],
    behind: ["A little behind, but still very winnable."],
    good: ["Good, keep that up."],
    stall: ["No captures for a while. This is drifting to a draw."],
    win: ["You won! Amazing."],
    lose: ["You lost this one. Check the review and try again."],
    draw: ["A draw. Not bad."],
    undo: ["Okay, back up. Try something else."]
  };

  const L_ARKA = {
    intro: ["Hey, I'm your coach. I'll tell you when a move is good or bad."],
    introBlack: ["Hey, I'm your coach. I have white, so I open."],
    "!!": ["Brilliant! You gave up a piece and your position still holds.", "Truly brilliant. I did not see that coming."],
    "!": ["Very strong, the best choice here.", "Nice! Nothing on the board beats that."],
    book: ["Solid opening. Keep going.", "That's the textbook move."],
    "?!": ["Not bad, but there was better.", "Slightly off. Still easy to fix."],
    "?": ["That's a mistake. Check where your crew stand.", "You gave away your edge there."],
    "??": ["Blunder! That opens the door for me.", "Big mistake. Take your time on the next one."],
    bonus: ["Nice, you got a bonus step out of the corner.", "Bonus step well spent."],
    aiCapture: ["I took one of yours. Hit back.", "You lost one. Look for a way back in."],
    threat: ["Watch out, one of your crew can be taken.", "I'm aiming at one of your crew. Look again."],
    opportunity: ["There's a capture for you here.", "I left something open. You can take it."],
    ahead: ["You're ahead. No rush, tidy up first.", "Your lead is showing. Protect your crew."],
    behind: ["You're behind. Look for a way across the bridge.", "Stay calm, small chances add up."],
    good: ["Solid. More of that.", "Safe move."],
    stall: ["Long time without a capture. Someone has to step up or it's a draw.", "The draw is close. Push your crew forward."],
    win: ["Good game! You earned that one.", "You won! Your review is ready."],
    lose: ["Not this time. The review shows where it slipped.", "Good game. Want another?"],
    draw: ["A draw. Fair enough.", "Nobody could force it. Draw."],
    undo: ["Okay, one step back. Try something else.", "Rewound. Think it over."]
  };

  const L_VEGA = {
    intro: ["Vega. I grade every move. No small talk."],
    introBlack: ["You're black. I start."],
    "!!": ["Brilliant. Correct sacrifice."],
    "!": ["Best move here."],
    book: ["Opening theory."],
    "?!": ["You lost a tempo."],
    "?": ["Mistake. Recalculate."],
    "??": ["Major blunder."],
    bonus: ["Efficient bonus."],
    aiCapture: ["Material lost. Find compensation."],
    threat: ["Direct threat on the board."],
    opportunity: ["A tactic is available."],
    ahead: ["Material edge. Simplify."],
    behind: ["Negative position. Find counterplay."],
    good: ["Reasonable."],
    stall: ["The draw clock is high. Force a trade."],
    win: ["Clean win."],
    lose: ["You lost. Read the review."],
    draw: ["Draw."],
    undo: ["Rewound."]
  };

  const L_ARCH = {
    intro: ["ARCHANGLE ONLINE."],
    introBlack: ["I MOVE FIRST."],
    "!!": ["BRILLIANT."],
    "!": ["CORRECT MOVE."],
    book: ["BOOK."],
    "?!": ["IMPRECISE."],
    "?": ["MISTAKE."],
    "??": ["BLUNDER. RECALCULATE."],
    bonus: ["BONUS FORCED."],
    aiCapture: ["LOSS. RETALIATE."],
    threat: ["THREAT DETECTED."],
    opportunity: ["TACTIC AVAILABLE."],
    ahead: ["ADVANTAGE YOURS."],
    behind: ["DEFICIT. STABILIZE."],
    good: ["SOLID."],
    stall: ["DRAW RISK RISING."],
    win: ["VICTORY CONFIRMED."],
    lose: ["DEFEAT. ANALYZE IT."],
    draw: ["DRAW."],
    undo: ["REWIND."]
  };

  const COACHES = [
    { id: "nara", name: "Nara", elo: 120,  avatar: "nara", level: "easy",
      think: 300, custom: null, morse: false, L: L_NARA },
    { id: "arka", name: "Arka", elo: 250, avatar: "", level: "medium",
      think: 380, custom: null, morse: false, L: L_ARKA },
    { id: "vega", name: "Vega", elo: 450, avatar: "vega", level: "hard",
      think: 900, custom: { depth: 4, ms: 1100 }, morse: false, L: L_VEGA },
    { id: "arch", name: "Archangle", elo: 800, avatar: "arch", level: "hard",
      think: 2100, custom: { depth: 6, ms: 2400 }, morse: true, L: L_ARCH }
  ];

  let cur = COACHES[1];
  let msg = "";
  let humanLine = "";
  let prediction = null;      // { from, to } the coach expects the player to play

  function setCoach(id) {
    cur = COACHES.find(c => c.id === id) || COACHES[1];
    msg = "";
    humanLine = "";
    prediction = null;
  }
  function getCoach() { return cur; }

  // Picks the line for the current state (same priority order as before).
  function coachPick(symbol, usedBonus, aiCaptured, state, side) {
    const L = cur.L;
    const ai = E.opp(side);
    if (state.winner) {
      if (state.winner === "draw") return pick(L.draw);
      return pick(state.winner === side ? L.win : L.lose);
    }
    if (symbol) return pick(L[symbol]);
    if (usedBonus) return pick(L.bonus);
    if (aiCaptured) return pick(L.aiCapture);
    if (state.stall >= 35) return pick(L.stall);
    const aiCanTake = E.genMoves(state, ai).some(x => x.cap && E.pieceCol(state.board[x.cap[0]][x.cap[1]]) === side);
    if (aiCanTake) return pick(L.threat);
    if (E.genMoves(state, side).some(x => x.cap)) return pick(L.opportunity);
    const lead = E.countPieces(state, side) - E.countPieces(state, ai);
    if (lead >= 2) return pick(L.ahead);
    if (lead <= -2) return pick(L.behind);
    return pick(L.good);
  }

  function afterHuman(state, side, info, matched) {
    const L = cur.L;
    humanLine = (state.winner || !info || !info.symbol) ? "" : pick(L[info.symbol]);
    if (state.winner) { msg = coachPick(null, false, false, state, side); return; }
    if (matched && cur.morse) { msg = "AS PREDICTED."; return; }
    msg = humanLine || coachPick(null, false, false, state, side);
  }

  // Comment on the bot's move. aiCaptured is true only when the bot really
  // ate one of the PLAYER's pieces - a bot cannon shooting its own body is
  // the bot's own business, not the player's loss.
  function afterAI(state, side, m) {
    const aiCaptured = !!(m.cap && m.capColor &&
                          E.pieceCol(m.capColor) === side);
    const line = coachPick(null, false, aiCaptured, state, side);
    msg = state.winner ? line : [humanLine, line].filter(Boolean).join(" ");
    humanLine = "";
  }

  // Appends the coach's called shot for the player's next move. Messages are
  // stored plain; getMsg() encodes them to Morse for Archangle.
  function announcePrediction(text) {
    if (!cur.morse) return;
    msg = (msg ? msg + "   " : "") + "EXPECT " + text;
  }

  function setPrediction(p) { prediction = p; }
  function clearPrediction() { prediction = null; }
  // Returns true when the played move matches the announced prediction.
  function checkPrediction(m) {
    if (!prediction) return false;
    const hit = E.same(prediction.from, m.from) && E.same(prediction.to, m.to);
    prediction = null;
    return hit;
  }

  function intro(side) { humanLine = ""; prediction = null; msg = pick(side === "b" ? cur.L.introBlack : cur.L.intro); }
  function undoLine() { humanLine = ""; msg = pick(cur.L.undo); }
  function plainBonus() { humanLine = ""; msg = pick(cur.L.bonus); }
  // Morse coaches always speak Morse: encode whatever line was picked.
  function getMsg() { return cur.morse ? toMorse(msg) : msg; }

  return {
    COACHES, toMorse, setCoach, getCoach,
    coachPick, afterHuman, afterAI, announcePrediction,
    setPrediction, clearPrediction, checkPrediction,
    intro, undoLine, plainBonus, getMsg
  };
})();
