/* =========================================================================
   Hopture Piece Language (HPL) — a C-style scripting language that defines
   the whole behaviour of a custom piece. This file is the language: the
   tokenizer, the parser, the compiler and the runtime. The engine only
   calls genMovesInto() and execSkill(); everything else lives here.

   ------------------------------------------------------------------ SPEC

   piece Ninja
   {
       anim = Anim.Pulse;              // default animation (8 choices)

       move
       {
           // directions: absolute  Up Down Left Right
           //             diagonals UpLeft UpRight DownLeft DownRight
           //             relative  Forward Backward
           //                       ForwardUp ForwardDown BackwardUp BackwardDown
           //             groups    Orth Diag Any        (Forward = white goes
           //                                            right, black goes left)
           step(Dir.Forward);          // walk 1 tile onto an empty tile
           step(Dir.Diag);
           jump(Dir.Diag);             // leap over an own piece or a cannon,
                                       // land behind - never over a capturable
                                       // enemy (that is the capture block's job)
           run(Dir.Forward, 3);        // run up to 3 tiles, stop at the first body
           fly(Dir.Any, 2);            // pass THROUGH bodies, land within 2
           if (turn >= 5) { run(Dir.Forward, 6); }
       }

       capture
       {
           jump(Dir.Any);              // hop over an adjacent enemy, land behind
           reach(Dir.Diag, 2);         // chess style: land ON the first enemy
           strike(Dir.Forward, 3);     // shoot the first enemy, stay put
       }

       skill Blink
       {
           cooldown = 4;               // turns until it can be used again
           anim = Anim.Burst;
           action { teleport(radius(2, Empty)); }
       }

       skill Guard
       {
           cooldown = 6;
           timer = 8;                  // seconds - shield uses this
           action { shield(); }
       }

       skill Clone
       {
           cooldown = 8;
           action { spawn(adjacent(Dir.Any, Empty)); }        // duplicate itself
       }

       skill Heal { cooldown = 9; action { spawn(Kind.Crew, ring(1, Empty)); } }
   }

   Selectors:  adjacent(dir, f?)  ring(n, f?)  radius(n, f?)  line(dir, n, f?)
               row(f?)  col(f?)  board(f?)  here()
   Filters  :  Empty Occupied Enemy Ally Crew Cannon Custom Any
               combined with && || !      e.g.  Enemy && Crew
   Numbers  :  turn (completed turns), ally (own pieces), enemy (their pieces)
               + - * / % == != < > <= >= && || !
   ========================================================================= */
