/* SmartMeet /notes/{code}: Copy button + local time display. Note text is read from a JSON block, never from HTML. */
(function () {
  'use strict';
  var btn = document.getElementById('np-copy'), src = document.getElementById('np-text');
  var text = ''; try { text = JSON.parse(src ? src.textContent : '""') || ''; } catch (e) {}
  function fallback(t) {
    var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove(); return ok;
  }
  if (btn) btn.addEventListener('click', function () {
    var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy notes'; }, 1600); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, function () { if (fallback(text)) done(); });
    else if (fallback(text)) done();
  });
  document.querySelectorAll('.notes-page time[datetime]').forEach(function (t) {
    var d = new Date(t.getAttribute('datetime'));
    if (!isNaN(d)) t.textContent = d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  });
})();

/* SmartMeet /notes/{code}: AI summary, full transcript (search), talk-time share, Download .md / Copy.
   Reads GET /api/meetings/{code}/ai-notes and /transcript with the session cookie. When the summary is missing or
   stale it asks once for a fresh one (POST {final:true}). Meeting text only ever goes through textContent / value. */
(function () {
  'use strict';
  var cfgEl = document.getElementById('np-ai-cfg'), CFG = {};
  try { CFG = JSON.parse(cfgEl ? cfgEl.textContent : '{}') || {}; } catch (e) {}
  var code = String(CFG.code || '');
  if (!/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(code)) return;
  var baseMeta = document.querySelector('meta[name="base-url"]');
  var BASE = baseMeta ? String(baseMeta.content || '').replace(/\/+$/, '') : '';
  var CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || '';
  var API = BASE + '/api/meetings/' + code;
  var title = String(CFG.title || 'Meeting ' + code);
  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  var STATE = { notes: null, genAt: 0, basic: false, lines: [], q: '', unavailable: false };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function mmss(sec) { sec = Math.max(0, Math.floor(sec)); return pad(Math.floor(sec / 60)) + ':' + pad(sec % 60); }
  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  /** Epoch ms from a number (ms, or seconds when small) or an ISO / "YYYY-MM-DD HH:MM:SS" (UTC) string; 0 when unknown. */
  function timeOf(v) {
    if (typeof v === 'number') return isFinite(v) ? (v > 1e11 ? v : v * 1000) : 0;
    if (typeof v !== 'string' || !v) return 0;
    var t = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v.replace(' ', 'T') + 'Z' : v);
    return isNaN(t) ? 0 : t;
  }
  function fmtDate(ms) { var d = new Date(ms); return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }
  function base() { return STATE.lines.length ? STATE.lines[0].ts : 0; }
  function clock(ts) { return ts && base() ? mmss((ts - base()) / 1000) : '--:--'; }
  function strings(a) { return (Array.isArray(a) ? a : []).map(function (x) { return norm(typeof x === 'string' ? x : (x && (x.text || x.title)) || ''); }).filter(Boolean); }
  function actions(n) {
    return (n && Array.isArray(n.action_items) ? n.action_items : []).map(function (a) {
      return { task: norm(a && a.task), owner: norm(a && a.owner), due: norm(a && a.due) };
    }).filter(function (a) { return a.task; });
  }
  function topics(n) {
    return (n && Array.isArray(n.topics) ? n.topics : []).map(function (t) {
      var st = Number(t && t.start_ts) || 0;
      return { title: norm(t && t.title), when: st > 1e11 ? clock(st) : st > 0 ? mmss(st) : '' };
    }).filter(function (t) { return t.title; });
  }

  async function req(path, body) {
    var headers = { 'Accept': 'application/json' };
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['X-CSRF-Token'] = CSRF; }
    try {
      var r = await fetch(API + path, { method: body !== undefined ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      var j = null; try { j = await r.json(); } catch (e) {}
      return { ok: r.ok, status: r.status, json: j || {} };
    } catch (e) { return { ok: false, status: 0, json: {} }; }
  }
  /** Every server line, paged by `more` (bounded). */
  async function loadLines() {
    var after = 0, seen = {}, out = [];
    for (var page = 0; page < 50; page++) {
      var r = await req('/transcript?after=' + after);
      if (!r.ok) return false;
      var lines = Array.isArray(r.json.lines) ? r.json.lines : [], next = Math.max(after, Number(r.json.last_id) || 0);
      lines.forEach(function (L) {
        var id = Number(L && L.id), text = norm(L && L.text);
        if (id > next) next = id;
        if (!(id > 0) || seen[id] || !text) return;
        seen[id] = 1;
        out.push({ name: norm(L.name) || 'Someone', text: text, ts: Number(L.ts) || 0, dur: Number(L.dur) || 0 });
      });
      if (!r.json.more || !lines.length || next === after) break;
      after = next;
    }
    out.sort(function (a, b) { return a.ts - b.ts; });
    STATE.lines = out;
    return true;
  }

  function sec(parent, title, fill) { var s = el('div', 'np-sub'); s.appendChild(el('h3', null, title)); fill(s); parent.appendChild(s); }
  function ul(items) { var u = el('ul', 'np-ul'); items.forEach(function (t) { u.appendChild(el('li', null, t)); }); return u; }
  function renderSummary() {
    var body = $('np-ai-body'), n = STATE.notes, frag = document.createDocumentFragment();
    body.replaceChildren();
    if (!n) { body.appendChild(el('p', 'np-muted', 'No summary yet. It is written from the call transcript.')); return; }
    var ov = norm(n.overview);
    if (ov) sec(frag, 'Overview', function (b) { b.classList.add('wide'); b.appendChild(el('p', 'np-ov', ov)); });
    var kp = strings(n.key_points);
    if (kp.length) sec(frag, 'Key points', function (b) { b.appendChild(ul(kp)); });
    var acts = actions(n);
    if (acts.length) sec(frag, 'Action items', function (b) {
      var list = el('ul', 'np-acts');
      acts.forEach(function (a) {
        var li = el('li', 'np-act'), cb = el('input');
        cb.type = 'checkbox';
        cb.addEventListener('change', function () { li.classList.toggle('done', cb.checked); });
        li.appendChild(cb); li.appendChild(el('span', 'np-task', a.task));
        if (a.owner) li.appendChild(el('span', 'np-chip', a.owner));
        if (a.due) li.appendChild(el('span', 'np-due', 'Due ' + a.due));
        list.appendChild(li);
      });
      b.appendChild(list);
    });
    var dec = strings(n.decisions);
    if (dec.length) sec(frag, 'Decisions', function (b) { b.appendChild(ul(dec)); });
    var qs = strings(n.questions);
    if (qs.length) sec(frag, 'Open questions', function (b) { b.appendChild(ul(qs)); });
    var tp = topics(n);
    if (tp.length) sec(frag, 'Topics', function (b) {
      var u = el('ul', 'np-ul np-topics');
      tp.forEach(function (t) { var li = el('li'); if (t.when) li.appendChild(el('span', 'np-when', t.when)); li.appendChild(document.createTextNode(t.title)); u.appendChild(li); });
      b.appendChild(u);
    });
    if (!ov && !kp.length && !acts.length && !dec.length && !qs.length && !tp.length) body.appendChild(el('p', 'np-muted', 'Nothing noteworthy was recorded.'));
    body.appendChild(frag);
  }
  function renderStatus() {
    var s = $('np-ai-status');
    s.textContent = STATE.notes && STATE.genAt ? 'Updated ' + fmtDate(STATE.genAt) : STATE.notes ? '' : STATE.lines.length ? 'No summary yet' : 'Not recorded';
    $('np-ai-basic').classList.toggle('hidden', !STATE.basic);
    var has = !!STATE.notes || STATE.lines.length > 0;
    $('np-ai-copy').disabled = !has; $('np-ai-download').disabled = !has;
  }
  function renderTranscript() {
    var list = $('np-tx'), q = STATE.q, frag = document.createDocumentFragment(), g = null, last = null, shown = 0;
    STATE.lines.forEach(function (x) {
      if (q && (x.name + ' ' + x.text).toLowerCase().indexOf(q) < 0) return;
      shown++;
      if (!g || x.name !== last.name || x.ts - last.ts > 90000) {
        g = el('div', 'np-grp'); var h = el('div', 'np-who');
        h.appendChild(el('b', 'np-name', x.name)); h.appendChild(el('span', 'np-time', clock(x.ts)));
        g.appendChild(h); frag.appendChild(g);
      }
      last = x; g.appendChild(el('p', 'np-line', x.text));
    });
    list.replaceChildren(frag);
    var empty = $('np-tx-empty');
    empty.hidden = shown > 0;
    empty.textContent = !STATE.lines.length ? (STATE.unavailable ? 'The transcript is unavailable right now.' : NOT_ON) : 'No lines match “' + STATE.q + '”.';
  }
  function renderTalk() {
    var box = $('np-talk'), by = {}, total = 0;
    STATE.lines.forEach(function (x) { var d = x.dur > 0 ? x.dur : 0; by[x.name] = (by[x.name] || 0) + d; total += d; });
    box.replaceChildren();
    if (!total) { box.appendChild(el('p', 'np-muted', 'Talk time appears once the transcript has timings.')); return; }
    Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).forEach(function (name) {
      var pct = Math.round(by[name] / total * 100), row = el('div', 'np-talk-row'), top = el('div', 'np-talk-top');
      top.appendChild(el('span', null, name)); top.appendChild(el('span', null, pct + '% · ' + mmss(by[name] / 1000)));
      var bar = el('div', 'np-bar'), fill = el('span');
      fill.style.width = Math.max(1, pct) + '%';
      bar.appendChild(fill); row.appendChild(top); row.appendChild(bar); box.appendChild(row);
    });
  }
  function markdown(withTranscript) {
    var out = ['# ' + title, '', '_Meeting ' + code + (STATE.genAt ? ' · summary ' + new Date(STATE.genAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '') + '_', ''];
    var n = STATE.notes;
    var sect = function (h, items) { if (!items.length) return; out.push('## ' + h, ''); items.forEach(function (x) { out.push(x); }); out.push(''); };
    if (n) {
      var ov = norm(n.overview); if (ov) out.push('## Overview', '', ov, '');
      sect('Key points', strings(n.key_points).map(function (x) { return '- ' + x; }));
      sect('Action items', actions(n).map(function (a) { return '- [ ] ' + a.task + (a.owner || a.due ? ' (' + [a.owner, a.due && 'due ' + a.due].filter(Boolean).join(', ') + ')' : ''); }));
      sect('Decisions', strings(n.decisions).map(function (x) { return '- ' + x; }));
      sect('Open questions', strings(n.questions).map(function (x) { return '- ' + x; }));
      sect('Topics', topics(n).map(function (t) { return '- ' + (t.when ? t.when + ' ' : '') + t.title; }));
    }
    if (withTranscript && STATE.lines.length) {
      out.push('## Transcript', '');
      STATE.lines.forEach(function (x) { out.push('[' + clock(x.ts) + '] ' + x.name + ': ' + x.text); });
      out.push('');
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  function copyText(text, btn) {
    var done = function () { var t = btn.textContent; btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = t; }, 1600); };
    var fb = function () {
      var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove(); if (ok) done();
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fb); else fb();
  }
  function download() {
    var blob = new Blob([markdown(true)], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob), a = el('a');
    a.href = url; a.download = 'smartmeet-' + code + '-summary.md';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function applyNotes(j) {
    STATE.notes = j && j.notes && typeof j.notes === 'object' ? j.notes : null;
    STATE.genAt = timeOf(j && j.generated_at) || STATE.genAt;
    STATE.basic = !!j && j.engine === 'basic';
    renderSummary(); renderStatus();
  }

  var NOT_ON = "Notetaker wasn't turned on for this meeting";
  async function start() {
    $('np-ai').setAttribute('aria-busy', 'true');
    var linesP = loadLines();   // in parallel with the summary request
    var r = await req('/ai-notes');
    var linesOk = await linesP, hasLines = STATE.lines.length > 0;
    STATE.unavailable = !linesOk;
    if (linesOk && !hasLines && (!r.ok || !r.json.notes)) {
      // The notetaker stored no lines: there is nothing to summarise, so no auto-POST.
      $('np-ai-body').replaceChildren(el('p', 'np-muted', NOT_ON));
    } else if (!r.ok) {
      $('np-ai-body').replaceChildren(el('p', 'np-muted', 'The AI summary is unavailable right now.'));
    } else {
      if (hasLines && (!r.json.notes || r.json.stale === true)) {
        var spin = el('div', 'np-spin-row');
        spin.appendChild(el('span', 'np-spin')); spin.firstChild.setAttribute('aria-hidden', 'true');
        spin.appendChild(el('span', null, 'Generating the summary…'));
        $('np-ai-body').replaceChildren(spin);
        $('np-ai-status').textContent = 'Generating…';
        var p = await req('/ai-notes', { final: true });   // once per page load
        if (p.ok) r = p;
      }
      applyNotes(r.json);
    }
    renderTranscript(); renderTalk(); renderStatus();
    $('np-ai').setAttribute('aria-busy', 'false');
  }

  var search = $('np-tx-search');
  if (search) search.addEventListener('input', function () { STATE.q = norm(search.value).toLowerCase(); renderTranscript(); });
  var copyBtn = $('np-ai-copy'), dlBtn = $('np-ai-download');
  if (copyBtn) copyBtn.addEventListener('click', function () { copyText(markdown(false), copyBtn); });
  if (dlBtn) dlBtn.addEventListener('click', download);
  start();
})();
