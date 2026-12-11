<?php
declare(strict_types=1);

/**
 * layout_start($title, ['head' => html, 'bare' => bool, 'body_class' => string])
 * 'bare' = no top bar (used by the in-call room page).
 */
function layout_start(string $title, array $opts = []): void
{
    $csrf = csrf_token(); // starts the session (and sends its cookie) before any output
    $user = current_user();
    $app = (string)config('app_name');
    ?><!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="csrf-token" content="<?= e($csrf) ?>">
<meta name="base-url" content="<?= e(rtrim((string)config('base_url'), '/')) ?>">
<meta name="color-scheme" content="light dark">
<title><?= e($title) ?> · <?= e($app) ?></title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect x='1' y='3' width='10' height='10' rx='3' fill='%231a73e8'/%3E%3Cpath d='M11 7l4-2.5v7L11 9z' fill='%2334a853'/%3E%3C/svg%3E">
<?= theme_head('meet', '#2563eb', !empty($opts['bare'])) ?>
<link rel="stylesheet" href="<?= e(asset('/assets/app.css')) ?>">
<link rel="stylesheet" href="<?= e(asset('/assets/theme.css')) ?>">
<?= $opts['head'] ?? '' ?>
</head>
<body class="<?= e($opts['body_class'] ?? '') ?>">
<?php if (empty($opts['bare'])): ?>
<header class="topbar">
  <a class="brand" href="<?= e(url('/')) ?>"><span class="brand-mark" aria-hidden="true"></span><?= e($app) ?></a>
  <nav>
    <?php if ($user): ?>
      <a class="btn btn-ghost" href="<?= e(url('/analytics')) ?>">Analytics</a>
      <?php if (!empty($user['is_super_admin'])): ?><a class="btn btn-ghost" href="<?= e(url('/admin')) ?>">Admin</a><?php endif; ?>
      <span class="muted small hide-sm"><?= e($user['name']) ?></span>
      <form method="post" action="<?= e(url('/logout')) ?>" class="inline"><?= csrf_field() ?><button class="btn btn-ghost">Sign out</button></form>
    <?php else: ?>
      <a class="btn btn-ghost" href="<?= e(url('/login')) ?>">Sign in</a>
    <?php endif; ?>
    <button type="button" id="sm-appearance-btn" class="sm-ap-btn" aria-label="Appearance" title="Appearance" aria-haspopup="dialog" aria-controls="sm-appearance"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.2" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="7.4" r="1.2" fill="currentColor" stroke="none"/></svg></button>
  </nav>
</header>
<?php endif; ?>
<main class="<?= empty($opts['bare']) ? 'container' : '' ?>">
<?php foreach (take_flashes() as $f): ?>
  <div class="flash flash-<?= e($f['type']) ?>"><?= e($f['message']) ?></div>
<?php endforeach; ?>
<?php
}

function layout_end(array $opts = []): void
{
    ?>
</main>
<script src="<?= e(asset('/assets/theme.js')) ?>" defer></script>
<?= $opts['scripts'] ?? '' ?>
</body>
</html>
<?php
}

/**
 * Theme engine boot: config + inline core that applies the saved sm_theme prefs before first paint.
 * theme.js builds on window.SMThemeCore.
 */
