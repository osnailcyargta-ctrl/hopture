/* =========================================================================
   Hopture Custom — dev-panel piece factory.
   Registry (localStorage) + the behaviour mini-language parser + the
   chip icon builder. Pure logic, no DOM: the dev panel (js/dev.js) and
   the engine (genCustomMoves / applyMove 'skill') both read from here.

   Behaviour language (one instruction per line, # or // = comment):

     name Ninja
     anim pulse                        <- default skill animation (8 choices)
     move step diag 1                  <- kind: step | hop | slide
     move hop all 1                       dirs: diag | orth | all
     move slide orth 3                    n: how far a slide may run (1..6)
     capture all                       <- capture dirs: diag | orth | all | none
     skill Blink { cooldown 4, anim burst, effect blink 2 }
     skill Guard { cooldown 6, timer 8, anim glow, effect shield }

   Effects: blink <range>   teleport to any empty tile within range
            dash <n>        slide that flies over pieces
            snipe <range>   remove the first enemy crew in a line, stay put
            shield          uncapturable for `timer` real seconds
   ========================================================================= */
window.HoptureCustom = (function () {
  "use strict";

  const KEY = "hopture_custom_v1";

  // the 8 skill animations and the 5 icon shapes (dev panel choices)
  const ANIMS = ["sparkle", "flash", "pulse", "shake", "spin", "bounce", "glow", "burst"];
  const SHAPES = ["triangle", "square", "circle", "rect", "hexagon"];
  const EFFECTS = ["blink", "dash", "snipe", "shield", "none"];
  const DIRS = ["diag", "orth", "all"];

  /* ---------------- registry (cached in memory) ---------------- */

  let cache = null;
  function all() {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY)) || []; }
    catch (e) { cache = []; }
    return cache;
  }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) { /* private mode */ }
  }
  function get(id) { return all().find(d => d.id === id) || null; }
  function save(def) {
    const a = all();
    const i = a.findIndex(d => d.id === def.id);
    if (i >= 0) a[i] = def; else a.push(def);
    persist();
    return def;
  }
  function remove(id) {
    cache = all().filter(d => d.id !== id);
    persist();
  }
  function newId() {
    return "cp" + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
  }

  /* ---------------- parser ---------------- */

  function clampN(x, lo, hi, fb) {
    const n = parseInt(x, 10);
    if (isNaN(n)) return fb;
    return Math.max(lo, Math.min(hi, n));
  }

  // Returns { ok, errors:[{line, msg}], def }. Never throws: a def with
  // errors is still returned so the editor can preview what parsed.
  function parse(code) {
    const errors = [];
    const def = { id: null, name: "Custom", icon: [], anim: "glow",
                  moves: [], capture: "all", skills: [] };
    const lines = String(code || "").split(/\r?\n/);

    lines.forEach((raw, li) => {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("//")) return;
      const err = msg => errors.push({ line: li + 1, msg });
      let m;

      if ((m = line.match(/^name\s+(.+)$/i))) {
        def.name = m[1].trim().slice(0, 18) || "Custom";
        return;
      }
      if ((m = line.match(/^anim\s+([a-z]+)$/i))) {
        if (ANIMS.includes(m[1])) def.anim = m[1];
        else err("unknown anim '" + m[1] + "' - pick one of " + ANIMS.join(", "));
        return;
      }
      if ((m = line.match(/^move\s+(step|hop|slide)\s+(diag|orth|all)(?:\s+(\d+))?$/i))) {
        def.moves.push({
          kind: m[1].toLowerCase(),
          dirs: m[2].toLowerCase(),
          n: m[3] === undefined ? 1 : clampN(m[3], 1, 6, 1)
        });
        return;
      }
      if ((m = line.match(/^capture\s+(diag|orth|all|none)$/i))) {
        def.capture = m[1].toLowerCase();
        return;
      }
      if ((m = line.match(/^skill\s+([a-z0-9_]+)\s*\{(.*)\}\s*$/i))) {
        const sk = { name: m[1], cooldown: 2, timer: 0, anim: def.anim,
                     effect: "blink", arg: 2 };
        for (const part of m[2].split(",")) {
          const t = part.trim();
          if (!t) continue;
          let kv;
          if ((kv = t.match(/^cooldown\s+(\d+)$/i))) {
            sk.cooldown = clampN(kv[1], 0, 20, 2);
          } else if ((kv = t.match(/^timer\s+(\d+)\s*s?$/i))) {
            sk.timer = clampN(kv[1], 0, 60, 0);
          } else if ((kv = t.match(/^anim\s+([a-z]+)$/i))) {
            if (ANIMS.includes(kv[1])) sk.anim = kv[1];
            else err("unknown anim '" + kv[1] + "'");
          } else if ((kv = t.match(/^effect\s+([a-z]+)(?:\s+(\d+))?$/i))) {
            const e = kv[1].toLowerCase();
            if (!EFFECTS.includes(e)) {
              err("unknown effect '" + kv[1] + "' - use " + EFFECTS.join(", "));
              continue;
            }
            sk.effect = e;
            sk.arg = kv[2] ? clampN(kv[2], 1, 6, 2)
                           : (e === "shield" ? 5 : e === "dash" ? 3 : 2);
          } else {
            err("unknown skill option '" + t + "'");
          }
        }
        def.skills.push(sk);
        return;
      }
      if (/^skill\b/i.test(line)) {
        err("bad skill block - use:  skill Name { cooldown 2, anim pulse, effect blink 2 }");
        return;
      }
      err("unknown line '" + line.slice(0, 34) + (line.length > 34 ? "..." : "") + "'");
    });

    // never let a definition produce an immobile piece
    if (def.moves.length === 0) def.moves.push({ kind: "step", dirs: "diag", n: 1 });
    def.skills.forEach(sk => { if (!ANIMS.includes(sk.anim)) sk.anim = def.anim; });
    return { ok: errors.length === 0, errors, def };
  }

  /* ---------------- chip icon builder ---------------- */

  // shapes: [{ type, x, y, s, rot, color }] - x,y in 0..100 (% of the box),
  // s in 0..100 (% of the box), rot in degrees. All base shapes are drawn
  // centred on (0,0) inside a 100x100 view box.
  const BASE = {
    triangle: '<polygon points="0,-46 44,36 -44,36"/>',
    square:   '<rect x="-38" y="-38" width="76" height="76" rx="7"/>',
    circle:   '<circle r="42"/>',
    rect:     '<rect x="-52" y="-27" width="104" height="54" rx="7"/>',
    hexagon:  '<polygon points="0,-46 40,-23 40,23 0,46 -40,23 -40,-23"/>'
  };

  function iconSVG(shapes) {
    const items = (shapes || []).map(sh => {
      const base = BASE[sh.type] || BASE.circle;
      const t = "translate(" + (+sh.x || 50) + " " + (+sh.y || 50) + ") " +
                "rotate(" + (+sh.rot || 0) + ") " +
                "scale(" + (Math.max(4, +sh.s || 40) / 100) + ")";
      return '<g transform="' + t + '" fill="' + (sh.color || "#e05656") + '">' + base + "</g>";
    }).join("");
    return '<svg viewBox="0 0 100 100" aria-hidden="true">' + items + "</svg>";
  }

  function defaultCode() {
    return [
      "name Ninja",
      "anim pulse",
      "",
      "// how it moves",
      "move step diag 1",
      "move hop diag 1",
      "move slide orth 3",
      "capture all",
      "",
      "// skills (cooldown = turns, timer = seconds)",
      "skill Blink { cooldown 4, anim burst, effect blink 2 }",
      "skill Guard { cooldown 6, timer 8, anim glow, effect shield }"
    ].join("\n");
  }

  return { KEY, ANIMS, SHAPES, EFFECTS, all, get, save, remove, newId, parse, iconSVG, defaultCode };
})();