window.HoptureCustom = (function () {
  "use strict";

  const KEY = "hopture_custom_v2";
  const OLD_KEY = "hopture_custom_v1";

  const ANIMS = ["sparkle", "flash", "pulse", "shake", "spin", "bounce", "glow", "burst"];
  const SHAPES = ["triangle", "square", "circle", "rect", "hexagon"];
  const EFFECTS = ["blink", "dash", "snipe", "shield", "none"];   // legacy v1 effects

  /* ---------------- language constants ---------------- */

  // Absolute directions (white sits on the left half and advances to the
  // right, black on the right half advances to the left).
  const ABS_DIRS = {
    Up: [-1, 0], Down: [1, 0], Left: [0, -1], Right: [0, 1],
    UpLeft: [-1, -1], UpRight: [-1, 1], DownLeft: [1, -1], DownRight: [1, 1]
  };
  // Relative directions, resolved per side. `fwd` = +1 for white, -1 for black
  // (the column direction toward the enemy home half).
  const REL_DIRS = {
    Forward:      (f) => [0, f],
    Backward:     (f) => [0, -f],
    ForwardUp:    (f) => [-1, f],
    ForwardDown:  (f) => [1, f],
    BackwardUp:   (f) => [-1, -f],
    BackwardDown: (f) => [1, -f]
  };
  const GROUP_DIRS = ["Orth", "Diag", "Any"];
  const DIR_NAMES = [...Object.keys(ABS_DIRS), ...Object.keys(REL_DIRS), ...GROUP_DIRS];

  const FILTER_NAMES = ["Empty", "Occupied", "Enemy", "Ally", "Crew", "Cannon", "Custom", "Any"];
  const SELECTORS = ["adjacent", "ring", "radius", "line", "row", "col", "board", "here"];
  const KINDS = ["Crew", "Cannon"];
  const VARS = ["turn", "ally", "enemy"];

  const MOVE_ACTS = ["step", "jump", "run", "fly"];
  const CAPTURE_ACTS = ["jump", "reach", "strike"];
  const ACTION_ACTS = ["teleport", "spawn", "swap", "strike", "fire", "shield"];

  const LIMITS = { n: 10, cooldown: 30, timer: 120 };

  /* ---------------- tokenizer ---------------- */

  function tokenize(src) {
    const T = [];
    const s = String(src);
    let i = 0, line = 1;
    const n = s.length;
    const push = (t, v) => T.push({ t, v, line });
    while (i < n) {
      const ch = s[i];
      if (ch === "\n") { line++; i++; continue; }
      if (ch === " " || ch === "\t" || ch === "\r") { i++; continue; }
      if (ch === "/" && s[i + 1] === "/") { while (i < n && s[i] !== "\n") i++; continue; }
      if (ch === "/" && s[i + 1] === "*") {
        i += 2;
        while (i < n && !(s[i] === "*" && s[i + 1] === "/")) { if (s[i] === "\n") line++; i++; }
        i += 2; continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let j = i;
        while (j < n && /[A-Za-z0-9_]/.test(s[j])) j++;
        push("id", s.slice(i, j)); i = j; continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < n && /[0-9]/.test(s[j])) j++;
        push("num", parseInt(s.slice(i, j), 10)); i = j; continue;
      }
      let multi = false;
      for (const op of ["==", "!=", "<=", ">=", "&&", "||"]) {
        if (s.startsWith(op, i)) { push("op", op); i += 2; multi = true; break; }
      }
      if (multi) continue;
      if ("{}();,=+-*/%<>!.".includes(ch)) { push("op", ch); i++; continue; }
      push("bad", ch); i++;
    }
    push("eof", null);
    return T;
  }

  /* ---------------- parser ---------------- */

  // Returns { ok, errors:[{line,msg}], def }. The def is returned even with
  // errors so the editor can preview what compiled; the engine ignores a
  // def whose ok is false.
  function parse(src) {
    const errors = [];
    const err = (line, msg) => errors.push({ line, msg });
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const next = () => toks[p++];
    const at = (t, v) => toks[p].t === t && (v === undefined || toks[p].v === v);
    const atId = v => at("id", v);
    const eat = (t, v) => { if (at(t, v)) { p++; return true; } return false; };
    const expectOp = v => {
      if (eat("op", v)) return true;
      err(peek().line, "expected '" + v + "'");
      return false;
    };

    const clamp = (x, lo, hi, line, what) => {
      const v = Math.max(lo, Math.min(hi, x | 0));
      if (v !== x) err(line, what + " clamped to " + v + " (allowed " + lo + ".." + hi + ")");
      return v;
    };

    /* ----- expressions ----- */

    function parsePrimary() {
      const tk = peek();
      if (tk.t === "num") { next(); return { k: "num", v: tk.v }; }
      if (tk.t === "op" && tk.v === "(") {
        next();
        const e = parseOr();
        expectOp(")");
        return e;
      }
      if (tk.t === "op" && tk.v === "-") { next(); const e = parsePrimary(); return { k: "un", op: "-", a: e, line: tk.line }; }
      if (tk.t === "op" && tk.v === "!") { next(); const e = parsePrimary(); return notNode(e, tk.line); }
      if (tk.t === "id") {
        next();
        // Enum constants: Dir.X, Anim.X, Kind.X
        if (tk.v === "Dir" || tk.v === "Anim" || tk.v === "Kind") {
          if (!eat("op", ".")) { err(tk.line, "expected '.' after " + tk.v + " (like " + tk.v + ".Up)"); return { k: "num", v: 0 }; }
          const m = peek();
          if (m.t !== "id") { err(m.line, "expected a name after " + tk.v + "."); return { k: "num", v: 0 }; }
          next();
          if (tk.v === "Dir") {
            if (!DIR_NAMES.includes(m.v)) err(m.line, "unknown direction Dir." + m.v + " - use " + DIR_NAMES.join(", "));
            return { k: "dir", name: m.v };
          }
          if (tk.v === "Anim") {
            // anim names match case-insensitively: Anim.Pulse == Anim.pulse
            const anim = ANIMS.find(a => a.toLowerCase() === m.v.toLowerCase());
            if (!anim) err(m.line, "unknown anim Anim." + m.v + " - use " + ANIMS.join(", "));
            return { k: "anim", name: anim || "glow" };
          }
          if (!KINDS.includes(m.v)) err(m.line, "unknown kind Kind." + m.v + " - use " + KINDS.join(", "));
          return { k: "kind", name: m.v };
        }
        // Selector calls: adjacent(...), ring(...), ...
        if (SELECTORS.includes(tk.v)) {
          if (!at("op", "(")) { err(tk.line, "selector '" + tk.v + "' needs (...)");
            return { k: "num", v: 0 }; }
          return parseSelectorCall(tk.v, tk.line);
        }
        if (FILTER_NAMES.includes(tk.v)) return { k: "filter", node: { f: "const", name: tk.v } };
        if (VARS.includes(tk.v)) return { k: "var", name: tk.v };
        err(tk.line, "unknown name '" + tk.v + "'");
        return { k: "num", v: 0 };
      }
      err(tk.line, "unexpected " + (tk.t === "eof" ? "end of script" : "'" + tk.v + "'"));
      next();
      return { k: "num", v: 0 };
    }

    function notNode(e, line) {
      if (e && e.k === "filter") return { k: "filter", node: { f: "not", a: e.node } };
      return { k: "un", op: "!", a: e, line };
    }

    function parseSelectorCall(fn, line) {
      const args = [];
      if (!expectOp("(")) return { k: "num", v: 0 };
      if (!at("op", ")")) {
        do { args.push(parseOr()); } while (eat("op", ","));
      }
      expectOp(")");
      const sel = { k: "sel", fn };
      const a0 = args[0], a1 = args[1], a2 = args[2];
      const isDir = e => e && e.k === "dir";
      const isNum = e => e && e.k === "num";
      const isFil = e => e && e.k === "filter";
      if (fn === "adjacent") {
        if (!isDir(a0)) err(line, "adjacent(dir, filter?) - first arg must be a direction like Dir.Up");
        sel.dir = isDir(a0) ? a0.name : "Any";
        if (a1 && !isFil(a1)) err(line, "adjacent's second arg must be a filter (Empty, Enemy, ...)");
        if (a1) sel.filter = a1.node;
        if (a2) err(line, "adjacent takes at most 2 arguments");
      } else if (fn === "ring" || fn === "radius") {
        if (!isNum(a0)) err(line, fn + "(n, filter?) - first arg must be a number");
        sel.n = clamp(isNum(a0) ? a0.v : 1, 1, LIMITS.n, line, fn + " n");
        if (a1 && !isFil(a1)) err(line, fn + "'s second arg must be a filter");
        if (a1) sel.filter = a1.node;
        if (a2) err(line, fn + " takes at most 2 arguments");
      } else if (fn === "line") {
        if (!isDir(a0)) err(line, "line(dir, n, filter?) - first arg must be a direction");
        sel.dir = isDir(a0) ? a0.name : "Any";
        if (!isNum(a1)) err(line, "line's second arg must be a number of tiles");
        sel.n = clamp(isNum(a1) ? a1.v : 1, 1, LIMITS.n, line, "line n");
        if (a2 && !isFil(a2)) err(line, "line's third arg must be a filter");
        if (a2) sel.filter = a2.node;
        if (args.length > 3) err(line, "line takes at most 3 arguments");
      } else if (fn === "row" || fn === "col" || fn === "board") {
        if (a0 && !isFil(a0)) err(line, fn + "(filter?) takes a filter");
        if (a0) sel.filter = a0.node;
        if (a1) err(line, fn + " takes at most 1 argument");
      } else if (fn === "here") {
        if (a0) err(line, "here() takes no arguments");
      }
      return sel;
    }

    function parseMul() {
      let a = parsePrimary();
      while (at("op", "*") || at("op", "/") || at("op", "%")) {
        const op = next().v, line = peek().line;
        const b = parsePrimary();
        a = { k: "bin", op, a, b, line };
      }
      return a;
    }
    function parseAdd() {
      let a = parseMul();
      while (at("op", "+") || at("op", "-")) {
        const op = next().v, line = peek().line;
        const b = parseMul();
        a = { k: "bin", op, a, b, line };
      }
      return a;
    }
    function parseRel() {
      let a = parseAdd();
      while (at("op", "<") || at("op", ">") || at("op", "<=") || at("op", ">=")) {
        const op = next().v, line = peek().line;
        const b = parseAdd();
        a = { k: "bin", op, a, b, line };
      }
      return a;
    }
    function parseEq() {
      let a = parseRel();
      while (at("op", "==") || at("op", "!=")) {
        const op = next().v, line = peek().line;
        const b = parseRel();
        a = { k: "bin", op, a, b, line };
      }
      return a;
    }
    function parseAnd() {
      let a = parseEq();
      while (at("op", "&&")) {
        const line = next().line;
        const b = parseEq();
        if (a.k === "filter" || b.k === "filter") {
          if (a.k !== "filter" || b.k !== "filter") {
            err(line, "&& between a filter and a number makes no sense");
            a = b.k === "filter" ? b : a;
          } else {
            a = { k: "filter", node: { f: "and", a: a.node, b: b.node } };
          }
        } else {
          a = { k: "bin", op: "&&", a, b, line };
        }
      }
      return a;
    }
    function parseOr() {
      let a = parseAnd();
      while (at("op", "||")) {
        const line = next().line;
        const b = parseAnd();
        if (a.k === "filter" || b.k === "filter") {
          if (a.k !== "filter" || b.k !== "filter") {
            err(line, "|| between a filter and a number makes no sense");
            a = b.k === "filter" ? b : a;
          } else {
            a = { k: "filter", node: { f: "or", a: a.node, b: b.node } };
          }
        } else {
          a = { k: "bin", op: "||", a, b, line };
        }
      }
      return a;
    }

    // A condition may only use numbers (turn / ally / enemy).
    function checkCond(e, line) {
      if (!e) return;
      if (e.k === "filter" || e.k === "dir" || e.k === "anim" || e.k === "kind" || e.k === "sel") {
        err(line, "conditions work on numbers only: turn, ally, enemy (e.g. if (turn >= 5))");
        return;
      }
      checkCond(e.a, line); checkCond(e.b, line);
    }

    /* ----- statements ----- */

    const ctxActs = { move: MOVE_ACTS, capture: CAPTURE_ACTS, action: ACTION_ACTS };

    function parseStmt(ctxName, out) {
      const tk = peek();
      if (tk.t !== "id") {
        err(tk.line, "expected a statement or 'if' inside the " + ctxName + " block");
        next();
        return;
      }
      if (tk.v === "if") return parseIf(ctxName, out);
      const acts = ctxActs[ctxName];
      if (!acts.includes(tk.v)) {
        err(tk.line, "unknown statement '" + tk.v + "' in a " + ctxName + " block - use " + acts.join(" / "));
        next();
        // skip to the next ';' to resync
        while (!at("op", ";") && !at("eof") && !at("op", "}")) next();
        eat("op", ";");
        return;
      }
      next();
      const args = [];
      if (!expectOp("(")) return;
      if (!at("op", ")")) { do { args.push(parseOr()); } while (eat("op", ",")); }
      expectOp(")");
      if (!expectOp(";")) {
        while (!at("op", ";") && !at("eof") && !at("op", "}")) next();
        eat("op", ";");
      }
      compileCall(ctxName, tk.v, args, tk.line, out);
    }

    function oneArg(args, line, act) {
      if (args.length !== 1) { err(line, act + "() takes exactly 1 argument"); return null; }
      return args[0];
    }

    function compileCall(ctxName, act, args, line, out) {
      const st = { act, line };
      const isDir = e => e && e.k === "dir";
      const isNum = e => e && e.k === "num";
      const isFil = e => e && e.k === "filter";
      const isSel = e => e && e.k === "sel";

      if (ctxName === "move") {
        if (act === "step") {
          const a = oneArg(args, line, act); if (!a) return;
          if (isDir(a)) st.dir = a.name;
          else if (isSel(a)) st.sel = a;
          else { err(line, "step(Dir.X) or step(selector)"); return; }
        } else if (act === "jump") {
          const a = oneArg(args, line, act); if (!a) return;
          if (!isDir(a)) { err(line, "jump(Dir.X) needs a direction"); return; }
          st.dir = a.name;
        } else { // run / fly
          if (args.length === 1 && isSel(args[0])) { st.sel = args[0]; }        // behaves like step on that set
          else if (args.length >= 1 && isDir(args[0]) &&
                   (args.length === 1 || isNum(args[1]))) {
            st.dir = args[0].name;
            st.n = args[1] ? clamp(args[1].v, 1, LIMITS.n, line, act + " n") : 1;
          } else {
            err(line, act + "(Dir.X, tiles) or " + act + "(selector)");
            return;
          }
        }
        out.push(st); return;
      }

      if (ctxName === "capture") {
        if (act === "jump") {
          const a = oneArg(args, line, act); if (!a) return;
          if (!isDir(a)) { err(line, "capture jump(Dir.X) needs a direction"); return; }
          st.dir = a.name;
        } else { // reach / strike
          if (args.length !== 2 || !isDir(args[0]) || !isNum(args[1])) {
            err(line, "capture " + act + "(Dir.X, tiles)"); return;
          }
          st.dir = args[0].name;
          st.n = clamp(args[1].v, 1, LIMITS.n, line, act + " n");
        }
        out.push(st); return;
      }

      // action (skill) context
      if (act === "teleport" || act === "swap" || act === "strike") {
        const a = oneArg(args, line, act); if (!a) return;
        if (!isSel(a)) { err(line, act + "(selector) - e.g. " + act + "(radius(2, Empty))"); return; }
        st.sel = a;
        if (act === "strike") st.selKind = "strike";
      } else if (act === "spawn") {
        if (args.length === 1 && isSel(args[0])) st.kind = "clone";
        else if (args.length === 2 && args[0].k === "kind" && isSel(args[1])) {
          st.kind = args[0].name.toLowerCase();
        } else {
          err(line, "spawn(selector) or spawn(Kind.Crew|Kind.Cannon, selector)"); return;
        }
        st.sel = args[args.length - 1];
      } else if (act === "fire") {
        if (args.length !== 2 || !isDir(args[0]) || !isNum(args[1])) {
          err(line, "fire(Dir.X, tiles)"); return;
        }
        st.dir = args[0].name;
        st.n = clamp(args[1].v, 1, LIMITS.n, line, "fire n");
      } else if (act === "shield") {
        if (args.length > 1) { err(line, "shield() or shield(seconds)"); return; }
        st.sec = args[0] ? clamp(args[0].v, 1, LIMITS.timer, line, "shield seconds") : 0; // 0 = use skill timer
      }
      out.push(st);
    }

    function parseIf(ctxName, out) {
      const line = next().line;                       // 'if'
      if (!expectOp("(")) return;
      const cond = parseOr();
      checkCond(cond, line);
      expectOp(")");
      const then = [];
      if (!expectOp("{")) return;
      while (!at("op", "}") && !at("eof")) parseStmt(ctxName, then);
      expectOp("}");
      let els = null;
      if (atId("else")) {
        next();
        if (atId("if")) {                             // else if chain
          els = [];
          parseIf(ctxName, els);
        } else {
          if (!expectOp("{")) return;
          els = [];
          while (!at("op", "}") && !at("eof")) parseStmt(ctxName, els);
          expectOp("}");
        }
      }
      out.push({ s: "if", cond, then, else: els, line });
    }

    /* ----- piece level ----- */

    const def = { name: null, anim: "glow", moves: [], captures: [], skills: [], ok: false };
    let sawPiece = false;

    if (!atId("piece")) {
      const tk = peek();
      err(tk.line, "a piece script starts with  piece Name {  ...  }");
      // best effort: parse the body anyway so the editor shows real errors
      def.name = "Custom";
      parseBody(def);
      finish();
      return { ok: errors.length === 0, errors, def };
    }
    next();
    const nm = peek();
    if (nm.t !== "id") { err(nm.line, "expected the piece name after 'piece'"); def.name = "Custom"; }
    else { def.name = nm.v.slice(0, 18); next(); }
    if (!expectOp("{")) { finish(); return { ok: errors.length === 0, errors, def }; }
    parseBody(def);
    expectOp("}");
    if (!at("eof")) err(peek().line, "one piece block per script - move these lines inside the braces");
    finish();
    return { ok: errors.length === 0, errors, def };

    function parseBody(d) {
      while (!at("op", "}") && !at("eof")) {
        const tk = peek();
        if (tk.t !== "id") { err(tk.line, "expected 'anim', 'move', 'capture' or 'skill'"); next(); continue; }
        if (tk.v === "piece") { err(tk.line, "one piece block per script"); next(); break; }
        if (tk.v === "anim") {
          next();
          if (eat("op", "=")) {
            const a = parseOr();
            if (a.k === "anim") d.anim = a.name;
            else err(tk.line, "anim = Anim.Name (one of " + ANIMS.join(", ") + ")");
          } else err(tk.line, "anim = Anim.Name");
          expectOp(";");
          continue;
        }
        if (tk.v === "move" || tk.v === "capture") {
          next();
          const list = tk.v === "move" ? d.moves : d.captures;
          if (!expectOp("{")) continue;
          while (!at("op", "}") && !at("eof")) parseStmt(tk.v, list);
          expectOp("}");
          continue;
        }
        if (tk.v === "skill") {
          next();
          const sn = peek();
          if (sn.t !== "id") { err(sn.line, "expected the skill name after 'skill'"); continue; }
          next();
          const sk = { name: sn.v.slice(0, 18), cooldown: 2, timer: 0, anim: d.anim, actions: [], line: sn.line };
          if (!expectOp("{")) continue;
          while (!at("op", "}") && !at("eof")) {
            const m = peek();
            if (m.t !== "id") { err(m.line, "expected 'cooldown', 'timer', 'anim' or 'action'"); next(); continue; }
            if (m.v === "cooldown" || m.v === "timer" || m.v === "anim") {
              next();
              if (eat("op", "=")) {
                const v = parseOr();
                if (m.v === "cooldown" && isNumNode(v)) sk.cooldown = clamp(v.v, 0, LIMITS.cooldown, m.line, "cooldown");
                else if (m.v === "timer" && isNumNode(v)) sk.timer = clamp(v.v, 1, LIMITS.timer, m.line, "timer");
                else if (m.v === "anim" && v.k === "anim") sk.anim = v.name;
                else err(m.line, m.v + " = " + (m.v === "anim" ? "Anim.Name" : "a number"));
              } else err(m.line, m.v + " = ...");
              expectOp(";");
              continue;
            }
            if (m.v === "action") {
              next();
              if (!expectOp("{")) continue;
              while (!at("op", "}") && !at("eof")) parseStmt("action", sk.actions);
              expectOp("}");
              continue;
            }
            err(m.line, "unknown skill member '" + m.v + "' - use cooldown, timer, anim or action");
            next();
          }
          expectOp("}");
          d.skills.push(sk);
          continue;
        }
        err(tk.line, "expected 'anim', 'move', 'capture' or 'skill'");
        next();
      }
    }

    function isNumNode(e) { return e && e.k === "num"; }

    function finish() {
      // a piece without any move rule would softlock - give it a diagonal step
      if (def.moves.length === 0 && !errors.some(e => e.msg.includes("starts with"))) {
        def.moves.push({ act: "step", dir: "Diag", line: 1 });
      }
      def.ok = errors.length === 0;
    }
  }

  /* ---------------- runtime helpers (engine side) ---------------- */

  const E = () => window.HoptureEngine;

  // Resolve a direction constant into a list of [dr, dc] vectors for a color.
  const dirCache = new Map();
  function dirList(name, color) {
    const key = name + ":" + color;
    if (dirCache.has(key)) return dirCache.get(key);
    let out;
    if (GROUP_DIRS.includes(name)) {
      const D = E();
      out = name === "Orth" ? D.ORTHO : name === "Diag" ? D.DIAG : D.ALL8;
    } else if (ABS_DIRS[name]) {
      out = [ABS_DIRS[name]];
    } else {
      const f = color === "w" ? 1 : -1;
      out = [REL_DIRS[name](f)];
    }
    dirCache.set(key, out);
    return out;
  }

  // Evaluate a compiled filter for one tile.
  function filterHit(node, v, color, s, r, c) {
    switch (node.f) {
      case "const": {
        switch (node.name) {
          case "Any": return true;
          case "Empty": return v === null && E().canLandOn(s, color, r, c);
          case "Occupied": return v !== null;
          case "Enemy": return v !== null && E().pieceCol(v) === E().opp(color);
          case "Ally": return v !== null && E().pieceCol(v) === color;
          case "Crew": return typeof v === "string" || (!!v && v.kind === "crew");
          case "Cannon": return E().isCannon(v);
          case "Custom": return E().isCustom(v);
        }
        return false;
      }
      case "and": return filterHit(node.a, v, color, s, r, c) && filterHit(node.b, v, color, s, r, c);
      case "or": return filterHit(node.a, v, color, s, r, c) || filterHit(node.b, v, color, s, r, c);
      case "not": return !filterHit(node.a, v, color, s, r, c);
    }
    return false;
  }

  // Collect the tiles a selector points at, relative to (r, c).
  function collectSel(sel, ctx) {
    const { s, color, r, c } = ctx;
    const En = E();
    const tiles = [];
    const add = (tr, tc) => { if (En.inPlay(tr, tc)) tiles.push([tr, tc]); };
    switch (sel.fn) {
      case "adjacent":
        for (const [dr, dc] of dirList(sel.dir, color)) add(r + dr, c + dc);
        break;
      case "ring": {
        const n = sel.n;
        for (let dr = -n; dr <= n; dr++) {
          for (let dc = -n; dc <= n; dc++) {
            if (Math.max(Math.abs(dr), Math.abs(dc)) !== n) continue;
            add(r + dr, c + dc);
          }
        }
        break;
      }
      case "radius": {
        const n = sel.n;
        for (let dr = -n; dr <= n; dr++) {
          for (let dc = -n; dc <= n; dc++) {
            if (!dr && !dc) continue;
            add(r + dr, c + dc);
          }
        }
        break;
      }
      case "line":
        for (const [dr, dc] of dirList(sel.dir, color)) {
          for (let i = 1; i <= sel.n; i++) add(r + i * dr, c + i * dc);
        }
        break;
      case "row":
        for (let cc = 0; cc < En.COLS; cc++) if (cc !== c) add(r, cc);
        break;
      case "col":
        for (let rr = 0; rr < En.ROWS; rr++) if (rr !== r) add(rr, c);
        break;
      case "board":
        for (let rr = 0; rr < En.ROWS; rr++) {
          for (let cc = 0; cc < En.COLS; cc++) {
            if (rr === r && cc === c) continue;
            if (En.inPlay(rr, cc)) tiles.push([rr, cc]);
          }
        }
        break;
      case "here":
        tiles.push([r, c]);
        break;
    }
    return sel.filter
      ? tiles.filter(([tr, tc]) => filterHit(sel.filter, s.board[tr][tc], color, s, tr, tc))
      : tiles;
  }

  // Evaluate a numeric condition.
  function evalNum(e, ctx) {
    switch (e.k) {
      case "num": return e.v;
      case "var": return e.name === "turn" ? (ctx.turn || 0)
                        : e.name === "ally" ? ctx.ally : ctx.enemy;
      case "un": return e.op === "-" ? -evalNum(e.a, ctx) : (evalNum(e.a, ctx) ? 0 : 1);
      case "bin": {
        const a = evalNum(e.a, ctx), b = evalNum(e.b, ctx);
        switch (e.op) {
          case "+": return a + b;
          case "-": return a - b;
          case "*": return a * b;
          case "/": return b === 0 ? 0 : a / b;
          case "%": return b === 0 ? 0 : a % b;
          case "==": return a === b ? 1 : 0;
          case "!=": return a !== b ? 1 : 0;
          case "<": return a < b ? 1 : 0;
          case ">": return a > b ? 1 : 0;
          case "<=": return a <= b ? 1 : 0;
          case ">=": return a >= b ? 1 : 0;
          case "&&": return (a && b) ? 1 : 0;
          case "||": return (a || b) ? 1 : 0;
        }
        return 0;
      }
    }
    return 0;
  }

  function mkCtx(s, color, r, c) {
    const En = E();
    return {
      s, color, r, c,
      turn: s.turnNo || 0,
      ally: En.countPieces(s, color),
      enemy: En.countPieces(s, En.opp(color))
    };
  }

  /* ---------------- move generation ---------------- */

  // Emits every move the piece can make this turn into `out`.
  // Move objects follow the engine's shape: { from, to, cap, type, ... }.
  function genMovesInto(s, r, c, pc, out) {
    const En = E();
    const color = pc.col;
    const def = get(pc.def);
    if (!def || !def.ok) return;
    const from = [r, c];
    const ctx = mkCtx(s, color, r, c);

    const land = (tr, tc) => En.canLandOn(s, color, tr, tc);

    const runStmts = (list, ctxName) => {
      for (const st of list) {
        if (st.s === "if") {
          if (evalNum(st.cond, ctx)) runStmts(st.then, ctxName);
          else if (st.else) runStmts(st.else, ctxName);
          continue;
        }
        emit(st, ctxName);
      }
    };

    const tilesOf = st => st.sel ? collectSel(st.sel, ctx) : null;

    function emit(st, ctxName) {
      const { act } = st;

      if (ctxName === "move") {
        if (act === "step" || (st.sel && (act === "run" || act === "fly"))) {
          const tiles = tilesOf(st) ||
            dirList(st.dir, color).map(([dr, dc]) => [r + dr, c + dc]);
          for (const [tr, tc] of tiles) {
            if (land(tr, tc)) out.push({ from, to: [tr, tc], cap: null, type: "step" });
          }
          return;
        }
        if (act === "jump") {
          for (const [dr, dc] of dirList(st.dir, color)) {
            const jr = r + dr, jc = c + dc;
            if (!En.inPlay(jr, jc) || s.board[jr][jc] === null) continue;
            // hopping over a capturable enemy is the CAPTURE block's job:
            // a plain move jump would land on the same tile, win the click
            // match and silently swallow the kill - the enemy survived while
            // the user was sure they had captured it
            if (En.capturable(s.board[jr][jc], color)) continue;
            if (land(r + 2 * dr, c + 2 * dc)) {
              out.push({ from, to: [r + 2 * dr, c + 2 * dc], cap: null, type: "jump" });
            }
          }
          return;
        }
        if (act === "run") {
          for (const [dr, dc] of dirList(st.dir, color)) {
            for (let i = 1; i <= st.n; i++) {
              const tr = r + i * dr, tc = c + i * dc;
              if (!En.inPlay(tr, tc)) break;
              if (s.board[tr][tc] !== null) break;          // the first body stops the run
              out.push({ from, to: [tr, tc], cap: null, type: "run" });
            }
          }
          return;
        }
        if (act === "fly") {
          for (const [dr, dc] of dirList(st.dir, color)) {
            for (let i = 1; i <= st.n; i++) {
              const tr = r + i * dr, tc = c + i * dc;
              if (!En.inPlay(tr, tc)) break;
              if (s.board[tr][tc] !== null) continue;       // fly straight over bodies
              out.push({ from, to: [tr, tc], cap: null, type: "fly" });
            }
          }
          return;
        }
      }

      if (ctxName === "capture") {
        if (act === "jump") {
          for (const [dr, dc] of dirList(st.dir, color)) {
            const jr = r + dr, jc = c + dc;
            if (!En.inPlay(jr, jc)) continue;
            if (!En.capturable(s.board[jr][jc], color)) continue;
            if (land(r + 2 * dr, c + 2 * dc)) {
              out.push({ from, to: [r + 2 * dr, c + 2 * dc], cap: [jr, jc], type: "capture" });
            }
          }
          return;
        }
        if (act === "reach") {
          for (const [dr, dc] of dirList(st.dir, color)) {
            for (let i = 1; i <= st.n; i++) {
              const tr = r + i * dr, tc = c + i * dc;
              if (!En.inPlay(tr, tc)) break;
              const v = s.board[tr][tc];
              if (v === null) continue;                     // the path must stay clear
              if (En.capturable(v, color)) {
                out.push({ from, to: [tr, tc], cap: [tr, tc], type: "capture" });
              }
              break;
            }
          }
          return;
        }
        if (act === "strike") {
          for (const [dr, dc] of dirList(st.dir, color)) {
            for (let i = 1; i <= st.n; i++) {
              const tr = r + i * dr, tc = c + i * dc;
              if (!En.inPlay(tr, tc)) break;
              const v = s.board[tr][tc];
              if (v === null) continue;
              if (En.capturable(v, color)) {
                out.push({ from, to: from, cap: [tr, tc], type: "strike" });
              }
              break;
            }
          }
          return;
        }
      }
    }

    runStmts(def.moves, "move");
    runStmts(def.captures, "capture");
    genSkills(def, s, pc, ctx, out);
  }

  // Skill targets: every target-taking action contributes its candidates;
  // non-targeting actions (shield) just ride along.
  function genSkills(def, s, pc, ctx, out) {
    const En = E();
    const { color, r, c } = ctx;
    const from = [r, c];
    const now = Date.now();
    const TARGET_ACTS = ["teleport", "spawn", "swap", "strike", "fire"];

    const hasTargetStmt = list => list.some(st =>
      st.s === "if"
        ? hasTargetStmt(st.then) || (st.else ? hasTargetStmt(st.else) : false)
        : TARGET_ACTS.includes(st.act));

    def.skills.forEach((sk, si) => {
      if ((pc.cd || 0) > 0) return;
      let targeted = false;

      const runActs = list => {
        for (const st of list) {
          if (st.s === "if") {
            if (evalNum(st.cond, ctx)) runActs(st.then);
            else if (st.else) runActs(st.else);
            continue;
          }
          if (st.act === "teleport") {
            for (const [tr, tc] of collectSel(st.sel, ctx)) {
              if (En.canLandOn(s, color, tr, tc)) {
                out.push({ from, to: [tr, tc], cap: null, type: "skill", skill: si, kind: "teleport" });
                targeted = true;
              }
            }
          } else if (st.act === "spawn") {
            for (const [tr, tc] of collectSel(st.sel, ctx)) {
              if (En.canLandOn(s, color, tr, tc)) {
                out.push({ from, to: from, cap: null, type: "skill", skill: si, kind: "spawn",
                           spawn: [tr, tc], spawnKind: st.kind || "clone" });
                targeted = true;
              }
            }
          } else if (st.act === "swap") {
            for (const [tr, tc] of collectSel(st.sel, ctx)) {
              if (s.board[tr][tc] !== null) {
                out.push({ from, to: from, cap: [tr, tc], type: "skill", skill: si, kind: "swap" });
                targeted = true;
              }
            }
          } else if (st.act === "strike") {
            for (const [tr, tc] of collectSel(st.sel, ctx)) {
              if (En.capturable(s.board[tr][tc], color, now)) {
                out.push({ from, to: from, cap: [tr, tc], type: "skill", skill: si, kind: "strike" });
                targeted = true;
              }
            }
          } else if (st.act === "fire") {
            for (const [dr, dc] of dirList(st.dir, color)) {
              for (let i = 1; i <= st.n; i++) {
                const tr = r + i * dr, tc = c + i * dc;
                if (!En.inPlay(tr, tc)) break;
                const v = s.board[tr][tc];
                if (v === null) continue;
                // fire hits the first enemy body in the line - cannons too,
                // but never a shielded one
                if (En.pieceCol(v) === En.opp(color) && !En.isShielded(v, now)) {
                  out.push({ from, to: from, cap: [tr, tc], type: "skill", skill: si, kind: "fire" });
                  targeted = true;
                }
                break;
              }
            }
          } else if (st.act === "shield") {
            // no target: it fires automatically with the move
          }
        }
      };
      runActs(sk.actions);
      // a skill with no target-taking statements at all is a pure no-move;
      // one that HAS them but found no candidates this turn is unusable
      if (!hasTargetStmt(sk.actions)) {
        out.push({ from, to: from, cap: null, type: "skill", skill: si, kind: null });
      }
    });
  }

  /* ---------------- skill execution ---------------- */

  // Applies the skill move `m` of `color` to the already-cloned state `n`.
  // Actions run in order; each target-taking action uses the tile the player
  // clicked when it belongs to that action's candidates, otherwise its first
  // candidate. Returns the tile the piece ended on.
  function execSkill(n, m, color) {
    const En = E();
    const [fr, fc] = m.from;
    const pc = { ...n.board[fr][fc] };
    const def = pc && pc.kind === "custom" ? get(pc.def) : null;
    const sk = def && def.skills ? def.skills[m.skill] : null;
    if (!pc || !sk) return [fr, fc];
    const now = Date.now();

    n.board[fr][fc] = null;
    let dest = [fr, fc];
    let ctx = mkCtx(n, color, fr, fc);
    const clicked = m.cap || (m.to && !En.same(m.to, m.from) ? m.to : null) ||
                    (m.spawn ? m.spawn : null);

    // tiles already consumed by earlier actions of this skill - a spawn
    // should not land on the tile a strike just cleared, for example
    const used = new Set();
    const tkey = t => t[0] * 100 + t[1];
    const pick = (cands, allowClicked) => {
      if (!cands.length) return null;
      if (allowClicked && clicked) {
        const hit = cands.find(t => En.same(t, clicked));
        if (hit) { used.add(tkey(hit)); return hit; }
      }
      const t = cands.find(t => !used.has(tkey(t))) || cands[0];
      used.add(tkey(t));
      return t;
    };

    const runActs = list => {
      for (const st of list) {
        // counts and position refresh between actions: a strike changes the
        // board a later spawn/swap sees, and `if` must judge the live board
        ctx = mkCtx(n, color, ctx.r, ctx.c);
        if (st.s === "if") {
          if (evalNum(st.cond, ctx)) runActs(st.then);
          else if (st.else) runActs(st.else);
          continue;
        }
        // the tile the player clicked belongs to the statement kind it was
        // emitted for - every other statement just takes its first candidate
        const act = st.act;
        const useClicked = act === m.kind;
        if (act === "teleport") {
          const t = pick(collectSel(st.sel, ctx).filter(([tr, tc]) => En.canLandOn(n, color, tr, tc)), useClicked);
          if (t) { dest = t; ctx = mkCtx(n, color, t[0], t[1]); }
        } else if (act === "swap") {
          const t = pick(collectSel(st.sel, ctx).filter(([tr, tc]) => n.board[tr][tc] !== null), useClicked);
          if (t) {
            const other = n.board[t[0]][t[1]];
            n.board[t[0]][t[1]] = pc;                     // self lands there
            n.board[fr][fc] = other;                      // the other piece takes our place
            dest = t;
            ctx = mkCtx(n, color, t[0], t[1]);
            if (En.isCustom(other) && other.col === color) {
              // an own custom piece keeps its own cooldown - it just moves
            }
          }
        } else if (act === "strike" || act === "fire") {
          let cands;
          if (act === "fire") {
            cands = [];
            for (const [dr, dc] of dirList(st.dir, color)) {
              for (let i = 1; i <= st.n; i++) {
                const tr = ctx.r + i * dr, tc = ctx.c + i * dc;
                if (!En.inPlay(tr, tc)) break;
                const v = n.board[tr][tc];
                if (v === null) continue;
                if (En.pieceCol(v) === En.opp(color) && !En.isShielded(v, now)) cands.push([tr, tc]);
                break;
              }
            }
          } else {
            cands = collectSel(st.sel, ctx).filter(([tr, tc]) => En.capturable(n.board[tr][tc], color, now));
          }
          const t = pick(cands, useClicked);
          if (t) {
            n.kills[color].push(En.pieceCol(n.board[t[0]][t[1]]));
            n.board[t[0]][t[1]] = null;
          }
        } else if (act === "spawn") {
          const t = pick(collectSel(st.sel, ctx).filter(([tr, tc]) =>
            !(tr === m.from[0] && tc === m.from[1]) &&          // never onto the tile we return to
            En.canLandOn(n, color, tr, tc)), useClicked);
          if (t) {
            n.board[t[0]][t[1]] = st.kind === "crew" ? color
              : st.kind === "cannon" ? { ...En.makeCannon(color), shot: 1 }
              : { kind: "custom", col: color, def: pc.def, cd: 0, shieldUntil: 0 };
          }
        } else if (act === "shield") {
          const sec = st.sec || sk.timer || 5;
          pc.shieldUntil = now + sec * 1000;
        }
      }
    };
    runActs(sk.actions);

    if (n.board[dest[0]][dest[1]] === null) n.board[dest[0]][dest[1]] = pc;
    pc.cd = (sk.cooldown || 0) + 1;
    n.last = { from: m.from, to: dest };
    return dest;
  }

  /* ---------------- registry ---------------- */

  let cache = null;
  function all() {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY)) || []; }
    catch (e) { cache = []; }
    if (!cache.length) migrateV1();
    return cache;
  }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) { /* private mode */ }
  }
  function setAll(list) { cache = list; }   // the search worker has no localStorage
  function get(id) { return all().find(d => d.id === id) || null; }
  function save(rec) {
    const a = all();
    const i = a.findIndex(d => d.id === rec.id);
    if (i >= 0) a[i] = rec; else a.push(rec);
    persist();
    return rec;
  }
  function remove(id) {
    cache = all().filter(d => d.id !== id);
    persist();
  }
  function newId() {
    return "cp" + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
  }

  // Old v1 records (kind/dirs/effect based) are translated into HPL code.
  function migrateV1() {
    let old = [];
    try { old = JSON.parse(localStorage.getItem(OLD_KEY)) || []; } catch (e) { old = []; }
    if (!old.length) return;
    const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
    const dirMap = { diag: "Diag", orth: "Orth", all: "Any" };
    for (const d of old) {
      // (migration body appends to `cache` through save())
      const L = ["piece " + (d.name || "Custom").replace(/[^A-Za-z0-9_]/g, "") + " {",
                 "    anim = Anim." + cap(ANIMS.includes(d.anim) ? d.anim : "glow") + ";", ""];
      L.push("    move {");
      for (const mv of d.moves || []) {
        const D = "Dir." + (dirMap[mv.dirs] || "Any");
        if (mv.kind === "step") L.push("        step(" + D + ");");
        else if (mv.kind === "hop") L.push("        jump(" + D + ");");
        else L.push("        run(" + D + ", " + (mv.n || 1) + ");");
      }
      L.push("    }", "");
      L.push("    capture {");
      if ((d.capture || "all") !== "none") L.push("        jump(Dir." + (dirMap[d.capture] || "Any") + ");");
      L.push("    }");
      for (const sk of d.skills || []) {
        L.push("", "    skill " + (sk.name || "Skill").replace(/[^A-Za-z0-9_]/g, "") + " {",
               "        cooldown = " + (sk.cooldown || 0) + ";",
               "        anim = Anim." + cap(ANIMS.includes(sk.anim) ? sk.anim : "glow") + ";");
        const arg = sk.arg || 2;
        if (sk.effect === "shield") {
          L.push(sk.timer ? "        timer = " + sk.timer + ";" : "        timer = 5;");
          L.push("        action { shield(" + (sk.timer || 5) + "); }");
        } else if (sk.effect === "blink") {
          L.push("        action { teleport(radius(" + arg + ", Empty)); }");
        } else if (sk.effect === "dash") {
          L.push("        action { teleport(line(Dir.Any, " + arg + ", Empty)); }");
        } else if (sk.effect === "snipe") {
          L.push("        action { strike(line(Dir.Any, " + arg + ", Enemy)); }");
        } else {
          L.push("        action { shield(5); }");
        }
        L.push("    }");
      }
      L.push("}");
      const code = L.join("\n");
      const res = parse(code);
      if (res.ok) {
        save({ id: d.id, name: res.def.name, icon: d.icon || [], code, ...res.def });
      }
    }
    try { localStorage.removeItem(OLD_KEY); } catch (e) { /* fine */ }
    persist();
  }

  /* ---------------- chip icon builder ---------------- */

  // shapes: [{ type, x, y, s, rot, color }] - x,y in 0..100 (% of the box),
  // s in 0..100, rot in degrees. Drawn inside a 100x100 view box.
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

  /* ---------------- templates ---------------- */

  const TEMPLATES = [
    {
      name: "Ninja",
      icon: [{ type: "circle", x: 50, y: 50, s: 62, rot: 0, color: "#9b7cf5" },
             { type: "triangle", x: 50, y: 52, s: 40, rot: 0, color: "#f7c631" }],
      code: [
        "// Hopture piece language - C style. Edit anything, save, play.",
        "piece Ninja",
        "{",
        "    anim = Anim.Pulse;          // default animation",
        "",
        "    move",
        "    {",
        "        step(Dir.Forward);      // one tile toward the enemy",
        "        step(Dir.Diag);         // all four diagonals",
        "        jump(Dir.Diag);         // leap over an adjacent body",
        "        run(Dir.Forward, 3);    // sprint, stops at the first body",
        "    }",
        "",
        "    capture",
        "    {",
        "        jump(Dir.Any);          // hop over an enemy, land behind it",
        "        reach(Dir.Diag, 2);     // chess style: land ON the enemy",
        "    }",
        "",
        "    skill Blink",
        "    {",
        "        cooldown = 4;           // turns",
        "        anim = Anim.Burst;",
        "        action { teleport(radius(2, Empty)); }",
        "    }",
        "",
        "    skill Guard",
        "    {",
        "        cooldown = 6;",
        "        timer = 8;              // seconds",
        "        action { shield(); }    // uncapturable for `timer`s",
        "    }",
        "}"
      ].join("\n")
    },
    {
      name: "Cloner",
      icon: [{ type: "hexagon", x: 50, y: 50, s: 66, rot: 0, color: "#81b64c" },
             { type: "circle", x: 50, y: 50, s: 30, rot: 0, color: "#f5f5ef" }],
      code: [
        "piece Cloner",
        "{",
        "    anim = Anim.Spin;",
        "",
        "    move",
        "    {",
        "        step(Dir.Diag);",
        "    }",
        "",
        "    capture",
        "    {",
        "        jump(Dir.Diag);",
        "    }",
        "",
        "    skill Split",
        "    {",
        "        cooldown = 7;",
        "        anim = Anim.Burst;",
        "        action { spawn(adjacent(Dir.Any, Empty)); }   // a copy appears",
        "    }",
        "",
        "    skill Blink",
        "    {",
        "        cooldown = 4;",
        "        action { teleport(ring(2, Empty)); }",
        "    }",
        "}"
      ].join("\n")
    },
    {
      name: "Sniper",
      icon: [{ type: "square", x: 50, y: 50, s: 58, rot: 45, color: "#5bc0eb" },
             { type: "circle", x: 50, y: 50, s: 26, rot: 0, color: "#191917" }],
      code: [
        "piece Sniper",
        "{",
        "    anim = Anim.Flash;",
        "",
        "    move",
        "    {",
        "        run(Dir.Backward, 2);   // keeps its distance",
        "        step(Dir.Diag);",
        "    }",
        "",
        "    capture",
        "    {",
        "        reach(Dir.Any, 1);",
        "    }",
        "",
        "    skill Shot",
        "    {",
        "        cooldown = 3;",
        "        anim = Anim.Flash;",
        "        action { fire(Dir.Forward, 6); }   // hits the first body ahead",
        "    }",
        "",
        "    skill Snipe",
        "    {",
        "        cooldown = 5;",
        "        action { strike(line(Dir.Any, 3, Enemy)); }",
        "    }",
        "}"
      ].join("\n")
    },
    {
      name: "Shade",
      icon: [{ type: "circle", x: 46, y: 50, s: 64, rot: 0, color: "#191917" },
             { type: "circle", x: 58, y: 42, s: 22, rot: 0, color: "#9b7cf5" }],
      code: [
        "piece Shade",
        "{",
        "    anim = Anim.Glow;",
        "",
        "    move",
        "    {",
        "        fly(Dir.Any, 2);        // glides through pieces",
        "    }",
        "",
        "    capture",
        "    {",
        "        jump(Dir.Any);",
        "    }",
        "",
        "    skill Swap",
        "    {",
        "        cooldown = 5;",
        "        anim = Anim.Spin;",
        "        action { swap(radius(2, Ally)); }   // trade places with a friend",
        "    }",
        "",
        "    skill Veil",
        "    {",
        "        cooldown = 6;",
        "        timer = 6;",
        "        action { shield(); }",
        "    }",
        "}"
      ].join("\n")
    },
    {
      name: "Berserker",
      icon: [{ type: "triangle", x: 50, y: 56, s: 66, rot: 0, color: "#e05656" },
             { type: "triangle", x: 50, y: 30, s: 34, rot: 180, color: "#f7c631" }],
      code: [
        "piece Berserker",
        "{",
        "    anim = Anim.Shake;",
        "",
        "    move",
        "    {",
        "        step(Dir.Forward);",
        "        // grows stronger as the enemy falls",
        "        if (enemy <= 2) { fly(Dir.Any, 4); }",
        "        else { step(Dir.Diag); }",
        "        if (turn % 4 == 0) { run(Dir.Forward, 2); }",
        "    }",
        "",
        "    capture",
        "    {",
        "        jump(Dir.Any);",
        "        reach(Dir.Forward, 2);",
        "    }",
        "",
        "    skill Rage",
        "    {",
        "        cooldown = 8;",
        "        anim = Anim.Burst;",
        "        action { strike(adjacent(Dir.Any, Enemy)); }",
        "    }",
        "}"
      ].join("\n")
    }
  ];

  function defaultCode() { return TEMPLATES[0].code; }

  return {
    ANIMS, SHAPES, TEMPLATES, DIR_NAMES, FILTER_NAMES, SELECTORS,
    all, setAll, get, save, remove, newId, parse, iconSVG, defaultCode,
    genMovesInto, execSkill
  };
})();
