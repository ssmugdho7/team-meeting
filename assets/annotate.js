/* SmartMeet screen-share annotation.
 *
 * Anyone in the call can draw over a shared screen; strokes travel peer-to-peer over the existing per-peer
 * `captions` RTCDataChannel, multiplexed with a distinct message kind: every message is JSON whose first key is
 * "k":"ann" (room.js routes those here before its caption parser).
 *
 * Messages (sender pid = the data channel's peer, never trusted from the payload):
 *   {k:'ann', t:'share', p, sid, allow}        presenter → all: announces its share id + "allow others" setting
 *   {k:'ann', t:'end',   p, sid}               presenter → all: share stopped, wipe everything
 *   {k:'ann', t:'s',     p, sid, id, tool, c, o, pts:[x,y,…], done?}
 *                                              a stroke chunk: points from index `o` replace/extend the stroke
 *   {k:'ann', t:'laser', p, sid, c, pts:[x,y,…], off?}   ephemeral laser pointer positions
 *   {k:'ann', t:'undo',  p, sid, id}           remove the sender's stroke `id`
 *   {k:'ann', t:'clear', p, sid, all?}         remove the sender's strokes (all: every stroke; presenter only)
 * `p` is the presenter's pid and `sid` its share id — together they key the screen share. Every coordinate is
 * normalised 0..1 to the displayed video content rect (object-fit: contain letterboxing removed), so each viewer
 * maps strokes onto its own rect.
 */