function theme_head(string $app, string $classic, bool $bare): string
{
    $v = 0;
    foreach (glob(APP_ROOT . "/assets/wallpapers/*.svg") ?: [] as $f) {
        $v = max($v, (int)filemtime($f));
    }
    $cookieDomain = (string)config('cookie_domain');
    if ($cookieDomain !== '' && !preg_match('/^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/i', $cookieDomain)) {
        $cookieDomain = ''; // only a plain domain name is allowed here (no injection into the cookie string)
    }
    $cfg = ["app" => $app, "classic" => $classic, "bare" => $bare, "wp" => url("/assets/wallpapers/"), "v" => (string)$v, "cookieDomain" => $cookieDomain];
    $core = <<<'JS'
(function (w, d) {
'use strict';
var h = d.documentElement, cfg = w.SM_THEME_CFG || {};
var SETS = ['mountains', 'coast', 'fields'], SCENES = ['dawn', 'day', 'dusk', 'night'];
var ACC = { blue: '#3b82f6', green: '#22c55e', purple: '#8b5cf6', pink: '#ec4899', orange: '#f97316', teal: '#14b8a6' };
var WPACC = {
mountains: { dawn: '#e8687a', day: '#2f7fd1', dusk: '#9b5de5', night: '#6366f1' },
coast: { dawn: '#f08a5d', day: '#0e9fb5', dusk: '#d9577f', night: '#3f7fdc' },
fields: { dawn: '#f2994a', day: '#3a9d5d', dusk: '#c86b3c', night: '#7c6cf0' }
};
var DEF = { mode: 'auto', daily: true, scene: 'auto', set: 'mountains', accent: 'classic', custom: '#6366f1', opacity: 60, blur: 0, geo: false };
var PANEL = { light: '#ffffff', dark: '#171a21' };
function num(v, a, b, x) { v = Number(v); return isFinite(v) && v !== null ? Math.min(b, Math.max(a, Math.round(v))) : x; }
function clean(p) {
var o = {}, k;
p = p && typeof p === 'object' ? p : {};
for (k in DEF) o[k] = DEF[k];
if (/^(auto|light|dark)$/.test(p.mode)) o.mode = p.mode;
if (typeof p.daily === 'boolean') o.daily = p.daily;
if (p.scene === 'auto' || SCENES.indexOf(p.scene) >= 0) o.scene = p.scene;
if (SETS.indexOf(p.set) >= 0) o.set = p.set;
if (/^(wallpaper|classic|custom)$/.test(p.accent) || ACC.hasOwnProperty(p.accent)) o.accent = p.accent;
if (/^#[0-9a-f]{6}$/i.test(p.custom)) o.custom = p.custom.toLowerCase();
o.opacity = num(p.opacity, 0, 100, DEF.opacity);
o.blur = num(p.blur, 0, 20, DEF.blur);
o.geo = p.geo === true;
if (o.geo && typeof p.lat === 'number' && typeof p.lon === 'number' && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180) {
o.lat = Math.round(p.lat * 10) / 10; o.lon = Math.round(p.lon * 10) / 10;
if (typeof p.gt === 'number') o.gt = p.gt;
}
return o;
}
function read() {
var m = d.cookie.match(/(?:^|;\s*)sm_theme=([^;]*)/), p = null;
if (m) { try { p = JSON.parse(decodeURIComponent(m[1])); } catch (e) { p = null; } }
if (!p) { try { p = JSON.parse(localStorage.getItem('sm_theme') || 'null'); } catch (e) { p = null; } }
return clean(p);
}
function save(p) {
p = clean(p);
var s = JSON.stringify(p), c = 'sm_theme=' + encodeURIComponent(s) + '; Max-Age=31536000; Path=/; SameSite=Lax';
if (cfg.cookieDomain) c += '; Domain=' + cfg.cookieDomain;
if (location.protocol === 'https:') c += '; Secure';
d.cookie = c;
try { localStorage.setItem('sm_theme', s); } catch (e) { /* private mode */ }
return p;
}
function sun(date, lat, lon) {
var r = Math.PI / 180, noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
var J = noon.getTime() / 864e5 + 2440587.5, n = Math.round(J - 2451545 + lon / 360), Js = n - lon / 360;
var M = (357.5291 + 0.98560028 * Js) % 360, Mr = M * r;
var C = 1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr);
var L = ((M + C + 282.9372) % 360) * r;
var Jt = 2451545 + Js + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * L);
var sd = Math.sin(L) * Math.sin(23.4397 * r), cd = Math.cos(Math.asin(sd));
var cw = (Math.sin(-0.833 * r) - Math.sin(lat * r) * sd) / (Math.cos(lat * r) * cd);
if (cw > 1) return { polar: 'night' };
if (cw < -1) return { polar: 'day' };
var hw = Math.acos(cw) / (2 * Math.PI), ms = function (j) { return (j - 2440587.5) * 864e5; };
return { rise: ms(Jt - hw), set: ms(Jt + hw) };
}
function times(p, now) {
var t = p.geo && typeof p.lat === 'number' ? sun(now, p.lat, p.lon) : null, a, b;
if (!t) {
a = new Date(now.getTime()); a.setHours(6, 30, 0, 0);
b = new Date(now.getTime()); b.setHours(18, 30, 0, 0);
t = { rise: a.getTime(), set: b.getTime(), est: true };
}
return t;
}
function resolve(p, now) {
now = now || new Date();
var t = times(p, now), x = now.getTime(), H = 54e5, sc, dark;
if (t.polar) { dark = t.polar === 'night'; sc = dark ? 'night' : 'day'; }
else {
dark = x < t.rise || x >= t.set;
sc = Math.abs(x - t.rise) <= H ? 'dawn' : Math.abs(x - t.set) <= H ? 'dusk' : dark ? 'night' : 'day';
}
return {
mode: p.mode === 'auto' ? (dark ? 'dark' : 'light') : p.mode,
scene: p.scene === 'auto' ? sc : p.scene,
autoScene: sc,
set: p.daily ? SETS[now.getDay() % 3] : p.set,
times: t
};
}
function rgb(c) { var v = parseInt(c.slice(1), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; }
function hex(a) { return '#' + a.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
function lum(c) {
var a = rgb(c).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
}
function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function toHsl(c) {
var a = rgb(c).map(function (v) { return v / 255; }), mx = Math.max.apply(0, a), mn = Math.min.apply(0, a), l = (mx + mn) / 2, s = 0, hh = 0, dd = mx - mn;
if (dd) {
s = dd / (1 - Math.abs(2 * l - 1));
hh = mx === a[0] ? ((a[1] - a[2]) / dd) % 6 : mx === a[1] ? (a[2] - a[0]) / dd + 2 : (a[0] - a[1]) / dd + 4;
}
return [(hh * 60 + 360) % 360, s * 100, l * 100];
}
function fromHsl(q) {
var s = q[1] / 100, l = q[2] / 100, c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((q[0] / 60) % 2 - 1)), m = l - c / 2, i = Math.floor(q[0] / 60) % 6;
var p = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][i];
return hex([(p[0] + m) * 255, (p[1] + m) * 255, (p[2] + m) * 255]);
}
function shift(c, dl) { var q = toHsl(c); q[2] = Math.max(0, Math.min(100, q[2] + dl)); return fromHsl(q); }
function fit(c, bg, target, dir) {
var q = toHsl(c), i = 0;
while (contrast(c, bg) < target && i++ < 80) { q[2] = Math.max(0, Math.min(100, q[2] + dir)); c = fromHsl(q); }
return c;
}
function mix(a, b, t) { a = rgb(a); b = rgb(b); return hex(a.map(function (v, i) { return v + (b[i] - v) * t; })); }
function accent(base, mode) {
var panel = PANEL[mode], p = fit(base, '#ffffff', 4.6, -1);
return {
'--primary': p,
'--accent': p,
'--primary-2': shift(p, -7),
'--link': mode === 'dark' ? fit(base, panel, 5.2, 1) : fit(p, '#ffffff', 5.2, -1),
'--primary-soft': mode === 'dark' ? mix(panel, base, 0.22) : mix('#ffffff', base, 0.12),
'--on-primary': '#ffffff',
'--call-accent': mix(fit(base, '#1b1e25', 6, 1), '#ffffff', 0.2)
};
}
function accentBase(p, r) {
if (p.accent === 'classic') return cfg.classic || '#2563eb';
if (p.accent === 'custom') return p.custom;
if (p.accent === 'wallpaper') return WPACC[r.set][r.scene];
return ACC[p.accent];
}
function apply(p, now) {
var r = resolve(p, now), s = h.style, mode = r.mode, a, k;
if (cfg.bare) {
mode = w.matchMedia && w.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
h.setAttribute('data-sm-bare', '');
} else {
h.setAttribute('data-theme', mode);
h.setAttribute('data-scene', r.scene);
h.setAttribute('data-wpset', r.set);
h.setAttribute('data-wallpaper', p.opacity > 0 ? 'on' : 'off');
h.setAttribute('data-wpblur', p.blur > 0 ? 'on' : 'off');
s.setProperty('--wallpaper-opacity', String(p.opacity / 100));
s.setProperty('--wallpaper-blur', p.blur + 'px');
s.setProperty('--surface-alpha', (1 - (p.opacity / 100) * 0.45).toFixed(3));
s.colorScheme = mode;
}
h.setAttribute('data-accent', p.accent);
a = accent(accentBase(p, r), mode);
for (k in a) s.setProperty(k, a[k]);
r.mode = mode;
return r;
}
var prefs = read();
w.SMThemeCore = {
cfg: cfg, DEF: DEF, SETS: SETS, SCENES: SCENES, ACC: ACC, WPACC: WPACC,
read: read, save: save, clean: clean, sun: sun, resolve: resolve, apply: apply, accent: accent, accentBase: accentBase, contrast: contrast,
prefs: prefs, state: apply(prefs)
};
})(window, document);
JS;
    return "<script>window.SM_THEME_CFG=" . json_encode($cfg, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES) . ";\n" . $core . "</script>\n";
}
