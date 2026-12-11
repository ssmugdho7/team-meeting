// SmartMeet analytics: local times, sortable tables and inline-SVG charts (no dependencies).
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var dataEl = document.getElementById('an-data');
  var DATA = dataEl ? JSON.parse(dataEl.textContent || '{}') : {};

  // ---------- helpers ----------
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function text(parent, x, y, s, cls, anchor) {
    var t = el('text', { x: x, y: y, 'class': cls || 'an-label', 'text-anchor': anchor || 'start' }, parent);
    t.textContent = s;
    return t;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var fmtDT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  var fmtT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  var fmtHM = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  var fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  var fmtDayShort = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  function dur(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) return sec + ' s';
    var m = Math.round(sec / 60);
    return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : m + ' min';
  }
  function roundTop(x, y, w, h, r) { // bar with rounded data-end, square at the baseline
    r = Math.min(r, w / 2, h);
    return 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y + 'H' + (x + w - r)
      + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z';
  }
  function niceMax(v) { if (v <= 4) return Math.max(1, v); var s = Math.pow(10, Math.floor(Math.log10(v))); var m = Math.ceil(v / s); return (m <= 2 ? 2 : m <= 5 ? 5 : 10) * s; }
  function intTicks(max) { var step = max <= 5 ? 1 : max <= 10 ? 2 : Math.ceil(max / 5); var out = []; for (var v = 0; v <= max; v += step) out.push(v); return out; }

  // One tooltip per chart container.
  function tip(box) {
    var t = document.createElement('div');
    t.className = 'an-tip'; t.hidden = true; t.setAttribute('role', 'status');
    box.appendChild(t);
    return {
      show: function (html, x, y) {
        t.innerHTML = html; t.hidden = false;
        var w = t.offsetWidth, bw = box.clientWidth;
        t.style.left = Math.min(Math.max(x, w / 2 + 2), bw - w / 2 - 2) + 'px';
        t.style.top = Math.max(y, t.offsetHeight + 12) + 'px';
      },
      hide: function () { t.hidden = true; }
    };
  }
  function render(box, draw) {
    if (!box) return;
    var last = 0;
    var go = function () { var w = box.clientWidth; if (!w || w === last) return; last = w; box.innerHTML = ''; draw(box, w, box.clientHeight); };
    go();
    if (window.ResizeObserver) new ResizeObserver(go).observe(box); else window.addEventListener('resize', go);
  }

  // ---------- local times ----------
  document.querySelectorAll('time[data-ts]').forEach(function (t) {
    var d = new Date(+t.getAttribute('data-ts') * 1000);
    t.setAttribute('datetime', d.toISOString());
    t.textContent = t.getAttribute('data-fmt') === 'time' ? fmtT.format(d) : fmtDT.format(d);
    t.title = d.toUTCString();
  });

  // ---------- sortable tables ----------
  document.querySelectorAll('table[data-sortable]').forEach(function (table) {
    var ths = table.tHead.rows[0].cells;
    Array.prototype.forEach.call(ths, function (th, i) {
      th.tabIndex = 0;
      var sort = function () {
        var asc = th.getAttribute('aria-sort') !== 'ascending';
        Array.prototype.forEach.call(ths, function (h) { h.removeAttribute('aria-sort'); });
        th.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
        var num = th.getAttribute('data-type') === 'num';
        var body = table.tBodies[0];
        var rows = Array.prototype.slice.call(body.rows);
        rows.sort(function (a, b) {
          var x = a.cells[i].getAttribute('data-v') || '', y = b.cells[i].getAttribute('data-v') || '';
          var c = num ? (parseFloat(x) || 0) - (parseFloat(y) || 0) : x.localeCompare(y);
          return asc ? c : -c;
        });
        rows.forEach(function (r) { body.appendChild(r); });
      };
      th.addEventListener('click', sort);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sort(); } });
    });
  });

  // ---------- overview: meetings per day (last 30 local days) ----------
  render(document.getElementById('an-days'), function (box, W, H) {
    var days = [], idx = {}, today = new Date(); today.setHours(0, 0, 0, 0);
    for (var i = 29; i >= 0; i--) {
      var d = new Date(today); d.setDate(d.getDate() - i);
      var key = d.toDateString(); idx[key] = days.length;
      days.push({ date: d, n: 0, sec: 0, people: 0 });
    }
    (DATA.meetings || []).forEach(function (m) {
      var k = new Date(m.t * 1000).toDateString();
      if (idx[k] !== undefined) { var b = days[idx[k]]; b.n++; b.sec += m.d; b.people += m.n; }
    });
    var max = niceMax(Math.max.apply(null, days.map(function (d) { return d.n; })) || 1);
    var L = 28, R = 8, T = 10, B = 24, pw = W - L - R, ph = Math.max(40, H - T - B);
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H }, box);
    var g = el('g', { 'class': 'an-grid' }, svg), ax = el('g', { 'class': 'an-axis' }, svg);
    intTicks(max).forEach(function (v) {
      var y = T + ph - v / max * ph;
      el('line', { x1: L, x2: W - R, y1: Math.round(y) + .5, y2: Math.round(y) + .5 }, g);
      text(ax, L - 6, y + 4, String(v), 'an-label', 'end');
    });
    var slot = pw / days.length, bw = Math.min(24, Math.max(3, slot - 2));
    var labelEvery = [1, 2, 3, 5, 7, 10, 15].find(function (n) { return n * slot >= 50; }) || 15;
    var bars = el('g', {}, svg), t = tip(box);
    days.forEach(function (d, i) {
      var x = L + i * slot + (slot - bw) / 2, h = d.n / max * ph;
      var bar = h > 0 ? el('path', { d: roundTop(x, T + ph - h, bw, h, 4), 'class': 'an-bar' }, bars)
        : el('rect', { x: x, y: T + ph - 2, width: bw, height: 2, 'class': 'an-bar-zero' }, bars);
      if ((days.length - 1 - i) % labelEvery === 0) text(ax, x + bw / 2, H - 6, fmtDayShort.format(d.date), 'an-label', 'middle');
      var hit = el('rect', { x: L + i * slot, y: T, width: slot, height: ph, 'class': 'an-hit' }, svg);
      var html = '<b>' + esc(fmtDay.format(d.date)) + '</b><br>' + d.n + (d.n === 1 ? ' meeting' : ' meetings')
        + (d.n ? ' · ' + dur(d.sec) + ' · ' + d.people + ' attendees' : '');
      var on = function () { svg.classList.add('an-hover'); bar.classList.add('is-hot'); t.show(html, x + bw / 2, T + ph - h); };
      var off = function () { svg.classList.remove('an-hover'); bar.classList.remove('is-hot'); t.hide(); };
      hit.addEventListener('mouseenter', on); hit.addEventListener('mouseleave', off);
      hit.addEventListener('touchstart', on, { passive: true });
    });
  });

  // ---------- meeting: shared time axis ----------
  var STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800];
  function timeTicks(a, b, px) {
    var span = Math.max(1, b - a), want = Math.max(2, Math.floor(px / 80)), step = STEPS[STEPS.length - 1];
    for (var i = 0; i < STEPS.length; i++) if (span / STEPS[i] <= want) { step = STEPS[i]; break; }
    var off = new Date(a * 1000).getTimezoneOffset() * 60; // align ticks to local clock
    var out = [];
    for (var t = Math.ceil((a - off) / step) * step + off; t <= b; t += step) out.push(t);
    return { ticks: out, fmt: step < 60 ? fmtT : fmtHM };
  }
  var START = DATA.start, END = DATA.end;
  if (START != null && END <= START) END = START + 60;

  render(document.getElementById('an-timeline'), function (box, W) {
    var people = DATA.people || [];
    var ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '12px ' + getComputedStyle(box).fontFamily;
    var longest = people.reduce(function (m, p) { return Math.max(m, ctx.measureText((p.name.length > 18 ? p.name.slice(0, 17) + '…' : p.name) + ' ★').width); }, 40);
    var labW = Math.min(W * 0.42, Math.ceil(longest) + 16), R = 12, T = 6, rowH = 28, axisH = 22;
    var H = T + people.length * rowH + axisH, pw = W - labW - R;
    var X = function (t) { return labW + (t - START) / (END - START) * pw; };
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H }, box);
    var g = el('g', { 'class': 'an-grid' }, svg), ax = el('g', { 'class': 'an-axis' }, svg);
    var tk = timeTicks(START, END, pw);
    tk.ticks.forEach(function (t) {
      var x = Math.round(X(t)) + .5;
      el('line', { x1: x, x2: x, y1: T, y2: H - axisH }, g);
      text(ax, x, H - 6, tk.fmt.format(new Date(t * 1000)), 'an-label', 'middle');
    });
    el('line', { x1: labW, x2: W - R, y1: H - axisH + .5, y2: H - axisH + .5 }, g);
    var t = tip(box);
    people.forEach(function (p, i) {
      var y = T + i * rowH;
      var name = p.name.length > 18 ? p.name.slice(0, 17) + '…' : p.name;
      var lab = text(svg, labW - 10, y + rowH / 2 + 4, name + (p.host ? ' ★' : ''), 'an-label-strong', 'end');
      lab.appendChild(el('title', {})).textContent = p.name + (p.host ? ' (host)' : '');
      p.segs.forEach(function (s, j) {
        var x1 = X(s[0]), x2 = Math.max(X(s[1]), x1 + 3);
        var live = p.live && j === p.segs.length - 1 && DATA.live;
        var r = el('rect', { x: x1, y: y + 7, width: x2 - x1, height: rowH - 14, rx: 4, 'class': p.host ? 'an-seg an-seg-host' : 'an-seg' }, svg);
        var html = '<b>' + esc(p.name) + '</b>' + (p.host ? ' · host' : '') + '<br>' + fmtT.format(new Date(s[0] * 1000)) + ' → '
          + (live ? 'now' : fmtT.format(new Date(s[1] * 1000))) + ' · ' + dur(s[1] - s[0])
          + (p.segs.length > 1 ? '<br>session ' + (j + 1) + ' of ' + p.segs.length + ' · total ' + dur(p.attended) : '');
        var hit = el('rect', { x: x1 - 2, y: y + 2, width: x2 - x1 + 4, height: rowH - 4, 'class': 'an-hit' }, svg);
        var on = function () { svg.classList.add('an-hover'); r.classList.add('is-hot'); t.show(html, (x1 + x2) / 2, y + 6); };
        var off = function () { svg.classList.remove('an-hover'); r.classList.remove('is-hot'); t.hide(); };
        hit.addEventListener('mouseenter', on); hit.addEventListener('mouseleave', off);
        hit.addEventListener('touchstart', on, { passive: true });
      });
    });
  });

  render(document.getElementById('an-concurrent'), function (box, W, H) {
    var series = DATA.series || [];
    var peak = series.reduce(function (m, p) { return Math.max(m, p[1]); }, 0);
    var max = niceMax(peak + (peak > 4 ? 1 : 0)) || 1;
    var L = 26, R = 12, T = 10, B = 22, pw = W - L - R, ph = Math.max(40, H - T - B);
    var X = function (t) { return L + (t - START) / (END - START) * pw; };
    var Y = function (v) { return T + ph - v / max * ph; };
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H }, box);
    var g = el('g', { 'class': 'an-grid' }, svg), ax = el('g', { 'class': 'an-axis' }, svg);
    intTicks(max).forEach(function (v) {
      var y = Math.round(Y(v)) + .5;
      el('line', { x1: L, x2: W - R, y1: y, y2: y }, g);
      text(ax, L - 6, y + 4, String(v), 'an-label', 'end');
    });
    var tk = timeTicks(START, END, pw);
    tk.ticks.forEach(function (t) { text(ax, X(t), H - 6, tk.fmt.format(new Date(t * 1000)), 'an-label', 'middle'); });
    // Step-after line through the change points.
    var d = 'M' + X(START) + ',' + Y(0), prev = 0;
    series.forEach(function (p) { d += 'H' + X(p[0]) + 'V' + Y(p[1]); prev = p[1]; });
    d += 'H' + X(END);
    el('path', { d: d + 'V' + Y(0) + 'Z', 'class': 'an-area' }, svg);
    el('path', { d: d, 'class': 'an-line' }, svg);
    var cross = el('line', { y1: T, y2: T + ph, 'class': 'an-cross', visibility: 'hidden' }, svg);
    var dot = el('circle', { r: 4.5, 'class': 'an-dot', visibility: 'hidden' }, svg);
    var hit = el('rect', { x: L, y: T, width: pw, height: ph, 'class': 'an-hit' }, svg);
    var tp = tip(box);
    var at = function (t) { var v = 0; for (var i = 0; i < series.length && series[i][0] <= t; i++) v = series[i][1]; return v; };
    var move = function (clientX) {
      var rect = svg.getBoundingClientRect(), x = Math.min(Math.max(clientX - rect.left, L), L + pw);
      var t = START + (x - L) / pw * (END - START), v = at(t);
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', x); dot.setAttribute('cy', Y(v)); dot.setAttribute('visibility', 'visible');
      tp.show('<b>' + v + (v === 1 ? ' person' : ' people') + '</b><br>' + fmtT.format(new Date(t * 1000)), x, Y(v));
    };
    hit.addEventListener('mousemove', function (e) { move(e.clientX); });
    hit.addEventListener('touchmove', function (e) { move(e.touches[0].clientX); }, { passive: true });
    hit.addEventListener('touchstart', function (e) { move(e.touches[0].clientX); }, { passive: true });
    hit.addEventListener('mouseleave', function () { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tp.hide(); });
  });
})();
