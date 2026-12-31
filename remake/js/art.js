/* All drawn art: pieces, twist icons, bot faces. */
window.HoptureArt = (function () {
  "use strict";
  const svg = (s, box = 24) => `<svg viewBox="0 0 ${box} ${box}" aria-hidden="true">${s}</svg>`;

  // One small scene per twist. G green, R red, Y gold, B blue, W light, D dark.
  const G = '#81b64c', R = '#e0533f', Y = '#f7c631', B = '#5bb5e8', W = '#f1efea', D = '#5a5651', V = '#a888f0';
  const TWIST = {
    chain: `<path d="M4 2v20M10 2v20" stroke="#c9b48a" stroke-width="1.8"/><path d="M4 6h6M4 11h6M4 16h6" stroke="#c9b48a" stroke-width="1.8"/><path d="M13 20 21 6q1-3-1-4l-8 14z" fill="${W}"/><path d="M11 15l5 3" stroke="${Y}" stroke-width="2.4" stroke-linecap="round"/>`,
    atomic: `<path d="M12 1l2.5 5L20 3l-1.5 5.500L23 12l-4.5 3.500L20 21l-5.5-3L12 23l-2.5-5L4 21l1.5-5.500L1 12l4.5-3.500L4 3l5.5 3z" fill="${R}"/><path d="M12 6l1.5 3.500L17 9l-1.5 3 1.5 3-3.5-.5L12 18l-1.5-3.500L7 15l1.5-3L7 9l3.5.5z" fill="${Y}"/>`,
    traitor: `<circle cx="8" cy="12" r="6" fill="none" stroke="#9fb4c4" stroke-width="2.6"/><path d="M14 12h3" stroke="#728899" stroke-width="3"/><circle cx="19" cy="12" r="3.5" fill="${R}"/><path d="M5.5 12h5m-2-2 2 2-2 2" stroke="${W}" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    flying: `<path d="M12 1Q4 8 7 17" stroke="#c9b48a" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M12 1q9 6 8 14" stroke="${B}" stroke-width="1.8" fill="none" stroke-dasharray="2 3" stroke-linecap="round"/><circle cx="7" cy="18" r="4" fill="${W}"/><circle cx="20" cy="19" r="3" fill="${R}"/>`,
    skewer: `<path d="M5 19C11 17 19 11 21 2c-7 3-13 8-17 14z" fill="${W}"/><path d="M3 13q6 1 7 8" stroke="${Y}" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M5 19l-3 3" stroke="#a8703a" stroke-width="3" stroke-linecap="round"/><path d="M14 20l3-3m1 5 4-4" stroke="${R}" stroke-width="2" stroke-linecap="round"/>`,
    ring: `<path d="M1 10h13v3H1z" fill="#a8703a"/><path d="M5 10v3m5-3v3" stroke="#6f4722" stroke-width="1"/><circle cx="17.5" cy="9" r="3.4" fill="${R}"/><path d="M1 19q3-3 5.5 0t5.5 0 5.5 0 5.5 0v4H1z" fill="${B}"/><path d="M17.5 14v2" stroke="${W}" stroke-width="1.6" stroke-linecap="round"/>`,
    armor: `<circle cx="12" cy="12" r="10" fill="#8fa6b8"/><circle cx="12" cy="12" r="6.5" fill="${D}"/><g fill="#4d6070"><circle cx="12" cy="3.7" r="1"/><circle cx="12" cy="20.3" r="1"/><circle cx="3.7" cy="12" r="1"/><circle cx="20.3" cy="12" r="1"/></g><path d="M13 7l-3 5h4l-3 5" fill="none" stroke="${W}" stroke-width="1.6" stroke-linejoin="round"/>`,
    bomb: `<path d="M7 4h10q4 8 0 16H7Q3 12 7 4z" fill="#a8703a"/><path d="M4.8 9h14.400M4.8 15h14.4" stroke="#5a5651" stroke-width="2"/><path d="M12 4q0-3 4-2.5" stroke="#c9b48a" stroke-width="1.6" fill="none"/><circle cx="17.5" cy="2" r="1.8" fill="${Y}"/>`,
    grave: `<path d="M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2z" fill="#e3cf9e"/><path d="M9 3v16m6-14v16" stroke="#bfa56b" stroke-width="1"/><path d="M12 10l5 5m0-5-5 5" stroke="${R}" stroke-width="2.6" stroke-linecap="round"/><path d="M5 9l5 4" stroke="#7b6234" stroke-width="1.5" stroke-dasharray="1.5 2"/>`,
    must: `<path d="M5 23V2" stroke="#a8703a" stroke-width="2" stroke-linecap="round"/><path d="M6 3h16l-3 6 3 6H6z" fill="${R}"/><path d="M10 6l6 6m0-6-6 6" stroke="${W}" stroke-width="2" stroke-linecap="round"/>`,
    reload: `<path d="M20 12a8 8 0 1 1-2.5-5.8" fill="none" stroke="${G}" stroke-width="2.4" stroke-linecap="round"/><path d="M21 2v6h-6z" fill="${G}"/><rect x="9.5" y="10" width="5" height="7" rx="1" fill="${Y}"/><path d="M9.5 10q2.5-5 5 0z" fill="#d98b3a"/>`,
    salvo: `<path d="M2 3h9v4H2zM2 10h9v4H2zM2 17h9v4H2z" fill="${D}"/><path d="M11 2.500h2v5h-2zM11 9.500h2v5h-2zM11 16.500h2v5h-2z" fill="#8d8982"/><circle cx="18" cy="5" r="2.2" fill="${Y}"/><circle cx="21" cy="12" r="2.2" fill="${Y}"/><circle cx="18" cy="19" r="2.2" fill="${Y}"/>`,
    rail: `<circle cx="5" cy="17" r="4" fill="${D}"/><circle cx="19" cy="7" r="4" fill="${D}"/><path d="M8 15l8-6" stroke="#c9ccd0" stroke-width="2.6" stroke-dasharray="2.6 1.4"/><path d="M2 8l4-2M14 21l5-3" stroke="${R}" stroke-width="1.8" stroke-linecap="round"/>`,
    revive: `<path d="M2 14h20l-3 7H5z" fill="#a8703a"/><path d="M3 17.500h18" stroke="#6f4722"/><circle cx="8" cy="10" r="3" fill="${W}"/><path d="M17 11V3m-3 3 3-3 3 3" stroke="${G}" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
    double: `<path d="M12 21V2" stroke="#a8703a" stroke-width="2"/><path d="M13 3q9 4 8 11h-8zM11 6q-7 3-8 9h8z" fill="${W}"/><path d="M3 18h18l-3 4H6z" fill="#a8703a"/>`,
    last: `<path d="M12 2a8 8 0 0 0-5 14v4h10v-4a8 8 0 0 0-5-14z" fill="${W}"/><circle cx="9" cy="11" r="2.2" fill="${D}"/><circle cx="15" cy="11" r="2.2" fill="${D}"/><path d="M10 20v-3m4 3v-3" stroke="${D}" stroke-width="1.4"/><path d="M4 8q8-9 16 0z" fill="${R}"/>`,
    crown: `<path d="M1 15q3-3 4-9 3 2 7 2t7-2q1 6 4 9-5 4-11 4T1 15z" fill="#3f3b46"/><path d="M1 15q5 3 11 3t11-3" stroke="${Y}" stroke-width="1.8" fill="none"/><circle cx="12" cy="13" r="2.2" fill="${W}"/>`,
    portal: `<path d="M22 12a10 10 0 1 1-6-9" stroke="${B}" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M12 6a6 6 0 1 1-6 7" stroke="#8fd2f5" stroke-width="2.4" fill="none" stroke-linecap="round"/><circle cx="12" cy="12" r="2" fill="${W}"/>`,
    hill: `<path d="M6 23V2" stroke="#a8703a" stroke-width="2" stroke-linecap="round"/><path d="M7 3q4-2 8 0t7 0v11q-3 2-7 0t-8 0z" fill="#26241f"/><circle cx="14.5" cy="7.5" r="2.6" fill="${W}"/><path d="M11 12.500l7-2m-7 0 7 2" stroke="${W}" stroke-width="1.4" stroke-linecap="round"/>`,
    fall: `<g transform="rotate(-24 12 12)"><path d="M3 12h18l-3 7H6z" fill="#a8703a"/><path d="M11 11V2l7 7h-7" fill="${W}" stroke="#a8703a" stroke-width="1"/></g><path d="M0 18q3-3 6 0t6 0 6 0 6 0v6H0z" fill="${B}"/>`
  };

  const HOP = '<g class="mark" fill="var(--m)"><path d="M32 66 68 54M32 54l36 12" stroke="var(--m)" stroke-width="5" stroke-linecap="round"/><path d="M50 25a16 15 0 0 0-10 27v7h20v-7a16 15 0 0 0-10-27z" stroke="var(--a)" stroke-width="2.5"/><g fill="var(--a)"><circle cx="44" cy="42" r="4.3"/><circle cx="56" cy="42" r="4.3"/><path d="M50 46l2.5 5h-5z"/></g></g>';
  const PUCK = '<circle cx="50" cy="55" r="40" fill="var(--b)"/><circle cx="50" cy="48" r="40" fill="var(--a)"/><path d="M50 8a40 40 0 0 1 40 40 40 34 0 0 0-80 0A40 40 0 0 1 50 8z" fill="var(--h)"/><circle cx="50" cy="48" r="29" fill="none" stroke="var(--c)" stroke-width="3"/>';
  const BOMB = '<g class="mark"><path d="M37 30h26q9 18 0 38H37q-9-20 0-38z" fill="#a8703a"/><path d="M41 30q-7 18 0 38h5q-4-19 0-38z" fill="#cb9252"/><path d="M33 41h34M33 57h34" stroke="#4a4743" stroke-width="5"/><path d="M50 30q1-11 13-10" stroke="#d6bd86" stroke-width="3.5" fill="none"/><circle class="fuse" cx="65" cy="20" r="5" fill="#ffd34d"/></g>';
  const CROWN = '<g class="mark"><path d="M22 56q8-9 9-28 8 6 19 6t19-6q1 19 9 28-12 11-28 11T22 56z" fill="#3b3743" stroke="#f7c631" stroke-width="3" stroke-linejoin="round"/><circle cx="50" cy="48" r="7" fill="#f8f6ef"/><circle cx="47" cy="47" r="1.8" fill="#3b3743"/><circle cx="53" cy="47" r="1.8" fill="#3b3743"/><path d="M42 60l16-3m-16 0 16 3" stroke="#f8f6ef" stroke-width="3" stroke-linecap="round"/></g>';
  const ARMOR = '<circle cx="50" cy="48" r="37" fill="none" stroke="#8fa6b8" stroke-width="9"/><path d="M18 30a37 37 0 0 1 30-19" stroke="#dbe8f1" stroke-width="5" fill="none" stroke-linecap="round"/><g fill="#4d6070"><circle cx="50" cy="11" r="3"/><circle cx="50" cy="85" r="3"/><circle cx="13" cy="48" r="3"/><circle cx="87" cy="48" r="3"/></g>';
  const TURNED = '<path d="M50 19a29 29 0 0 1 0 58" fill="none" stroke="#e0533f" stroke-width="5"/>';

  function crew(v) {
    const o = typeof v === 'object' ? v : {};
    return svg(PUCK + (o.turned ? TURNED : '') + (o.armor ? ARMOR : '') +
      (o.king ? CROWN : o.bomb ? BOMB : HOP), 100);
  }
  // side view on the same chip, muzzle to the right, one gold pip per shot left
  function cannon(left) {
    const pips = Array.from({ length: Math.max(0, left) }, (_, i) =>
      `<circle cx="${50 + (i - (left - 1) / 2) * 11}" cy="27" r="4" fill="#f7c631" stroke="#8f6410" stroke-width="1.5"/>`).join('');
    return svg(PUCK + `<g fill="var(--i)"><path d="M28 39q-5 7 0 13l40-3v3h7V36h-7v3z"/><circle cx="25" cy="45.5" r="3.5"/><path d="M34 53h24l6 11H31z" opacity=".75"/><circle cx="42" cy="62" r="9.5" stroke="var(--a)" stroke-width="2.5"/><circle cx="42" cy="62" r="3" fill="var(--a)"/></g>${pips}`, 100);
  }

  const BOT = {
    easy: `<rect width="48" height="48" fill="#69b7d6"/><path d="M13 48V24a12 14 0 0 1 24-2v26z" fill="#d8402c"/><path d="M13 48V33q9 2 9 15z" fill="#f7c631"/><path d="M13 48v-8q5 2 5 8z" fill="#3d7fc4"/><circle cx="28" cy="20" r="6.5" fill="#f8f6ef"/><circle cx="29" cy="20" r="2.8" fill="#23211e"/><path d="M34 17q10 2 6 14-2-5-8-5z" fill="#3b3743"/><path d="M19 9q3-7 8-6-3 3-2 6z" fill="#d8402c"/>`,
    medium: `<rect width="48" height="48" fill="#d9a55a"/><path d="M8 48q2-12 16-12t16 12z" fill="#f1efea"/><path d="M10 41h28M8 46h32" stroke="#c23b2a" stroke-width="2.5"/><path d="M12 20h24v9q0 12-12 12T12 29z" fill="#e2ad80"/><path d="M12 29q12 7 24 0 0 14-12 14T12 29z" fill="#4a3123"/><path d="M19 34q5 3 10 0" stroke="#f1efea" stroke-width="2" fill="none"/><path d="M10 20Q12 5 24 5t14 15z" fill="#c23b2a"/><path d="M37 18l8 3-7 3z" fill="#9c2c1f"/><g fill="#fff"><circle cx="18" cy="13" r="1.6"/><circle cx="26" cy="10" r="1.6"/><circle cx="31" cy="15" r="1.6"/></g><path d="M12 21l24 3" stroke="#23211e" stroke-width="1.8"/><circle cx="30" cy="25" r="4" fill="#23211e"/><circle cx="18" cy="25" r="2" fill="#23211e"/>`,
    hard: `<rect width="48" height="48" fill="#23343c"/><circle cx="37" cy="10" r="13" fill="#38525c"/><path d="M24 12a13 12 0 0 0-8 22v7h16v-7a13 12 0 0 0-8-22z" fill="#ece6d6"/><path d="M20 41v-5m4 5v-5m4 5v-5" stroke="#23343c" stroke-width="1.6"/><circle cx="19" cy="26" r="4" fill="#14191c"/><circle cx="29" cy="26" r="4" fill="#14191c"/><circle cx="19" cy="26" r="1.7" fill="#ff5a3d"/><circle cx="29" cy="26" r="1.7" fill="#ff5a3d"/><path d="M24 29l2 4h-4z" fill="#14191c"/><path d="M3 21Q10 16 11 5q6 4 13 4t13-4q1 11 8 16-10-4-21-4T3 21z" fill="#14110f" stroke="#f7c631" stroke-width="1.8" stroke-linejoin="round"/>`
  };
  const YOU = '<rect width="48" height="48" fill="#4b4847"/><circle cx="24" cy="18" r="9" fill="#a5a29c"/><path d="M7 48c0-12 7-18 17-18s17 6 17 18z" fill="#a5a29c"/>';
  const angel = '<div class="a-wheel"><i></i><i></i><i></i><i></i><i></i><i></i></div>';
  const coach = cls => `<div class="arka ${cls}"><div class="a-bg"></div><div class="a-body"></div><div class="a-head"><div class="a-face"></div><div class="a-hair"></div><div class="a-brow l"></div><div class="a-brow r"></div><div class="a-eye l"></div><div class="a-eye r"></div><div class="a-shades"></div><div class="a-mouth"></div><div class="a-wing l"></div><div class="a-wing r"></div>${angel}</div><div class="a-halo"></div></div>`;

  return { crew, cannon, coach, twist: id => svg(TWIST[id]), bot: id => svg(BOT[id], 48), you: svg(YOU, 48),
           side: c => `<div class="disc ${c}"></div>` };
})();