(function () {
  'use strict';

  var TOOLS = ['pen', 'highlighter', 'arrow', 'box'];
  var KEYS = { p: 'pen', h: 'highlighter', a: 'arrow', b: 'box', l: 'laser' };
  var LABEL = { pen: 'Pen', highlighter: 'Highlighter', arrow: 'Arrow', box: 'Box', laser: 'Laser pointer' };
  var SWATCH = ['#ff5252', '#ffd43b', '#40c057', '#4dabf7', '#ffffff'];
  var MAX_PTS = 2000, MAX_STROKES = 200, MAX_SHARE_PTS = 120000, MAX_CHUNK = 600, MAX_RAW = 65536;
  var FLUSH_MS = 40, TAG_MS = 1500, TRAIL_MS = 450, DOT_MS = 1200;
  var ID_RE = /^[A-Za-z0-9_-]{1,24}$/, COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  var IC = {
    pen: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
    highlighter: 'M16.2 2.6l5.2 5.2-8.7 8.7H7.5v-5.2l8.7-8.7zM9.5 12.1v2.4h2.4l6.7-6.7-2.4-2.4-6.7 6.7zM3 19h18v3H3z',
    arrow: 'M4.7 17.9L16.6 6H10V4h10v10h-2V7.4L6.1 19.3z',
    box: 'M3 3h18v18H3V3zm2 2v14h14V5H5z',
    laser: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM2 11h4v2H2zm16 0h4v2h-4zM11 2h2v4h-2zm0 16h2v4h-2zM4.2 5.6l1.4-1.4 2.8 2.8L7 8.4zm11.4 11.4l1.4-1.4 2.8 2.8-1.4 1.4zM4.2 18.4l2.8-2.8 1.4 1.4-2.8 2.8zM15.6 7l2.8-2.8 1.4 1.4L17 8.4z',
    undo: 'M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z',
    eraser: 'M15.14 3a2 2 0 0 1 1.41.59l4.24 4.24a2 2 0 0 1 0 2.83L12.4 19H20v2H8.83l-5.62-5.62a2 2 0 0 1 0-2.83l10.5-10A2 2 0 0 1 15.14 3zM9.6 9.95l-5 4.76 4.29 4.29h2.68l2.6-2.6L9.6 9.95z',
    clearAll: 'M15 16h4v2h-4zm0-8h7v2h-7zm0 4h6v2h-6zM3 18c0 1.1.9 2 2 2h6c1.1 0 2-.9 2-2V8H3v10zM14 5h-3l-1-1H6L5 5H2v2h12z',
    snap: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9z',
    grip: 'M9 4a2 2 0 100 4 2 2 0 000-4zm6 0a2 2 0 100 4 2 2 0 000-4zM9 10a2 2 0 100 4 2 2 0 000-4zm6 0a2 2 0 100 4 2 2 0 000-4zM9 16a2 2 0 100 4 2 2 0 000-4zm6 0a2 2 0 100 4 2 2 0 000-4z',
    close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'
  };
  function svg(n) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + IC[n] + '"/></svg>'; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function r4(v) { return Math.round(v * 10000) / 10000; }

  function init(api) {
    var S = api.S;
    var shares = {};      // presenter pid -> share {p, sid, allow, confirmed, seenOn, strokes: Map(key -> stroke), toasted:{}}
    var tiles = {};       // presenter pid -> tile view {tile, canvas, ctx, ro, tags:{}, lasers:{}, dirty}
    var A = { on: false, pid: null, tool: 'pen', color: null, cur: null, laser: null, flushT: null, seq: 0, mine: [] };
    var raf = 0;

    function myColor() { if (!A.color) A.color = api.color(S.name); return A.color; }
    function swatches() {
      var mine = api.color(S.name), list = [mine];
      SWATCH.forEach(function (c) { if (list.length < 5 && c.toLowerCase() !== mine.toLowerCase()) list.push(c); });
      return list;
    }
    function newId() { return (S.me || 0).toString(36) + Date.now().toString(36).slice(-5) + (A.seq++).toString(36); }

    // ------------------------------------------------------------ transport
    function sendTo(pid, obj) {
      var p = S.peers[pid], ch = p && p.dc;
      if (!ch || ch.readyState !== 'open' || ch.bufferedAmount > 4e6) return;
      try { ch.send(JSON.stringify(obj)); } catch (e) {}
    }
    function broadcast(obj) {
      var msg = JSON.stringify(obj);
      Object.keys(S.peers).forEach(function (k) {
        var ch = S.peers[k].dc;
        if (ch && ch.readyState === 'open' && ch.bufferedAmount < 4e6) { try { ch.send(msg); } catch (e) {} }
      });
    }
    function msg(t, sh, extra) { var m = { k: 'ann', t: t, p: sh.p, sid: sh.sid }; for (var k in extra) m[k] = extra[k]; return m; }

    // ------------------------------------------------------------ share bookkeeping
    function newShare(p, sid, confirmed) {
      wipe(p);
      return (shares[p] = { p: p, sid: sid, allow: true, confirmed: !!confirmed, seenOn: false, strokes: new Map(), pts: 0, toasted: {} });
    }
    function wipe(p) {
      var had = !!shares[p];
      delete shares[p];
      if (A.pid === p && A.on) setOn(false);
      A.mine = A.mine.filter(function (k) { return k.p !== p; });
      var v = tiles[p];
      if (v) { v.lasers = {}; Object.keys(v.tags).forEach(function (a) { v.tags[a].el.remove(); }); v.tags = {}; v.dirty = true; kick(); }
      return had;
    }
    /** Resolve the share a message refers to; strokes from other viewers may arrive before the presenter's announce. */
    function shareFor(p, sid, from) {
      var sh = shares[p];
      if (p === S.me) return sh && sh.sid === sid ? sh : null;
      if (from !== p && (!S.participants[p] || S.participants[p].status !== 'joined')) return null;
      if (!sh || sh.sid !== sid) {
        if (sh && sh.confirmed && from !== p) return null;   // stale share id
        sh = newShare(p, sid, from === p);
      }
      if (from === p) sh.confirmed = true;
      return sh;
    }
    function authorCount(sh, author) { var n = 0; sh.strokes.forEach(function (s) { if (s.a === author) n++; }); return n; }
    function removeStroke(sh, key) { var s = sh.strokes.get(key); if (!s) return; sh.pts -= s.pts.length / 2; sh.strokes.delete(key); }

    // ------------------------------------------------------------ incoming
    function validPts(a) {
      if (!Array.isArray(a) || a.length % 2 || a.length > MAX_CHUNK * 2) return null;
      var out = new Array(a.length);
      for (var i = 0; i < a.length; i++) { var v = a[i]; if (typeof v !== 'number' || !isFinite(v)) return null; out[i] = clamp01(v); }
      return out;
    }
    function onMessage(from, raw) {
      if (typeof raw !== 'string' || raw.length > MAX_RAW) return;
      var m; try { m = JSON.parse(raw); } catch (e) { return; }
      try { handle(from, m); } catch (e) { /* never let a peer's message break the call */ }
    }
    function handle(from, m) {
      if (!m || typeof m !== 'object' || m.k !== 'ann' || typeof m.t !== 'string') return;
      if (typeof m.p !== 'number' || (m.p | 0) !== m.p || typeof m.sid !== 'string' || !ID_RE.test(m.sid)) return;
      if (typeof from !== 'number' || from === S.me) return;
      var p = m.p;
      if (m.t === 'share' || m.t === 'end') {
        if (from !== p) return;                                // only the presenter speaks for its share
        if (m.t === 'end') { if (shares[p] && shares[p].sid === m.sid) wipe(p); return; }
        var sh0 = shareFor(p, m.sid, from); if (!sh0) return;
        var allow = m.allow !== false;
        if (sh0.allow !== allow) {
          sh0.allow = allow;
          if (!allow && A.on && A.pid === p) { setOn(false); api.toast(api.nameOf(p) + ' turned off annotation'); }
        }
        renderBars();
        return;
      }
      var sh = shareFor(p, m.sid, from); if (!sh) return;
      var v = tiles[p];
      if (m.t === 's') {
        if (from !== p && !sh.allow) return;
        if (typeof m.id !== 'string' || !ID_RE.test(m.id) || TOOLS.indexOf(m.tool) < 0 || typeof m.c !== 'string' || !COLOR_RE.test(m.c)) return;
        var o = m.o; if (typeof o !== 'number' || (o | 0) !== o || o < 0 || o > MAX_PTS) return;
        var pts = validPts(m.pts); if (!pts) return;
        var key = from + ':' + m.id, st = sh.strokes.get(key);
        if (!st) {
          if (o !== 0 || authorCount(sh, from) >= MAX_STROKES) return;
          st = { a: from, id: m.id, tool: m.tool, c: m.c, pts: [], done: false };
          sh.strokes.set(key, st);
          if (p === S.me && !sh.toasted[from] && !api.previewShown()) {
            sh.toasted[from] = true;
            api.toast(api.nameOf(from) + ' is annotating your screen', [{ label: 'Show preview', primary: true, fn: api.showPreview }], { ms: 10000 });
          }
        }
        if (o > st.pts.length / 2) return;
        if (st.tool === 'arrow' || st.tool === 'box') { if (o + pts.length / 2 > 2) return; }
        var keep = Math.min(o, st.pts.length / 2), room = Math.min(MAX_PTS - keep, MAX_SHARE_PTS - (sh.pts - st.pts.length / 2 + keep));
        if (room <= 0 && pts.length) return;
        if (pts.length / 2 > room) pts = pts.slice(0, room * 2);
        sh.pts -= st.pts.length / 2;
        st.pts.length = keep * 2;
        for (var i = 0; i < pts.length; i++) st.pts.push(pts[i]);
        sh.pts += st.pts.length / 2;
        if (m.done === true || m.done === 1) st.done = true;
        if (pts.length && (!st.done || (v && v.tags[from]))) tag(p, from, st.c, pts[pts.length - 2], pts[pts.length - 1]);
        dirty(p);
      } else if (m.t === 'laser') {
        if (from !== p && !sh.allow) return;
        if (!v) return;
        var lp = validPts(m.pts); if (!lp) return;
        var c = typeof m.c === 'string' && COLOR_RE.test(m.c) ? m.c : '#ff5252';
        var L = v.lasers[from] || (v.lasers[from] = { c: c, trail: [], last: 0, off: false });
        L.c = c; L.off = m.off === true || m.off === 1;
        var now = performance.now(), n = lp.length / 2;
        for (var j = 0; j < n; j++) L.trail.push({ x: lp[j * 2], y: lp[j * 2 + 1], t: now - (n - 1 - j) * (FLUSH_MS / Math.max(1, n)) });
        if (L.trail.length > 200) L.trail.splice(0, L.trail.length - 200);
        if (n) { L.last = now; tag(p, from, c, lp[lp.length - 2], lp[lp.length - 1]); }
        dirty(p);
      } else if (m.t === 'undo') {
        if (typeof m.id !== 'string' || !ID_RE.test(m.id)) return;
        removeStroke(sh, from + ':' + m.id); dirty(p);
      } else if (m.t === 'clear') {
        if (m.all && from === p) { sh.strokes.clear(); sh.pts = 0; A.mine = A.mine.filter(function (k) { return k.p !== p; }); }
        else { Array.from(sh.strokes.keys()).forEach(function (k) { if (sh.strokes.get(k).a === from) removeStroke(sh, k); }); }
        dirty(p);
      }
    }

    /** A data channel to `pid` opened: bring that peer up to date (share announce + my strokes on every share). */
    function onChannelOpen(pid) {
      Object.keys(shares).forEach(function (k) {
        var sh = shares[k];
        if (sh.p === S.me) sendTo(pid, msg('share', sh, { allow: sh.allow }));
        sh.strokes.forEach(function (st) { if (st.a === S.me && st.pts.length) sendStroke(pid, sh, st); });
      });
    }
    function sendStroke(pid, sh, st) {
      for (var o = 0; o < st.pts.length / 2; o += MAX_CHUNK) {
        var chunk = st.pts.slice(o * 2, (o + MAX_CHUNK) * 2).map(r4), last = o + MAX_CHUNK >= st.pts.length / 2;
        sendTo(pid, msg('s', sh, { id: st.id, tool: st.tool, c: st.c, o: o, pts: chunk, done: last && st.done ? 1 : undefined }));
      }
    }
    function onPeerGone(pid) {
      Object.keys(tiles).forEach(function (k) {
        var v = tiles[k]; delete v.lasers[pid];
        if (v.tags[pid]) { v.tags[pid].el.remove(); delete v.tags[pid]; }
        v.dirty = true;
      });
      kick();
    }

    // ------------------------------------------------------------ geometry + drawing
    /** displayed video content rect inside the tile (object-fit: contain), in CSS px */
    function geom(v) {
      var vid = v.video, bw = vid.clientWidth, bh = vid.clientHeight, ox = vid.offsetLeft, oy = vid.offsetTop;
      var vw = vid.videoWidth, vh = vid.videoHeight;
      if (!vw || !vh || !bw || !bh) return { x: ox, y: oy, w: bw || v.tile.clientWidth, h: bh || v.tile.clientHeight, ok: false };
      var s = Math.min(bw / vw, bh / vh), w = vw * s, h = vh * s;
      return { x: ox + (bw - w) / 2, y: oy + (bh - h) / 2, w: w, h: h, ok: true };
    }
    function widthFor(tool, w) {
      if (tool === 'highlighter') return Math.max(10, w * 0.022);
      if (tool === 'pen') return Math.max(2, w * 0.0035);
      return Math.max(2.5, w * 0.0042);
    }
    function drawStroke(ctx, st, g) {
      var p = st.pts, n = p.length / 2; if (!n) return;
      var X = function (i) { return g.x + p[i * 2] * g.w; }, Y = function (i) { return g.y + p[i * 2 + 1] * g.h; };
      var lw = widthFor(st.tool, g.w);
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = lw; ctx.strokeStyle = st.c; ctx.fillStyle = st.c;
      if (st.tool === 'highlighter') { ctx.globalAlpha = 0.38; }
      else { ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = Math.max(1, lw * 0.6); }
      if (st.tool === 'pen' || st.tool === 'highlighter') {
        ctx.beginPath();
        if (n === 1) { ctx.arc(X(0), Y(0), lw / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
        ctx.moveTo(X(0), Y(0));
        if (n === 2) ctx.lineTo(X(1), Y(1));
        else {
          for (var i = 1; i < n - 1; i++) ctx.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2);
          ctx.lineTo(X(n - 1), Y(n - 1));
        }
        ctx.stroke();
      } else if (n >= 2) {
        var x0 = X(0), y0 = Y(0), x1 = X(1), y1 = Y(1);
        if (st.tool === 'box') {
          ctx.beginPath(); ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.stroke();
        } else {
          var dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
          if (len < 1) { ctx.restore(); return; }
          var head = Math.min(len * 0.6, Math.max(12, lw * 4.2)), ang = Math.atan2(dy, dx), spread = 0.45;
          var bx = x1 - Math.cos(ang) * head * 0.8, by = y1 - Math.sin(ang) * head * 0.8;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(bx, by); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - Math.cos(ang - spread) * head, y1 - Math.sin(ang - spread) * head);
          ctx.lineTo(x1 - Math.cos(ang + spread) * head, y1 - Math.sin(ang + spread) * head);
          ctx.closePath(); ctx.lineWidth = Math.max(1, lw * 0.6); ctx.fill(); ctx.stroke();
        }
      }
      ctx.restore();
    }
    /** returns true while the laser still needs animation frames */
    function drawLaser(ctx, L, g, now) {
      var tr = L.trail;
      while (tr.length && now - tr[0].t > TRAIL_MS) tr.shift();
      var idle = now - L.last, r = Math.max(5, g.w * 0.008);
      var alive = tr.length > 0 || (!L.off && idle < DOT_MS + 300);
      if (!alive) return false;
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (var i = 1; i < tr.length; i++) {
        var a = 1 - (now - tr[i].t) / TRAIL_MS; if (a <= 0) continue;
        ctx.globalAlpha = a * 0.75; ctx.strokeStyle = L.c; ctx.lineWidth = r * (0.4 + a * 0.9);
        ctx.beginPath(); ctx.moveTo(g.x + tr[i - 1].x * g.w, g.y + tr[i - 1].y * g.h); ctx.lineTo(g.x + tr[i].x * g.w, g.y + tr[i].y * g.h); ctx.stroke();
      }
      var head = L.headX != null ? L : null;
      if (tr.length) { L.headX = tr[tr.length - 1].x; L.headY = tr[tr.length - 1].y; head = L; }
      if (head && !L.off && idle < DOT_MS + 300) {
        var fa = idle < DOT_MS ? 1 : 1 - (idle - DOT_MS) / 300;
        var hx = g.x + L.headX * g.w, hy = g.y + L.headY * g.h;
        ctx.globalAlpha = fa; ctx.shadowColor = L.c; ctx.shadowBlur = r * 3;
        ctx.fillStyle = L.c; ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(hx, hy, r * 0.42, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      return true;
    }
    function paint(v, now) {
      var tile = v.tile, cw = tile.clientWidth, ch = tile.clientHeight, dpr = window.devicePixelRatio || 1;
      var W = Math.max(1, Math.round(cw * dpr)), H = Math.max(1, Math.round(ch * dpr));
      if (v.canvas.width !== W || v.canvas.height !== H) { v.canvas.width = W; v.canvas.height = H; }
      var ctx = v.ctx; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var g = v.g = geom(v), sh = shares[v.p], live = false;
      if (sh) sh.strokes.forEach(function (st) { drawStroke(ctx, st, g); });
      if (A.cur && A.cur.p === v.p) drawStroke(ctx, A.cur.st, g);
      Object.keys(v.lasers).forEach(function (a) { if (drawLaser(ctx, v.lasers[a], g, now)) live = true; else delete v.lasers[a]; });
      Object.keys(v.tags).forEach(function (a) { placeTag(v, v.tags[a]); });
      v.dirty = false;
      return live;
    }
    function frame() {
      raf = 0;
      var now = performance.now(), again = false;
      Object.keys(tiles).forEach(function (k) {
        var v = tiles[k];
        if (v.dirty || Object.keys(v.lasers).length) { if (paint(v, now)) again = true; }
      });
      if (again) kick();
    }
    function kick() { if (!raf) raf = requestAnimationFrame(frame); }
    function dirty(p) { var v = tiles[p]; if (v) { v.dirty = true; kick(); } }

    // name tags: "Ben" in the author's colour next to whoever is drawing; fades after 1.5 s idle
    function tag(p, author, c, x, y) {
      var v = tiles[p]; if (!v || author === S.me) return;
      var t = v.tags[author];
      if (!t) {
        t = v.tags[author] = { el: document.createElement('div'), x: x, y: y, timer: null };
        t.el.className = 'ann-tag'; t.el.setAttribute('aria-hidden', 'true');
        v.tile.appendChild(t.el);
      }
      t.el.textContent = api.nameOf(author);
      t.el.style.background = c; t.el.style.color = lightColor(c) ? '#111' : '#fff';
      t.x = x; t.y = y; placeTag(v, t);
      t.el.classList.add('on');
      clearTimeout(t.timer);
      t.timer = setTimeout(function () { t.el.classList.remove('on'); }, TAG_MS);
    }
    function placeTag(v, t) {
      var g = v.g || geom(v), tw = v.tile.clientWidth, th = v.tile.clientHeight;
      var px = Math.min(Math.max(0, g.x + t.x * g.w + 12), Math.max(0, tw - (t.el.offsetWidth || 60) - 4));
      var py = Math.min(Math.max(0, g.y + t.y * g.h + 10), Math.max(0, th - 26));
      t.el.style.transform = 'translate(' + Math.round(px) + 'px,' + Math.round(py) + 'px)';
    }
    function lightColor(c) {
      var n = parseInt(c.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
      return (r * 299 + g * 587 + b * 114) / 1000 > 160;
    }

    // ------------------------------------------------------------ local drawing (Pointer Events)
    function norm(v, e) {
      var rect = v.canvas.getBoundingClientRect(), g = v.g || geom(v);
      return [clamp01((e.clientX - rect.left - g.x) / (g.w || 1)), clamp01((e.clientY - rect.top - g.y) / (g.h || 1))];
    }
    function bindCanvas(v) {
      var c = v.canvas, down = false;
      c.addEventListener('pointerdown', function (e) {
        if (!A.on || A.pid !== v.p || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch (x) {}
        down = true; v.g = geom(v);
        var pt = norm(v, e);
        if (A.tool === 'laser') { laserPoint(v, pt); return; }
        var sh = shares[v.p]; if (!sh) return;
        if (authorCount(sh, S.me) >= MAX_STROKES) { api.toast('You\'ve reached the annotation limit. Clear some of your drawings first.'); return; }
        var st = { a: S.me, id: newId(), tool: A.tool, c: myColor(), pts: [pt[0], pt[1]], done: false };
        if (st.tool === 'arrow' || st.tool === 'box') st.pts.push(pt[0], pt[1]);
        A.cur = { p: v.p, sh: sh, st: st, sent: 0 };
        startFlush(); dirty(v.p);
      });
      c.addEventListener('pointermove', function (e) {
        if (!A.on || A.pid !== v.p) return;
        if (A.tool === 'laser') {
          if (!down && e.pointerType !== 'mouse') return;
          var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; if (!evs.length) evs = [e];
          evs.forEach(function (ev) { laserPoint(v, norm(v, ev)); });
          return;
        }
        var cur = A.cur; if (!cur || cur.p !== v.p || !down) return;
        var st = cur.st;
        if (st.tool === 'arrow' || st.tool === 'box') { var q = norm(v, e); st.pts[2] = q[0]; st.pts[3] = q[1]; cur.sent = 0; dirty(v.p); return; }
        var list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; if (!list.length) list = [e];
        var g = v.g || geom(v);
        list.forEach(function (ev) {
          if (st.pts.length / 2 >= MAX_PTS) return;
          var p = norm(v, ev), n = st.pts.length;
          var dx = (p[0] - st.pts[n - 2]) * g.w, dy = (p[1] - st.pts[n - 1]) * g.h;
          if (dx * dx + dy * dy < 2.25) return;                      // < 1.5 px: skip jitter
          st.pts.push(p[0], p[1]);
        });
        dirty(v.p);
      });
      var end = function (e) {
        if (!down) return; down = false;
        try { c.releasePointerCapture(e.pointerId); } catch (x) {}
        if (A.tool === 'laser') { if (e.pointerType !== 'mouse') laserOff(v); return; }
        finishStroke();
      };
      c.addEventListener('pointerup', end);
      c.addEventListener('pointercancel', end);
      c.addEventListener('pointerleave', function (e) { if (A.tool === 'laser' && !down && e.pointerType === 'mouse') laserOff(v); });
    }
    function laserPoint(v, pt) {
      var L = v.lasers[S.me] || (v.lasers[S.me] = { c: myColor(), trail: [], last: 0, off: false });
      L.c = myColor(); L.off = false; L.last = performance.now(); L.trail.push({ x: pt[0], y: pt[1], t: L.last });
      if (!A.laser) A.laser = { p: v.p, pts: [] };
      A.laser.pts.push(pt[0], pt[1]);
      startFlush(); dirty(v.p);
    }
    function laserOff(v) {
      var L = v.lasers[S.me]; if (L) { L.off = true; dirty(v.p); }
      var sh = shares[v.p]; flush();
      if (sh) broadcast(msg('laser', sh, { c: myColor(), pts: [], off: 1 }));
    }
    function finishStroke() {
      var cur = A.cur; if (!cur) return;
      var st = cur.st; st.done = true;
      var sh = shares[cur.p];
      if (sh && sh === cur.sh && !(st.tool !== 'pen' && st.tool !== 'highlighter' && st.pts[0] === st.pts[2] && st.pts[1] === st.pts[3])) {
        sh.strokes.set(S.me + ':' + st.id, st); sh.pts += st.pts.length / 2;
        A.mine.push({ p: cur.p, id: st.id });
        flush(true);
      } else if (cur.sent && sh) broadcast(msg('undo', sh, { id: st.id }));
      A.cur = null; dirty(cur.p);
    }
    function startFlush() { if (!A.flushT) A.flushT = setInterval(function () { flush(); }, FLUSH_MS); }
    /** stream the active stroke's new points (and laser positions) in small batches */
    function flush(final) {
      var cur = A.cur;
      if (cur && cur.sh === shares[cur.p]) {
        var st = cur.st, shape = st.tool === 'arrow' || st.tool === 'box', n = st.pts.length / 2;
        var from = shape ? 0 : Math.max(0, cur.sent - 1);  // resend the last point so the chunk joins smoothly
        if ((shape ? cur.sent === 0 : n > cur.sent) || final) {
          for (var o = from; o < n || o === from; o += MAX_CHUNK) {
            var end = Math.min(n, o + MAX_CHUNK);
            broadcast(msg('s', cur.sh, { id: st.id, tool: st.tool, c: st.c, o: o, pts: st.pts.slice(o * 2, end * 2).map(r4), done: final && end >= n ? 1 : undefined }));
            if (end >= n) break;
          }
          cur.sent = n;
        }
      }
      if (A.laser) {
        var sh = shares[A.laser.p];
        if (A.laser.pts.length && sh) broadcast(msg('laser', sh, { c: myColor(), pts: A.laser.pts.splice(0, MAX_CHUNK * 2).map(r4) }));
        if (!A.laser.pts.length) A.laser = null;
      }
      if (!A.cur && !A.laser && A.flushT) { clearInterval(A.flushT); A.flushT = null; }
    }

    // ------------------------------------------------------------ actions
    function undo() {
      var sh = shares[A.pid]; if (!sh) return;
      for (var i = A.mine.length - 1; i >= 0; i--) {
        var k = A.mine[i]; if (k.p !== A.pid) continue;
        A.mine.splice(i, 1);
        var key = S.me + ':' + k.id;
        if (!sh.strokes.has(key)) continue;
        removeStroke(sh, key); broadcast(msg('undo', sh, { id: k.id })); dirty(A.pid); return;
      }
    }
    function clearMine() {
      var sh = shares[A.pid]; if (!sh) return;
      Array.from(sh.strokes.keys()).forEach(function (k) { if (sh.strokes.get(k).a === S.me) removeStroke(sh, k); });
      A.mine = A.mine.filter(function (k) { return k.p !== A.pid; });
      broadcast(msg('clear', sh, {})); dirty(A.pid);
    }
    function clearAll() {
      var sh = shares[S.me]; if (!sh) return;
      sh.strokes.clear(); sh.pts = 0; A.mine = A.mine.filter(function (k) { return k.p !== S.me; });
      broadcast(msg('clear', sh, { all: 1 })); dirty(S.me);
      api.toast('Cleared all annotations');
    }
    function setAllow(v) {
      var sh = shares[S.me]; if (!sh) return;
      sh.allow = !!v; broadcast(msg('share', sh, { allow: sh.allow })); renderBars();
      api.toast(sh.allow ? 'Others can annotate your screen' : 'Only you can annotate your screen');
    }
    function snapshot() {
      var v = tiles[A.pid] || tiles[Object.keys(tiles)[0]]; if (!v) return;
      var vid = v.video, vw = vid.videoWidth, vh = vid.videoHeight;
      if (!vw || !vh) { api.toast('The shared screen isn\'t ready yet.'); return; }
      var cv = document.createElement('canvas'); cv.width = vw; cv.height = vh;
      var ctx = cv.getContext('2d');
      try { ctx.drawImage(vid, 0, 0, vw, vh); } catch (e) {}
      var g = { x: 0, y: 0, w: vw, h: vh }, sh = shares[v.p];
      if (sh) sh.strokes.forEach(function (st) { drawStroke(ctx, st, g); });
      cv.toBlob(function (b) {
        if (!b) { api.toast('Could not save the snapshot.'); return; }
        var a = document.createElement('a'), u = URL.createObjectURL(b);
        a.href = u; a.download = 'smartmeet-annotation-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
        api.toast('Snapshot saved');
      }, 'image/png');
    }
    function setTool(t) { if (A.tool === 'laser' && t !== 'laser') { var v = tiles[A.pid]; if (v) laserOff(v); } A.tool = t; renderBars(); }
    function canAnnotate(p) { var sh = shares[p]; return !!sh && (p === S.me || sh.allow); }
    function setOn(on, p) {
      if (on) {
        if (p == null || !canAnnotate(p)) return;
        A.on = true; A.pid = p;
        if (p === S.me && !api.previewShown()) api.showPreview();
      } else {
        if (A.cur) finishStroke();
        var v = tiles[A.pid]; if (v && A.tool === 'laser') laserOff(v);
        A.on = false;
      }
      renderBars();
      Object.keys(tiles).forEach(function (k) { var t = tiles[k]; t.canvas.classList.toggle('active', A.on && A.pid === t.p); });
    }

    // ------------------------------------------------------------ toolbar
    function btn(cls, label, iconName, text) {
      var b = document.createElement('button'); b.type = 'button'; b.className = cls;
      b.setAttribute('aria-label', label); b.title = label;
      b.innerHTML = svg(iconName) + (text ? '<span>' + text + '</span>' : '');
      return b;
    }
    function sep() { var s = document.createElement('span'); s.className = 'ann-sep'; s.setAttribute('aria-hidden', 'true'); return s; }
    function buildBar(v) {
      var bar = document.createElement('div'); bar.className = 'ann-bar';
      bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Annotation');
      var grip = btn('ann-btn ann-grip', 'Move toolbar (drag or arrow keys; double-click to reset)', 'grip');
      grip.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        e.preventDefault(); grip.setPointerCapture(e.pointerId); bar.classList.add('dragging');
        var r = bar.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
        function mv(ev) { placeBar(v, ev.clientX - dx, ev.clientY - dy); }
        function up() { bar.classList.remove('dragging'); grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); }
        grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
      });
      grip.addEventListener('dblclick', function () { v.pos = null; fitBar(v); });
      grip.addEventListener('keydown', function (e) {
        var d = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key]; if (!d) return;
        e.preventDefault(); var r = bar.getBoundingClientRect(); placeBar(v, r.left + d[0], r.top + d[1]);
      });
      bar.appendChild(grip);
      var tog = btn('ann-toggle', 'Annotate', 'pen', 'Annotate');
      tog.addEventListener('click', function () {
        if (tog.getAttribute('aria-disabled') === 'true') { api.toast(api.nameOf(v.p) + ' has turned off annotation for others'); return; }
        setOn(!(A.on && A.pid === v.p), v.p);
        if (A.on) { var f = bar.querySelector('.ann-tool[aria-pressed="true"]'); if (f) f.focus(); }
      });
      bar.appendChild(tog);
      var tools = document.createElement('div'); tools.className = 'ann-tools'; tools.hidden = true;
      ['pen', 'highlighter', 'arrow', 'box', 'laser'].forEach(function (t) {
        var key = { pen: 'P', highlighter: 'H', arrow: 'A', box: 'B', laser: 'L' }[t];
        var b = btn('ann-btn ann-tool', LABEL[t] + ' (' + key + ')', t);
        b.dataset.tool = t; b.setAttribute('aria-keyshortcuts', key);
        b.addEventListener('click', function () { setTool(t); });
        tools.appendChild(b);
      });
      tools.appendChild(sep());
      var sw = document.createElement('div'); sw.className = 'ann-swatches'; sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Colour');
      tools.appendChild(sw);
      tools.appendChild(sep());
      var u = btn('ann-btn ann-undo', 'Undo (' + (/Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl') + '+Z)', 'undo');
      u.addEventListener('click', undo); tools.appendChild(u);
      var cm = btn('ann-btn ann-clear', 'Clear my drawings', 'eraser'); cm.addEventListener('click', clearMine); tools.appendChild(cm);
      var pres = document.createElement('div'); pres.className = 'ann-pres';
      pres.appendChild(sep());
      var ca = btn('ann-btn ann-clear-all', 'Clear all annotations', 'clearAll'); ca.addEventListener('click', clearAll); pres.appendChild(ca);
      var lab = document.createElement('label'); lab.className = 'ann-allow';
      var sid = 'ann-allow-' + v.p;
      var txt = document.createElement('span'); txt.id = sid + '-l'; txt.textContent = 'Others can draw';
      var s = document.createElement('button'); s.type = 'button'; s.className = 'switch ann-allow-sw'; s.setAttribute('role', 'switch');
      s.setAttribute('aria-labelledby', sid + '-l'); s.title = 'Allow others to annotate';
      s.addEventListener('click', function () { var sh = shares[S.me]; setAllow(!(sh && sh.allow)); });
      lab.appendChild(txt); lab.appendChild(s); pres.appendChild(lab);
      tools.appendChild(pres);
      tools.appendChild(sep());
      var sn = btn('ann-btn ann-snap', 'Save snapshot (PNG)', 'snap'); sn.addEventListener('click', snapshot); tools.appendChild(sn);
      var done = btn('ann-btn ann-done', 'Stop annotating (Esc)', 'close'); done.addEventListener('click', function () { setOn(false); tog.focus(); }); tools.appendChild(done);
      bar.appendChild(tools);
      v.tile.appendChild(bar);
      v.bar = bar;
    }
    function placeBar(v, x, y) {
      var t = v.tile.getBoundingClientRect();
      v.pos = { x: (x - t.left) / Math.max(1, t.width), y: (y - t.top) / Math.max(1, t.height) };
      fitBar(v);
    }
    function fitBar(v) {
      var bar = v.bar; if (!bar) return;
      bar.classList.toggle('moved', !!v.pos);
      if (!v.pos) { bar.style.left = bar.style.top = ''; return; }
      var tw = v.tile.clientWidth, th = v.tile.clientHeight, bw = bar.offsetWidth, bh = bar.offsetHeight;
      bar.style.left = Math.min(Math.max(6, v.pos.x * tw), Math.max(6, tw - bw - 6)) + 'px';
      bar.style.top = Math.min(Math.max(6, v.pos.y * th), Math.max(6, th - bh - 6)) + 'px';
    }
    function renderBars() {
      Object.keys(tiles).forEach(function (k) {
        var v = tiles[k], bar = v.bar; if (!bar) return;
        var sh = shares[v.p], mine = v.p === S.me, on = A.on && A.pid === v.p;
        var blocked = !!sh && !mine && !sh.allow;
        bar.classList.toggle('on', on);
        bar.classList.toggle('pending', !sh);
        var tog = bar.querySelector('.ann-toggle');
        tog.setAttribute('aria-pressed', String(on));
        tog.setAttribute('aria-disabled', String(!sh || blocked));
        var tl = !sh ? 'Annotation is starting…' : blocked ? api.nameOf(v.p) + ' has turned off annotation for others' : on ? 'Stop annotating (Esc)' : 'Annotate the shared screen';
        tog.setAttribute('aria-label', tl); tog.title = tl;
        tog.lastChild.textContent = on ? 'Annotating' : 'Annotate';
        bar.querySelector('.ann-tools').hidden = !on;
        bar.querySelectorAll('.ann-tool').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tool === A.tool)); });
        var sw = bar.querySelector('.ann-swatches'), list = swatches();
        if (sw._k !== list.join()) {
          sw._k = list.join(); sw.innerHTML = '';
          list.forEach(function (c, i) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'ann-sw'; b.dataset.c = c;
            b.style.setProperty('--sw', c);
            var nm = i === 0 ? 'Your colour' : ({ '#ff5252': 'Red', '#ffd43b': 'Yellow', '#40c057': 'Green', '#4dabf7': 'Blue', '#ffffff': 'White' }[c] || c);
            b.setAttribute('aria-label', 'Colour: ' + nm); b.title = nm;
            b.addEventListener('click', function () { A.color = c; renderBars(); });
            sw.appendChild(b);
          });
        }
        sw.querySelectorAll('.ann-sw').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.c.toLowerCase() === myColor().toLowerCase())); });
        fitBar(v);
        bar.querySelector('.ann-pres').hidden = !mine;
        var asw = bar.querySelector('.ann-allow-sw'); asw.setAttribute('aria-checked', String(!!(sh && sh.allow)));
      });
    }

    // ------------------------------------------------------------ attach to screen tiles (called after every renderCall)
    function sync() {
      // presenter side: my own share follows S.screenTrack
      var mineSh = shares[S.me];
      if (S.screenTrack && (!mineSh || mineSh.track !== S.screenTrack)) {
        mineSh = newShare(S.me, newId(), true); mineSh.track = S.screenTrack;
        broadcast(msg('share', mineSh, { allow: true }));
      } else if (!S.screenTrack && mineSh) {
        broadcast(msg('end', mineSh, {})); wipe(S.me);
      }
      // viewers: wipe a share once its presenter left or stopped presenting
      Object.keys(shares).forEach(function (k) {
        var p = +k; if (p === S.me) return;
        var part = S.participants[p], sh = shares[k];
        if (!part || part.status !== 'joined') { wipe(p); return; }
        if (part.state && part.state.screen) sh.seenOn = true;
        else if (sh.seenOn) wipe(p);
      });
      var seen = {};
      document.querySelectorAll('#stage-wrap .tile.screen').forEach(function (tile) {
        var p = +tile.dataset.pid; seen[p] = true;
        var v = tiles[p];
        if (!v || v.tile !== tile) { if (v) detach(v); v = attach(tile, p); }
        var onStage = !!tile.closest('#stage');
        if (v.onStage !== onStage) { v.onStage = onStage; v.dirty = true; }
        if (!onStage && A.on && A.pid === p) setOn(false);
      });
      Object.keys(tiles).forEach(function (k) { if (!seen[k]) detach(tiles[k]); });
      renderBars();
      kick();
    }
    function attach(tile, p) {
      var c = document.createElement('canvas'); c.className = 'ann-canvas'; c.setAttribute('aria-hidden', 'true');
      var video = tile.querySelector('video');
      video.after(c);
      var v = tiles[p] = { p: p, tile: tile, video: video, canvas: c, ctx: c.getContext('2d'), tags: {}, lasers: {}, dirty: true, onStage: null };
      bindCanvas(v);
      buildBar(v);
      if (window.ResizeObserver) { v.ro = new ResizeObserver(function () { v.dirty = true; fitBar(v); kick(); }); v.ro.observe(tile); v.ro.observe(video); }
      v.onVid = function () { v.dirty = true; kick(); };
      video.addEventListener('resize', v.onVid); video.addEventListener('loadedmetadata', v.onVid);
      c.classList.toggle('active', A.on && A.pid === p);
      return v;
    }
    function detach(v) {
      if (v.ro) v.ro.disconnect();
      v.video.removeEventListener('resize', v.onVid); v.video.removeEventListener('loadedmetadata', v.onVid);
      v.canvas.remove(); if (v.bar) v.bar.remove();
      Object.keys(v.tags).forEach(function (a) { v.tags[a].el.remove(); });
      if (tiles[v.p] === v) delete tiles[v.p];
      if (A.on && A.pid === v.p) { A.on = false; A.cur = null; }
    }
    window.addEventListener('resize', function () { Object.keys(tiles).forEach(function (k) { tiles[k].dirty = true; }); kick(); });

    // ------------------------------------------------------------ keyboard
    function typing(t) {
      if (!t || !t.closest) return false;
      return !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], dialog[open]');
    }
    window.addEventListener('keydown', function (e) {
      if (!A.on || S.view !== 'call' || typing(e.target) || (e.target.closest && e.target.closest('.popover'))) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); var v = tiles[A.pid]; setOn(false); if (v && v.bar) v.bar.querySelector('.ann-toggle').focus(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var t = KEYS[e.key.toLowerCase()];
      if (t) { e.preventDefault(); setTool(t); }
    }, true);

    return {
      sync: sync, onMessage: onMessage, onChannelOpen: onChannelOpen, onPeerGone: onPeerGone,
      _debug: { shares: shares, tiles: tiles, A: A }
    };
  }

  window.SmartMeetAnnotate = { init: init };
})();
