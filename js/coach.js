/* =========================================================================
   Hopture Coach — dialogue lines and pick logic for "Play with Coach" mode.
   ========================================================================= */
window.HoptureCoach = (function () {
  "use strict";

  const E = window.HoptureEngine;

  const pick = arr => arr[Math.floor(Math.random() * arr.length)];

  // Coach lines, grouped by the situation. One line is picked at random from the matching group.
  const COACH = {
    intro: ["Halo, gue coach lu. Lu main putih dan jalan duluan. Yuk!", "Gue bakal ngasih tau kalau langkah lu bagus atau jelek."],
    introBlack: ["Halo, gue coach lu. Lu main hitih, jadi gue (Arka) jalan duluan ya.", "Siap? Gue gerak dulu sebagai putih — lu main hitih."],
    '!!': ["Gila, brilliant! Lu korbanin piece tapi posisinya tetep kuat.", "Itu brilliant beneran. Lawan gak nyangka."],
    '!': ["Langkah yang bagus banget, itu pilihan terbaik di posisi ini.", "Nice! Itu langkah terkuat yang ada."],
    book: ["Pembukaan yang aman. Lanjut gitu.", "Langkah standar yang bener."],
    '?!': ["Gak buruk, tapi ada yang lebih bagus.", "Agak meleset, masih bisa diselametin."],
    '?': ["Hmm, itu mistake. Coba cek lagi posisi piece lu.", "Lu kehilangan keunggulan di langkah itu."],
    '??': ["Waduh, blunder! Itu ngasih lawan peluang gede.", "Itu kesalahan besar, coba pikir ulang langkah berikutnya."],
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

  // Picks the coach line for the current state.
  // Priority: game end, move quality, bonus, AI capture, stall warning, threats,
  // opportunities, material lead/deficit, then a generic line.
  function coachPick(symbol, usedBonus, aiCaptured, state, side) {
    const ai = E.opp(side);
    if (state.winner) {
      if (state.winner === 'draw') return pick(COACH.draw);
      return pick(state.winner === side ? COACH.win : COACH.lose);
    }
    if (symbol) return pick(COACH[symbol]);
    if (usedBonus) return pick(COACH.bonus);
    if (aiCaptured) return pick(COACH.aiCapture);
    if (state.stall >= 35) return pick(COACH.stall);
    const aiCanTake = E.genMoves(state, ai).some(x => x.cap && state.board[x.cap[0]][x.cap[1]] === side);
    if (aiCanTake) return pick(COACH.threat);
    if (E.genMoves(state, side).some(x => x.cap)) return pick(COACH.opportunity);
    const lead = E.countPieces(state, side) - E.countPieces(state, ai);
    if (lead >= 2) return pick(COACH.ahead);
    if (lead <= -2) return pick(COACH.behind);
    return pick(COACH.good);
  }

  let humanLine = '';   // reaction to the human's last move, kept until the AI replies
  let msg = '';

  function afterHuman(state, side, info) {
    humanLine = (state.winner || !info.symbol) ? '' : pick(COACH[info.symbol]);
    if (state.winner) { msg = coachPick(null, false, false, state, side); return; }
    const next = state.pending ? pick(COACH.pending) : coachPick(null, false, false, state, side);
    msg = [humanLine, next].filter(Boolean).join(' ');
  }

  function afterAI(state, side, m) {
    const line = coachPick(null, false, !!m.cap, state, side);
    msg = state.winner ? line : [humanLine, line].filter(Boolean).join(' ');
    humanLine = '';
  }

  function intro(side) { humanLine = ''; msg = pick(side === 'b' ? COACH.introBlack : COACH.intro); }
  function undoLine() { humanLine = ''; msg = pick(COACH.undo); }
  function plainBonus() { humanLine = ''; msg = pick(COACH.bonus); }
  function plainNext(state, side) { humanLine = ''; msg = coachPick(null, false, false, state, side); }
  function getMsg() { return msg; }

  return { COACH, pick, coachPick, afterHuman, afterAI, intro, undoLine, plainBonus, plainNext, getMsg };
})();
