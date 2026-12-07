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
    intro: ["Hai, gue Nara. Gue jelasin langkah lu sambil main, santai aja."],
    introBlack: ["Lu main hitam, jadi gue gerak duluan. Gas."],
    "!!": ["Wah brilliant! Jarang ada pemain baru dapat itu.", "Korbanin piece tapi posisinya kuat, bagus."],
    "!": ["Mantap, itu langkah terbaik di posisi ini."],
    book: ["Langkah pembukaan standar, aman."],
    "?!": ["Hmm, masih oke tapi ada pilihan lain yang lebih baik."],
    "?": ["Itu kurang pas, piece lu jadi rawan."],
    "??": ["Aduh, blunder. Piece lu langsung bisa dimakan."],
    bonus: ["Bonus step-nya kepake, bagus."],
    aiCapture: ["Piece lu dimakan. Gapapa, lanjut."],
    threat: ["Hati-hati, ada piece lu yang kena incaran."],
    opportunity: ["Lu bisa makan piece lawan sekarang, cek tile oranye."],
    ahead: ["Lu unggul. Jaga piece lu, jangan ngasal."],
    behind: ["Lu tertinggal dikit, tapi masih kejaran."],
    good: ["Oke, lanjut gitu."],
    stall: ["Lama gak ada capture, nanti jadi seri."],
    win: ["Menang! Gokil."],
    lose: ["Kalah. Gapapa, cek review terus coba lagi."],
    draw: ["Seri. Mayan lah."],
    undo: ["Oke mundur, coba yang lain."],
    pending: ["Lu di tile spesial, bonus step wajib. Pilih tile hijau."]
  };

  const L_ARKA = {
    intro: ["Halo, gue coach lu. Lu main putih dan jalan duluan. Yuk!", "Gue bakal ngasih tau kalau langkah lu bagus atau jelek."],
    introBlack: ["Halo, gue coach lu. Lu main hitih, jadi gue (Arka) jalan duluan ya.", "Siap? Gue gerak dulu sebagai putih — lu main hitih."],
    "!!": ["Gila, brilliant! Lu korbanin piece tapi posisinya tetep kuat.", "Itu brilliant beneran. Lawan gak nyangka."],
    "!": ["Langkah yang bagus banget, itu pilihan terbaik di posisi ini.", "Nice! Itu langkah terkuat yang ada."],
    book: ["Pembukaan yang aman. Lanjut gitu.", "Langkah standar yang bener."],
    "?!": ["Gak buruk, tapi ada yang lebih bagus.", "Agak meleset, masih bisa diselametin."],
    "?": ["Hmm, itu mistake. Coba cek lagi posisi piece lu.", "Lu kehilangan keunggulan di langkah itu."],
    "??": ["Waduh, blunder! Itu ngasih lawan peluang gede.", "Itu kesalahan besar, coba pikir ulang langkah berikutnya."],
    bonus: ["Nice, lu manfaatin tile spesial buat langkah bonus.", "Langkah bonus-nya kepake dengan pas."],
    aiCapture: ["Lawan makan satu piece lu. Balas yuk.", "Ada piece lu yang kena. Cari celah buat balik."],
    threat: ["Hati-hati, ada piece lu yang bisa dimakan.", "Lawan lagi ngincer piece lu, cek posisinya."],
    opportunity: ["Ada peluang capture nih, cek tile yang di-highlight oranye.", "Lawan kebuka, lu bisa makan piece-nya."],
    ahead: ["Lu unggul nih. Jangan buru-buru, rapihin dulu.", "Keunggulan lu udah kerasa, jaga piece lu."],
    behind: ["Lagi agak ketinggalan. Cari celah lewat jembatan.", "Tenang, masih bisa balik. Cari peluang kecil."],
    good: ["Solid, terus begini.", "Langkah yang aman."],
    stall: ["Udah 35 giliran tanpa capture. Salah satu harus maju, kalau nggak ya seri.", "Stalemate udah deket. Yang camping bakal kehilangan momentum, majuin piece lu."],
    win: ["GG! Lu menang, mantap banget.", "Menang! Review-nya ada di bawah."],
    lose: ["Kalah kali ini. Cek review di bawah buat belajar.", "GG, lawan kali ini lebih kuat. Coba lagi?"],
    draw: ["Seri. Lumayan lah.", "Seri, gak ada yang bisa maksa."],
    undo: ["Oke, kita mundur satu langkah. Coba yang lain.", "Undo dulu, pikir lagi ya."],
    pending: ["Lu udah di tile spesial. Bonus step-nya wajib, jadi langsung pilih tile hijau yang nyala!", "Mendarat di tile spesial. Pilih salah satu tile hijau buat langkah bonus — ini gak bisa dilewatin."]
  };

  const L_VEGA = {
    intro: ["Vega. Gue nilai tiap langkah lu tanpa basa-basi."],
    introBlack: ["Lu hitam, gue putih. Gue mulai."],
    "!!": ["Brilliant. Sacrifis yang tepat."],
    "!": ["Terbaik di posisi ini."],
    book: ["Teori pembukaan."],
    "?!": ["Kehilangan tempo."],
    "?": ["Mistake. Hitung ulang."],
    "??": ["Blunder besar."],
    bonus: ["Bonus terpakai efisien."],
    aiCapture: ["Material hilang. Cari kompensasi."],
    threat: ["Ada ancaman langsung."],
    opportunity: ["Ada taktik tersedia."],
    ahead: ["Keunggulan material. Sederhanakan."],
    behind: ["Posisi negatif. Cari kontra."],
    good: ["Wajar."],
    stall: ["Stall clock tinggi. Harus ada tukaran."],
    win: ["Menang bersih."],
    lose: ["Kalah. Review di bawah."],
    draw: ["Seri."],
    undo: ["Mundur."],
    pending: ["Bonus step wajib. Pilih tile hijau."]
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
    undo: ["REWIND."],
    pending: ["BONUS STEP MANDATORY."]
  };

  const COACHES = [
    { id: "nara", name: "Nara", elo: 850,  avatar: "nara", level: "easy",
      think: 300, custom: null, morse: false, L: L_NARA },
    { id: "arka", name: "Arka", elo: 1200, avatar: "", level: "medium",
      think: 380, custom: null, morse: false, L: L_ARKA },
    { id: "vega", name: "Vega", elo: 1500, avatar: "vega", level: "hard",
      think: 900, custom: { depth: 4, ms: 1100 }, morse: false, L: L_VEGA },
    { id: "arch", name: "Archangle", elo: 1900, avatar: "arch", level: "hard",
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
    const aiCanTake = E.genMoves(state, ai).some(x => x.cap && state.board[x.cap[0]][x.cap[1]] === side);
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
    const next = state.pending ? pick(L.pending) : coachPick(null, false, false, state, side);
    msg = [humanLine, next].filter(Boolean).join(" ");
  }

  function afterAI(state, side, m) {
    const line = coachPick(null, false, !!m.cap, state, side);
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
