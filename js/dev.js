/* =========================================================================
   Hopture Dev — the secret dev panel.
   Opens with the key sequence  w w a a s s d d w a s d e  typed anywhere
   on the page (ignored while typing in an input). There is no button and
   no hint pointing here anywhere in the UI - it is a secret.

   Tabs:
     Pieces    - add crew / cannon / saved custom pieces onto the board
     Custom    - the piece maker: behaviour code + icon designer (5 shapes)
                 + the 8 skill animations, saved to a local registry
     Sandbox   - enter / exit the sandbox gamemode
     Bot vs Bot - two bots with their own Elo, undo / restart / stop
   ========================================================================= */
window.HoptureDev = (function () {
  "use strict";

  const C = window.HoptureCustom;
  const SEQ = "wwaassddwasde";
  const $ = id => document.getElementById(id);

  let buf = "";
  let placing = null;          // { spec, label }
  let selIdx = -1;             // selected icon shape
  let dragShape = null;        // { idx, dx, dy, moved }
  let side = 'w';              // side used when placing custom pieces
  let editingId = null;        // def id loaded in the maker
  let statusTimer = null;

  const M = () => window.HoptureMain;

  /* ================= key sequence ================= */

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { cancelPlace(); close(); return; }
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k.length === 1 && "wasde".includes(k)) {
      buf = (buf + k).slice(-SEQ.length);
      if (buf === SEQ) { buf = ""; toggle(); }
    } else {
      buf = "";
    }
  });

  /* ================= panel ================= */

  function open(tab) {
    const p = $('devPanel');
    if (!p) return;
    p.classList.add('open');
    showTab(tab || 'pieces');
    refreshAll();
    if (!statusTimer) statusTimer = setInterval(refreshStatus, 800);
  }
  function close() {
    const p = $('devPanel');
    if (p) p.classList.remove('open');
    if (statusTimer) { clearInterval(statusTimer); statusTimer = null; }
  }
  function toggle() { $('devPanel').classList.contains('open') ? close() : open(); }
  function showTab(name) {
    document.querySelectorAll('.dev-tabs button').forEach(b =>
      b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.dev-tab').forEach(s =>
      s.classList.toggle('active', s.id === 'devTab-' + name));
  }
  function refreshAll() { refreshAddList(); refreshCustomList(); refreshStatus(); renderIcon(); }

  /* ================= pieces tab ================= */

  function refreshAddList() {
    const sel = $('devAddType');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '';
    [['crew', 'Crew piece'], ['cannon', 'Cannon']].forEach(([v, label]) => {
      for (const s of ['w', 'b']) {
        const o = document.createElement('option');
        o.value = v + ':' + s;
        o.textContent = (s === 'w' ? 'White ' : 'Black ') + label;
        sel.appendChild(o);
      }
    });
    for (const def of C.all()) {
      const o = document.createElement('option');
      o.value = 'custom:' + def.id;
      o.textContent = 'Custom: ' + def.name;
      sel.appendChild(o);
    }
    if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  }

  function currentSpec() {
    const v = $('devAddType').value;
    if (v.startsWith('custom:')) return v + ':' + side;
    return v;
  }
  function currentLabel() {
    const v = $('devAddType').value;
    if (v.startsWith('custom:')) {
      const def = C.get(v.slice(7));
      return (side === 'w' ? 'White ' : 'Black ') + (def ? def.name : 'custom');
    }
    const [kind, s] = v.split(':');
    return (s === 'w' ? 'White ' : 'Black ') + (kind === 'crew' ? 'crew' : 'cannon');
  }

  /* ================= custom list ================= */

  function refreshCustomList() {
    const box = $('devCustomList');
    if (!box) return;
    const defs = C.all();
    if (!defs.length) {
      box.innerHTML = '<div class="muted tinyhint">No custom pieces saved yet.</div>';
      return;
    }
    box.innerHTML = '';
    for (const def of defs) {
      const row = document.createElement('div');
      row.className = 'dev-row';
      const chip = document.createElement('span');
      chip.className = 'dev-mini-chip';
      chip.innerHTML = C.iconSVG(def.icon);
      const name = document.createElement('span');
      name.className = 'dev-row-name';
      name.textContent = def.name;
      const edit = document.createElement('button');
      edit.className = 'btn btn-sm'; edit.textContent = 'Edit';
      edit.addEventListener('click', () => loadDefIntoMaker(def.id));
      const del = document.createElement('button');
      del.className = 'btn btn-sm danger'; del.textContent = 'Delete';
      del.addEventListener('click', () => {
        C.remove(def.id);
        if (editingId === def.id) editingId = null;
        refreshAddList(); refreshCustomList();
      });
      row.append(chip, name, edit, del);
      box.appendChild(row);
    }
  }

  /* ================= maker: icon designer ================= */

  function draftIcon() {
    const def = editingId ? C.get(editingId) : null;
    return def ? def.icon : [];
  }
  // the working copy while editing: kept in the maker state, written on save
  let icon = [];

  const PALETTE_COLORS = ['#e05656', '#f7c631', '#5bc0eb', '#9b7cf5', '#81b64c', '#f5f5ef', '#191917'];

  function renderIcon() {
    const cv = $('icCanvas');
    if (!cv) return;
    cv.innerHTML = '';
    icon.forEach((sh, i) => {
      const d = document.createElement('div');
      d.className = 'ic-shape' + (i === selIdx ? ' sel' : '');
      d.style.left = (sh.x - sh.s / 2) + '%';
      d.style.top = (sh.y - sh.s / 2) + '%';
      d.style.width = sh.s + '%';
      d.style.height = sh.s + '%';
      const svg = document.createElement('div');
      svg.className = 'ic-shape-svg';
      svg.style.transform = `rotate(${sh.rot || 0}deg)`;
      svg.innerHTML = C.iconSVG([{ ...sh, x: 50, y: 50, s: 100 }]);
      d.appendChild(svg);
      d.addEventListener('pointerdown', e => startShapeDrag(e, i));
      cv.appendChild(d);
    });
    syncShapeCtrls();
    renderPreview();
  }

  function renderPreview() {
    const w = $('mkPreviewW'), b = $('mkPreviewB');
    if (w) w.innerHTML = C.iconSVG(icon);
    if (b) b.innerHTML = C.iconSVG(icon);
  }

  function syncShapeCtrls() {
    const sh = icon[selIdx];
    $('icSize').disabled = !sh;
    $('icRot').disabled = !sh;
    $('icColor').disabled = !sh;
    $('icDel').disabled = !sh;
    $('icDel').textContent = sh ? 'Delete shape' : 'Delete (none picked)';
    if (sh) {
      $('icSize').value = sh.s;
      $('icRot').value = sh.rot || 0;
      $('icColor').value = sh.color;
    }
  }

  function startShapeDrag(e, i) {
    e.preventDefault();
    if (!icon[i]) return;
    selIdx = i;
    const cv = $('icCanvas');
    const rect = cv.getBoundingClientRect();
    const sh = icon[i];
    dragShape = {
      idx: i, moved: false,
      dx: sh.x - (e.clientX - rect.left) / rect.width * 100,
      dy: sh.y - (e.clientY - rect.top) / rect.height * 100
    };
    renderIcon();
    // the drag continues on window so shapes can be dragged out of the palette
    const move = ev => {
      if (!dragShape) return;
      const r2 = cv.getBoundingClientRect();
      const sh2 = icon[dragShape.idx];
      if (!sh2) return;
      const nx = Math.max(3, Math.min(97, (ev.clientX - r2.left) / r2.width * 100 + dragShape.dx));
      const ny = Math.max(3, Math.min(97, (ev.clientY - r2.top) / r2.height * 100 + dragShape.dy));
      if (Math.abs(nx - sh2.x) > 0.5 || Math.abs(ny - sh2.y) > 0.5) dragShape.moved = true;
      sh2.x = Math.round(nx * 10) / 10;
      sh2.y = Math.round(ny * 10) / 10;
      renderIcon();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      dragShape = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function addShape(type) {
    if (icon.length >= 24) return;
    const col = PALETTE_COLORS[icon.length % PALETTE_COLORS.length];
    icon.push({ type, x: 50, y: 50, s: 42, rot: 0, color: col });
    selIdx = icon.length - 1;
    renderIcon();
  }

  /* ================= maker: code ================= */

  // the templates dropdown (no native popup)
  let tplMenu = null;

  function closeTplMenu() {
    if (tplMenu) { tplMenu.remove(); tplMenu = null; }
  }

  function openTplMenu(anchor) {
    closeTplMenu();
    tplMenu = document.createElement('div');
    tplMenu.className = 'tpl-menu open';
    for (const t of C.TEMPLATES) {
      const b = document.createElement('button');
      b.type = 'button';
      const ic = document.createElement('span');
      ic.className = 'tpl-ic';
      ic.innerHTML = C.iconSVG(t.icon);
      const nm = document.createElement('b');
      nm.textContent = t.name;
      b.append(ic, nm);
      b.addEventListener('click', () => {
        $('mkCode').value = t.code;
        icon = t.icon.map(s => ({ ...s }));
        selIdx = -1;
        editingId = null;
        closeTplMenu();
        validateCode();
        renderIcon();
        $('mkStatus').textContent = 'Loaded the "' + t.name + '" template - tweak it, then Save piece.';
        $('mkStatus').className = 'mk-status';
      });
      tplMenu.appendChild(b);
    }
    anchor.parentNode.appendChild(tplMenu);
    const r = anchor.getBoundingClientRect();
    tplMenu.style.left = Math.max(6, r.left - 120) + 'px';
    tplMenu.style.top = (r.bottom + window.scrollY + 6) + 'px';
  }

  const ANIM_PASCAL = s => s ? s[0].toUpperCase() + s.slice(1) : s;

  function setAnim(name) {
    const ta = $('mkCode');
    const lines = ta.value.split(/\r?\n/);
    const i = lines.findIndex(l => /^anim\s*=\s*Anim\.\w+\s*;\s*$/.test(l.trim()));
    if (i >= 0) lines[i] = 'anim = Anim.' + ANIM_PASCAL(name) + ';';
    else lines.splice(0, 0, 'anim = Anim.' + ANIM_PASCAL(name) + ';');
    ta.value = lines.join('\n');
    validateCode();
  }

  function validateCode() {
    const res = C.parse($('mkCode').value);
    const box = $('mkErrors');
    if (res.errors.length) {
      box.innerHTML = res.errors.map(e =>
        `<div class="mk-err">line ${e.line}: ${e.msg}</div>`).join('');
    } else {
      box.innerHTML = '<div class="mk-ok">Looks good - ' +
        res.def.moves.length + ' move rule(s), ' + res.def.captures.length +
        ' capture rule(s), ' + res.def.skills.length + ' skill(s).</div>';
    }
    return res;
  }

  function loadDefIntoMaker(id) {
    const def = C.get(id);
    if (!def) return;
    editingId = id;
    icon = (def.icon || []).map(s => ({ ...s }));
    selIdx = -1;
    $('mkCode').value = def.code || '';
    showTab('maker');
    validateCode();
    renderIcon();
  }

  function saveMaker() {
    const res = validateCode();
    if (!res.ok) {
      $('mkStatus').textContent = 'Fix the errors first.';
      $('mkStatus').className = 'mk-status bad';
      return;
    }
    const def = res.def;
    const rec = { id: editingId || C.newId(), name: def.name, anim: def.anim,
                  moves: def.moves, captures: def.captures, skills: def.skills,
                  ok: def.ok, code: $('mkCode').value, icon: icon.map(s => ({ ...s })) };
    C.save(rec);
    // the next Save is a NEW piece unless a piece was explicitly loaded for
    // editing - keeping the id here would silently overwrite the saved piece
    // with whatever code is typed next
    editingId = null;
    $('mkStatus').textContent = 'Saved "' + rec.name + '" - it is now in the Pieces tab. Load it from the list to edit it.';
    $('mkStatus').className = 'mk-status good';
    refreshAddList();
    refreshCustomList();
  }

  /* ================= placing ================= */

  function startPlace(spec, label) {
    placing = { spec, label };
    document.body.classList.add('dev-placing');
    const b = $('devBanner');
    b.innerHTML = `<b>Placing:</b> ${label} - click tiles to place. ` +
      `<button id="devBannerDone">Done</button>`;
    b.style.display = 'flex';
    $('devBannerDone').addEventListener('click', cancelPlace);
  }
  function cancelPlace() {
    placing = null;
    document.body.classList.remove('dev-placing');
    const b = $('devBanner');
    if (b) { b.style.display = 'none'; b.innerHTML = ''; }
  }

  // capture-phase handlers: while placing, the board belongs to the dev panel
  const boardEl = $('board');
  boardEl.addEventListener('pointerdown', e => {
    if (!placing) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.button === 2) cancelPlace();          // right-click stops placing
  }, true);
  boardEl.addEventListener('click', e => {
    if (!placing) return;
    e.stopPropagation();
    e.preventDefault();
    const t = window.HoptureUI.tileFromPoint(e.clientX, e.clientY);
    if (t && window.HoptureEngine.inPlay(t[0], t[1])) {
      if (M().place(t[0], t[1], placing.spec)) {
        window.HoptureSound.sfx('select');
      }
    }
  }, true);

  /* ================= bot vs bot tab ================= */

  function refreshStatus() {
    const st = $('bvbStatus');
    if (st && M()) {
      const m = M().mode();
      const run = M().bvb.running();
      st.textContent = m !== 'bvb'
        ? 'Not in bot vs bot mode - press Start.'
        : (run ? 'Running. Undo steps back one move.' : 'Stopped. Press Start to resume.');
    }
    const sb = $('devSandboxBtn');
    if (sb && M()) {
      const inSb = M().mode() === 'sandbox';
      sb.textContent = inSb ? 'Exit sandbox' : 'Enter sandbox';
    }
    if (M() && M().mode() === 'bvb') {
      const elos = M().bvb.elos();
      if (document.activeElement !== $('bvbW')) $('bvbW').value = elos.w;
      if (document.activeElement !== $('bvbB')) $('bvbB').value = elos.b;
    }
  }

  /* ================= wiring ================= */

  function init() {
    // tabs
    document.querySelectorAll('.dev-tabs button').forEach(b =>
      b.addEventListener('click', () => showTab(b.dataset.tab)));
    $('devClose').addEventListener('click', close);
    // click on the dark backdrop closes the panel
    $('devPanel').addEventListener('pointerdown', e => {
      if (e.target === $('devPanel')) close();
    });

    // pieces tab
    document.querySelectorAll('#devSideSeg button').forEach(b =>
      b.addEventListener('click', () => {
        side = b.dataset.dside;
        document.querySelectorAll('#devSideSeg button').forEach(x =>
          x.classList.toggle('active', x === b));
      }));
    $('devPlaceBtn').addEventListener('click', () =>
      startPlace(currentSpec(), currentLabel()));

    // maker: icon designer
    document.querySelectorAll('.ic-palette button').forEach(b =>
      b.addEventListener('pointerdown', e => {
        e.preventDefault();
        addShape(b.dataset.shape);
        // drag the fresh shape straight to its spot
        startShapeDrag(e, selIdx);
      }));
    $('icSize').addEventListener('input', e => {
      if (icon[selIdx]) { icon[selIdx].s = +e.target.value; renderIcon(); }
    });
    $('icRot').addEventListener('input', e => {
      if (icon[selIdx]) { icon[selIdx].rot = +e.target.value; renderIcon(); }
    });
    $('icColor').addEventListener('input', e => {
      if (icon[selIdx]) { icon[selIdx].color = e.target.value; renderIcon(); }
    });
    $('icDel').addEventListener('click', () => {
      if (icon[selIdx]) { icon.splice(selIdx, 1); selIdx = -1; renderIcon(); }
    });
    $('icClear').addEventListener('click', () => { icon = []; selIdx = -1; renderIcon(); });

    // maker: code
    $('mkCode').addEventListener('input', validateCode);
    document.querySelectorAll('#mkAnims button').forEach(b =>
      b.addEventListener('click', () => setAnim(b.dataset.anim)));
    $('mkExample').addEventListener('click', e => {
      e.stopPropagation();
      if (tplMenu) closeTplMenu();
      else openTplMenu($('mkExample'));
    });
    document.addEventListener('click', e => {
      if (tplMenu && !tplMenu.contains(e.target) && e.target !== $('mkExample')) closeTplMenu();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTplMenu(); });
    $('mkSave').addEventListener('click', saveMaker);

    // sandbox tab
    $('devSandboxBtn').addEventListener('click', () => {
      if (M().mode() === 'sandbox') M().sandbox.exit();
      else { M().sandbox.enter(); close(); }
    });

    // bvb tab
    $('bvbStart').addEventListener('click', () => {
      M().bvb.setElo($('bvbW').value, $('bvbB').value);
      if (M().mode() !== 'bvb') M().setMode('bvb');
      M().bvb.start();
      refreshStatus();
    });
    $('bvbStop').addEventListener('click', () => { M().bvb.stop(); refreshStatus(); });
    $('bvbRestart').addEventListener('click', () => {
      if (M().mode() !== 'bvb') {
        M().bvb.setElo($('bvbW').value, $('bvbB').value);
        M().setMode('bvb');
      } else {
        M().restart();
      }
      refreshStatus();
    });
    $('bvbUndo').addEventListener('click', () => M().undo());

    refreshAll();
  }

  init();

  // tiny public surface (main.js uses open() for the sandbox "Add piece")
  return {
    open,
    close,
    toggle,
    placing: () => !!placing,
    cancelPlace
  };
})();
