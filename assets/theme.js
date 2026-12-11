/* Theme engine: wallpapers, scene palettes and the Appearance drawer.
   Needs the inline boot core (window.SMThemeCore) rendered by app/layout.php in <head>. */
(function () {
  'use strict';
  var Core = window.SMThemeCore;
  if (!Core) return;
  var cfg = Core.cfg || {}, root = document.documentElement, doc = document;
  var prefs = Core.read(), state = Core.state || Core.apply(prefs);
  var SET_NAMES = { mountains: 'Mountains', coast: 'Coast', fields: 'Fields' };
  var SCENE_NAMES = { dawn: 'Dawn', day: 'Day', dusk: 'Dusk', night: 'Night' };
  var ACCENTS = [
    ['wallpaper', 'Wallpaper'], ['classic', 'Classic'], ['blue', 'Blue'], ['green', 'Green'], ['purple', 'Purple'],
    ['pink', 'Pink'], ['orange', 'Orange'], ['teal', 'Teal']
  ];
  var VB = 'viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice"';
  var ICON = {
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.2" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="7.4" r="1.2" fill="currentColor" stroke="none"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10" r="2.3"/></svg>',
    reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/></svg>'
  };

  /* ---------- scene layers (stars, sun/moon, clouds are shared; terrain SVG per set) ---------- */
  var seed = 11;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function starsSvg(n, big) {
    var s = '<svg ' + VB + ' aria-hidden="true">';
    for (var i = 0; i < n; i++) {
      var x = rnd() * 1600, y = rnd() * 560, r = (big ? 1.4 : 0.7) + rnd() * (big ? 1.2 : 0.9);
      s += '<circle class="wp-star" cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="' + r.toFixed(1) + '"' + (rnd() < 0.5 ? ' opacity=".7"' : '') + '/>';
    }
    return s + '</svg>';
  }
  function cloud(x, y, k) {
    var parts = [[0, 0, 62, 22], [-40, 7, 38, 15], [42, 8, 44, 15], [-12, -14, 34, 20], [20, -11, 30, 18]];
    return '<g class="wp-cloud">' + parts.map(function (p) {
      return '<ellipse cx="' + (x + p[0] * k).toFixed(0) + '" cy="' + (y + p[1] * k).toFixed(0) + '" rx="' + (p[2] * k).toFixed(0) + '" ry="' + (p[3] * k).toFixed(0) + '"/>';
    }).join('') + '</g>';
  }
  var LAYERS = (function () {
    var stars = '<div class="sm-wp-layer sm-wp-stars"><div class="sm-wp-layer">' + starsSvg(70, false) + '</div>' +
      '<div class="sm-wp-layer wp-tw-a">' + starsSvg(22, true) + '</div><div class="sm-wp-layer wp-tw-b">' + starsSvg(22, true) + '</div></div>';
    var orb = '<div class="sm-wp-layer"><svg ' + VB + ' aria-hidden="true"><g class="wp-orb">' +
      '<circle class="wp-glow" r="190" fill-opacity=".10"/><circle class="wp-glow" r="110" fill-opacity=".2"/><circle class="wp-glow" r="66" fill-opacity=".3"/>' +
      '<circle class="wp-sun" r="44"/><g class="wp-moon"><circle r="34"/><circle class="wp-crater" cx="-11" cy="-9" r="8"/>' +
      '<circle class="wp-crater" cx="12" cy="8" r="6"/><circle class="wp-crater" cx="4" cy="-17" r="4"/><circle class="wp-crater" cx="-6" cy="16" r="3.5"/></g></g></svg></div>';
    var clouds = '<div class="sm-wp-layer sm-wp-clouds"><div class="sm-wp-layer wp-cl-a"><svg ' + VB + ' aria-hidden="true">' +
      cloud(330, 250, 1.25) + cloud(1180, 300, 1) + cloud(780, 150, 0.8) + '</svg></div>' +
      '<div class="sm-wp-layer wp-cl-b"><svg ' + VB + ' aria-hidden="true">' + cloud(560, 330, 0.65) + cloud(1420, 170, 0.75) + cloud(90, 140, 0.7) + '</svg></div></div>';
    return { stars: stars, orb: orb, clouds: clouds };
  })();
  function sceneHTML(set) {
    return '<div class="sm-wp-in"><div class="sm-wp-layer sm-wp-sky"></div>' + LAYERS.stars + LAYERS.orb + LAYERS.clouds +
      '<div class="sm-wp-layer sm-wp-land" data-set="' + set + '"></div></div>';
  }
  var svgCache = {};
  function loadSvg(set) {
    if (!svgCache[set]) {
      svgCache[set] = fetch((cfg.wp || '/assets/wallpapers/') + set + '.svg' + (cfg.v ? '?v=' + cfg.v : ''), { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.text() : ''; })
        .then(function (t) { var i = t.indexOf('<svg'); return i >= 0 ? t.slice(i) : ''; })
        .catch(function () { delete svgCache[set]; return ''; });
    }
    return svgCache[set];
  }
  function fillLand(scope) {
    var lands = (scope || doc).querySelectorAll('.sm-wp-land');
    Array.prototype.forEach.call(lands, function (el) {
      var set = el.getAttribute('data-set');
      if (el.getAttribute('data-filled') === set) return;
      loadSvg(set).then(function (svg) {
        if (svg && el.getAttribute('data-set') === set) { el.innerHTML = svg; el.setAttribute('data-filled', set); }
      });
    });
  }

  /* ---------- page wallpaper ---------- */
  var wallpaper = null;
  function syncWallpaper() {
    if (cfg.bare) return;
    if (prefs.opacity <= 0 && !wallpaper) return;
    if (!wallpaper) {
      wallpaper = doc.createElement('div');
      wallpaper.id = 'sm-wallpaper';
      wallpaper.setAttribute('aria-hidden', 'true');
      wallpaper.innerHTML = sceneHTML(state.set);
      doc.body.insertBefore(wallpaper, doc.body.firstChild);
    }
    var land = wallpaper.querySelector('.sm-wp-land');
    if (land.getAttribute('data-set') !== state.set) land.setAttribute('data-set', state.set);
    fillLand(wallpaper);
  }

  /* ---------- state ---------- */
  var animTimer = 0;
  function commit(opts) {
    var before = state;
    prefs = Core.save(prefs);
    if (opts && opts.animate && before && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.classList.add('sm-anim');
      clearTimeout(animTimer);
      animTimer = setTimeout(function () { root.classList.remove('sm-anim'); }, 450);
    }
    refresh();
  }
  function refresh() {
    var prev = state;
    state = Core.apply(prefs);
    Core.prefs = prefs; Core.state = state;
    syncWallpaper();
    if (panel) syncPanel();
    if (!prev || prev.mode !== state.mode || prev.scene !== state.scene || prev.set !== state.set || prev.accent !== prefs.accent) {
      try { window.dispatchEvent(new CustomEvent('sm-theme', { detail: { prefs: prefs, state: state } })); } catch (e) { /* old browsers */ }
    }
    state.accent = prefs.accent;
  }
  function reread() {
    var p = Core.read();
    if (JSON.stringify(p) !== JSON.stringify(prefs)) { prefs = p; }
    refresh();
  }

  /* ---------- geolocation (only after the user opts in) ---------- */
  var geoMsg = '';
  function requestGeo(fromUser) {
    if (!navigator.geolocation) { prefs.geo = false; geoMsg = 'Location isn’t available in this browser.'; commit(); return; }
    var sw = panel && panel.querySelector('[data-k="geo"]');
    if (sw) sw.setAttribute('aria-busy', 'true');
    geoMsg = fromUser ? 'Finding your location…' : '';
    if (panel) syncPanel();
    navigator.geolocation.getCurrentPosition(function (pos) {
      if (sw) sw.removeAttribute('aria-busy');
      if (!prefs.geo) return;
      prefs.lat = pos.coords.latitude; prefs.lon = pos.coords.longitude; prefs.gt = Date.now();
      geoMsg = '';
      commit({ animate: true });
    }, function (err) {
      if (sw) sw.removeAttribute('aria-busy');
      if (!fromUser && prefs.lat != null) return; // keep cached coordinates
      prefs.geo = false;
      geoMsg = err && err.code === 1 ? 'Location blocked. Using 06:30 / 18:30.' : 'Couldn’t get your location. Using 06:30 / 18:30.';
      commit();
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 6 * 3600e3 });
  }
  function refreshGeoIfGranted() {
    // Opted in elsewhere (cookie is shared across subdomains) but no coordinates here yet,
    // or cached coordinates are a week old: refresh silently only if permission is already granted.
    if (!prefs.geo || !navigator.geolocation) return;
    var stale = prefs.lat == null || !prefs.gt || Date.now() - prefs.gt > 7 * 864e5;
    if (!stale || !navigator.permissions || !navigator.permissions.query) return;
    navigator.permissions.query({ name: 'geolocation' }).then(function (st) {
      if (st.state === 'granted') requestGeo(false);
    }).catch(function () { /* unsupported */ });
  }

  /* ---------- appearance drawer ---------- */
  var panel = null, backdrop = null, opener = null, uid = 0;
  function fmt(ms) {
    try { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
  }
  function id(p) { return 'sm-' + p + '-' + (++uid); }
  function radio(name, value, inner, cls, label) {
    var i = id(name);
    return '<label class="' + cls + '"' + (label ? ' title="' + label + '"' : '') + '><input type="radio" name="sm-' + name + '" value="' + value + '" id="' + i + '"' +
      (label ? ' aria-label="' + label + '"' : '') + '>' + inner + '</label>';
  }
  function switchRow(key, title, desc) {
    var t = id('t');
    return '<div class="sm-row"><div><div class="sm-row-t" id="' + t + '">' + title + '</div><div class="sm-row-d" data-desc="' + key + '">' + desc + '</div></div>' +
      '<button type="button" class="sm-sw" role="switch" aria-checked="false" data-k="' + key + '" aria-labelledby="' + t + '"></button></div>';
  }
  function slider(key, title, a, b, max) {
    var t = id('s');
    return '<div class="sm-slider"><div class="sm-slider-top"><span id="' + t + '">' + title + '</span><output data-out="' + key + '"></output></div>' +
      '<input type="range" min="0" max="' + max + '" step="1" data-k="' + key + '" aria-labelledby="' + t + '">' +
      '<div class="sm-slider-ends" aria-hidden="true"><span>' + a + '</span><span>' + b + '</span></div></div>';
  }
  function buildPanel() {
    backdrop = doc.createElement('div');
    backdrop.className = 'sm-ap-backdrop';
    panel = doc.createElement('aside');
    panel.className = 'sm-ap';
    panel.id = 'sm-appearance';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'sm-ap-title');
    var chips = ACCENTS.map(function (a) {
      return radio('accent', a[0], '<span class="sm-dot' + (a[0] === 'wallpaper' ? ' is-wp' : '') + '" data-dot="' + a[0] + '">' + ICON.check + '</span>', 'sm-chip', a[1]);
    }).join('') +
      '<label class="sm-chip" data-custom title="Custom"><input type="color" data-k="custom" aria-label="Custom accent colour"><span class="sm-dot is-custom">' + ICON.check + '</span></label>';
    var grid = Core.SETS.map(function (set) {
      return '<div class="sm-grid-row"><div class="sm-grid-name"><span>' + SET_NAMES[set] + '</span><em data-today="' + set + '"></em></div><div class="sm-grid-cells">' +
        Core.SCENES.map(function (sc) {
          return '<div class="sm-cell" data-cell="' + set + ':' + sc + '">' + radio('wp', set + ':' + sc,
            '<span class="sm-thumb" data-theme="light" data-scene="' + sc + '">' + sceneHTML(set) + '</span>', '', SET_NAMES[set] + ', ' + SCENE_NAMES[sc]) +
            '<span class="sm-cell-l" aria-hidden="true">' + SCENE_NAMES[sc] + '</span></div>';
        }).join('') + '</div></div>';
    }).join('');
    panel.innerHTML =
      '<div class="sm-ap-grab" aria-hidden="true"></div>' +
      '<div class="sm-ap-head"><h2 id="sm-ap-title">Appearance</h2><button type="button" class="sm-ap-x" aria-label="Close appearance">' + ICON.close + '</button></div>' +
      '<div class="sm-ap-body">' +
      '<div class="sm-prev" data-prev aria-hidden="true">' + sceneHTML(state.set) +
      '<div class="sm-prev-win"><i class="t"></i><i class="s"></i><i></i><b>Button</b><u>Link</u></div><span class="sm-prev-cap" data-cap></span></div>' +
      '<section class="sm-ap-sec" aria-labelledby="sm-h-theme"><h3 class="sm-ap-h" id="sm-h-theme">Theme</h3>' +
      '<div class="sm-seg" role="radiogroup" aria-labelledby="sm-h-theme">' +
      radio('mode', 'auto', '<span>' + ICON.auto + 'Auto</span>') + radio('mode', 'light', '<span>' + ICON.sun + 'Light</span>') + radio('mode', 'dark', '<span>' + ICON.moon + 'Dark</span>') +
      '</div><p class="sm-ap-note" data-note aria-live="polite"></p>' +
      switchRow('geo', 'Use my location', 'Exact sunrise &amp; sunset times') + '</section>' +
      '<section class="sm-ap-sec" aria-labelledby="sm-h-acc"><h3 class="sm-ap-h" id="sm-h-acc">Accent <span class="sm-acc-name" data-accname></span></h3>' +
      '<div class="sm-chips" role="radiogroup" aria-labelledby="sm-h-acc">' + chips + '</div></section>' +
      '<section class="sm-ap-sec" aria-labelledby="sm-h-wp"><h3 class="sm-ap-h" id="sm-h-wp">Wallpaper <span data-wpname></span></h3>' +
      switchRow('daily', 'Daily wallpapers', 'A new set each day of the week') +
      switchRow('follow', 'Follow time of day', 'Dawn, day, dusk and night') +
      '<div class="sm-grid" role="radiogroup" aria-labelledby="sm-h-wp">' + grid + '</div>' +
      slider('opacity', 'Wallpaper visibility', 'Solid', 'Wallpaper', 100) +
      slider('blur', 'Wallpaper blur', 'Sharp', 'Soft', 20) + '</section>' +
      '</div>' +
      '<div class="sm-ap-foot"><span>Saved automatically</span><button type="button" class="sm-ap-reset">' + ICON.reset + 'Reset</button></div>';
    doc.body.appendChild(backdrop);
    doc.body.appendChild(panel);
    fillLand(panel);
    wirePanel();
    syncPanel();
  }
  function wirePanel() {
    backdrop.addEventListener('click', close);
    panel.querySelector('.sm-ap-x').addEventListener('click', close);
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.filter.call(panel.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])'), function (el) {
        return !el.disabled && el.offsetParent !== null && (el.type !== 'radio' || el.checked || !panel.querySelector('input[name="' + el.name + '"]:checked'));
      });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    panel.addEventListener('change', function (e) {
      var t = e.target;
      if (t.name === 'sm-mode') { prefs.mode = t.value; commit({ animate: true }); }
      else if (t.name === 'sm-accent') { prefs.accent = t.value; commit(); }
      else if (t.name === 'sm-wp') {
        var v = t.value.split(':');
        prefs.set = v[0]; prefs.scene = v[1]; prefs.daily = false;
        if (prefs.opacity === 0) prefs.opacity = Core.DEF.opacity;
        commit({ animate: true });
      }
    });
    var custom = panel.querySelector('[data-k="custom"]');
    custom.addEventListener('input', function () { prefs.custom = custom.value; prefs.accent = 'custom'; commit(); });
    custom.addEventListener('click', function () { if (prefs.accent !== 'custom') { prefs.accent = 'custom'; commit(); } });
    Array.prototype.forEach.call(panel.querySelectorAll('input[type="range"]'), function (r) {
      r.addEventListener('input', function () { prefs[r.getAttribute('data-k')] = Number(r.value); commit(); });
    });
    Array.prototype.forEach.call(panel.querySelectorAll('.sm-sw'), function (sw) {
      sw.addEventListener('click', function () {
        var k = sw.getAttribute('data-k'), on = sw.getAttribute('aria-checked') !== 'true';
        if (k === 'geo') {
          prefs.geo = on;
          if (!on) { delete prefs.lat; delete prefs.lon; delete prefs.gt; geoMsg = ''; }
          commit({ animate: true });
          if (on) requestGeo(true);
        } else if (k === 'daily') { prefs.daily = on; commit({ animate: true }); }
        else if (k === 'follow') { prefs.scene = on ? 'auto' : state.scene; commit({ animate: true }); }
      });
    });
    panel.querySelector('.sm-ap-reset').addEventListener('click', function () {
      prefs = Core.clean({}); geoMsg = '';
      commit({ animate: true });
    });
  }
  function setChecked(name, value) {
    Array.prototype.forEach.call(panel.querySelectorAll('input[name="sm-' + name + '"]'), function (i) { i.checked = i.value === value; });
  }
  function syncPanel() {
    var q = function (s) { return panel.querySelector(s); }, t = state.times;
    setChecked('mode', prefs.mode);
    setChecked('accent', prefs.accent);
    setChecked('wp', state.set + ':' + state.scene);
    q('[data-k="geo"]').setAttribute('aria-checked', String(prefs.geo));
    q('[data-k="daily"]').setAttribute('aria-checked', String(prefs.daily));
    q('[data-k="follow"]').setAttribute('aria-checked', String(prefs.scene === 'auto'));
    // note under Theme
    var note;
    if (geoMsg) note = ICON.pin + '<span>' + geoMsg + '</span>';
    else if (prefs.mode === 'auto') {
      if (t.polar) note = ICON.auto + '<span>Auto: ' + (t.polar === 'day' ? 'the sun doesn’t set today' : 'the sun doesn’t rise today') + '</span>';
      else if (prefs.geo && !t.est) note = ICON.auto + '<span>Auto: dark after sunset at your location · ' + fmt(t.rise) + '–' + fmt(t.set) + '</span>';
      else note = ICON.auto + '<span>Auto: dark after sunset (about ' + fmt(t.set) + ')</span>';
    } else note = (prefs.mode === 'dark' ? ICON.moon : ICON.sun) + '<span>' + (prefs.mode === 'dark' ? 'Dark' : 'Light') + ' all day</span>';
    q('[data-note]').innerHTML = note;
    q('[data-desc="geo"]').textContent = prefs.geo && prefs.lat != null ? 'Approximate, stored in this browser' : 'Exact sunrise & sunset times';
    // accent chips show the colours they'd produce in the current mode
    Array.prototype.forEach.call(panel.querySelectorAll('[data-dot]'), function (d) {
      var k = d.getAttribute('data-dot');
      var base = Core.accentBase({ accent: k, custom: prefs.custom }, state);
      d.style.setProperty('--c', Core.accent(base, state.mode)['--primary']);
    });
    var cust = q('[data-custom]'), ci = q('[data-k="custom"]');
    cust.classList.toggle('is-on', prefs.accent === 'custom');
    cust.querySelector('.sm-dot').style.setProperty('--c', prefs.custom);
    if (ci.value !== prefs.custom) ci.value = prefs.custom;
    var names = { custom: 'Custom' }; ACCENTS.forEach(function (a) { names[a[0]] = a[1]; });
    q('[data-accname]').textContent = names[prefs.accent];
    // wallpaper grid
    q('[data-wpname]').textContent = SET_NAMES[state.set] + ' · ' + SCENE_NAMES[state.scene];
    var today = Core.SETS[new Date().getDay() % 3];
    Array.prototype.forEach.call(panel.querySelectorAll('[data-today]'), function (el) {
      el.textContent = prefs.daily && el.getAttribute('data-today') === today ? 'Today' : '';
    });
    Array.prototype.forEach.call(panel.querySelectorAll('.sm-thumb'), function (th) { th.setAttribute('data-theme', state.mode); });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-cell]'), function (c) {
      c.classList.toggle('is-now', c.getAttribute('data-cell') === state.set + ':' + state.autoScene && prefs.scene === 'auto');
    });
    // sliders
    ['opacity', 'blur'].forEach(function (k) {
      var r = q('input[data-k="' + k + '"]'), max = Number(r.max);
      if (Number(r.value) !== prefs[k]) r.value = prefs[k];
      r.style.setProperty('--p', (prefs[k] / max * 100) + '%');
      q('[data-out="' + k + '"]').textContent = k === 'opacity' ? (prefs.opacity === 0 ? 'Solid' : prefs.opacity + '%') : (prefs.blur === 0 ? 'Sharp' : prefs.blur + ' px');
    });
    q('input[data-k="blur"]').disabled = prefs.opacity === 0;
    // preview
    var pv = q('[data-prev]');
    pv.setAttribute('data-theme', state.mode);
    pv.setAttribute('data-scene', state.scene);
    var land = pv.querySelector('.sm-wp-land');
    if (land.getAttribute('data-set') !== state.set) { land.setAttribute('data-set', state.set); fillLand(pv); }
    q('[data-cap]').textContent = SCENE_NAMES[state.scene] + ' · ' + (state.mode === 'dark' ? 'Dark' : 'Light');
  }
  function isOpen() { return !!panel && panel.classList.contains('is-open'); }
  function open() {
    if (!panel) buildPanel(); else syncPanel();
    opener = doc.activeElement;
    panel.classList.add('is-open');
    backdrop.classList.add('is-open');
    setBtn(true);
    var first = panel.querySelector('input[name="sm-mode"]:checked') || panel.querySelector('.sm-ap-x');
    setTimeout(function () { first.focus({ preventScroll: true }); }, 30);
  }
  function close() {
    if (!isOpen()) return;
    panel.classList.remove('is-open');
    backdrop.classList.remove('is-open');
    setBtn(false);
    var b = opener && doc.contains(opener) ? opener : doc.getElementById('sm-appearance-btn');
    if (b && b.focus) b.focus({ preventScroll: true });
  }
  function setBtn(on) {
    var b = doc.getElementById('sm-appearance-btn');
    if (b) b.setAttribute('aria-expanded', String(on));
  }

  /* ---------- boot ---------- */
  function start() {
    syncWallpaper();
    var btn = doc.getElementById('sm-appearance-btn');
    if (btn && !cfg.bare) {
      if (!btn.innerHTML.trim()) btn.innerHTML = ICON.palette;
      btn.setAttribute('aria-expanded', 'false');
      btn.addEventListener('click', function () { if (isOpen()) close(); else open(); });
    }
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) close(); });
    // Re-evaluate every minute (aligned to the clock), when the tab comes back, and when another tab saves.
    setTimeout(function () { refresh(); setInterval(refresh, 60000); }, 60000 - (Date.now() % 60000) + 50);
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) reread(); });
    window.addEventListener('storage', function (e) { if (e.key === 'sm_theme') reread(); });
    if (window.matchMedia && cfg.bare) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', refresh);
    }
    refreshGeoIfGranted();
    if (!/(?:^|;\s*)sm_theme=/.test(doc.cookie)) { try { if (localStorage.getItem('sm_theme')) Core.save(prefs); } catch (e) { /* ignore */ } }
  }
  window.SMTheme = {
    open: open, close: close,
    get: function () { return Core.clean(prefs); },
    set: function (p) { for (var k in p) prefs[k] = p[k]; commit(); }
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start); else start();
})();
