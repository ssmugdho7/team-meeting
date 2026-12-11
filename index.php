<?php
declare(strict_types=1);

// Local try-out with `php -S localhost:8090 index.php`: let the built-in server serve files under assets/ itself.
// Apache never reaches this line (.htaccess serves those files directly).
if (PHP_SAPI === 'cli-server') {
    $asset = realpath(__DIR__ . (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH));
    if ($asset !== false && str_starts_with($asset, __DIR__ . '/assets/') && is_file($asset)) {
        return false;
    }
}

require __DIR__ . '/app/bootstrap.php';
require __DIR__ . '/app/layout.php';

$path = '/' . trim(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/', '/');
$GLOBALS['ROUTE_PATH'] = $path;
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$CODE = '(?<code>[a-z]{3}-[a-z]{4}-[a-z]{3})';

// [methods, pattern, handler, csrf]  csrf=true → session CSRF checked on POST; false → participant-token auth inside handler.
$routes = [
    // Pages
    ['GET',      '#^/$#',                              'pages/home.php',      true],
    ['GET|POST', '#^/login$#',                         'pages/login.php',     true],
    ['GET|POST', '#^/register$#',                      'pages/register.php',  true],
    ['POST', '#^/auth/google$#', 'pages/google_auth.php', true],
    ['GET', '#^/auth/google/callback$#', 'pages/google_auth.php', true],
    ['POST',     '#^/logout$#',                        'pages/logout.php',    true],
    ['POST',     '#^/new$#',                           'pages/new.php',       true],
    ['POST',     "#^/meetings/$CODE/delete$#",          'pages/meeting_delete.php', true],
    // Host analytics (signed-in meeting creator only)
    ['GET',      '#^/analytics$#',                     'pages/analytics.php', true],
    // Super admins only: live meetings + observer access log
    ['GET',      '#^/admin$#',                         'pages/admin.php',     true],
    ['GET',      "#^/analytics/$CODE(?<csv>\\.csv)?$#",  'pages/meeting_analytics.php', true],
    // Profile photos (public, versioned URLs)
    ['GET',      '#^/avatar/(?<id>\d+)$#',             'pages/avatar.php',    true],
    ['POST',     '#^/api/avatar(?<remove>/remove)?$#',  'api/avatar.php',      true],
    // Meeting room page
    ['GET',      "#^/$CODE$#",                         'pages/room.php',      true],
    ['GET',      "#^/notes/$CODE$#",                   'pages/notes.php',     true],
    // API (see docs/API.md)
    ['GET',      "#^/api/meetings/$CODE$#",            'api/meeting_info.php', true],
    ['POST',     "#^/api/meetings/$CODE/join$#",       'api/join.php',        true],
    ['GET',      "#^/api/meetings/$CODE/poll$#",       'api/poll.php',        false],
    ['POST',     "#^/api/meetings/$CODE/signal$#",     'api/signal.php',      false],
    ['GET',      "#^/api/meetings/$CODE/ice$#",        'api/ice.php',         false],
    ['POST',     "#^/api/meetings/$CODE/leave$#",      'api/leave.php',       false],
    // Private in-call notes (signed-in author who is/was a participant; session + CSRF on POST)
    ['GET|POST', "#^/api/meetings/$CODE/notes$#",       'api/notes.php',       true],
    // Live transcript (final caption lines) + AI notes. Participant token OR signed-in participant/host; the handlers
    // check CSRF on POST for the session path (csrf=false here so token-authenticated POSTs work without a session).
    ['GET',      "#^/api/meetings/$CODE/transcript$#",  'api/transcript.php',  false],
    ['GET|POST', "#^/api/meetings/$CODE/ai-notes$#",    'api/ai_notes.php',    false],
    // Notetaker switch (participant token, joined non-observers): stores final captions while on. See docs/API.md.
    ['POST',     "#^/api/meetings/$CODE/notetaker$#",   'api/notetaker.php',   false],
];

try {
    $mismatch = false;
    foreach ($routes as [$methods, $pattern, $file, $csrf]) {
        if (!preg_match($pattern, $path, $m)) {
            continue;
        }
        if (!in_array($method, explode('|', $methods), true) && !($method === 'HEAD' && str_contains($methods, 'GET'))) {
            $mismatch = true;
            continue;
        }
        $params = array_filter($m, 'is_string', ARRAY_FILTER_USE_KEY);
        if ($method === 'POST' && $csrf) {
            csrf_check();
        }
        require __DIR__ . '/' . $file;
        exit;
    }
    abort($mismatch ? 405 : 404, $mismatch ? 'Method not allowed.' : 'Page not found.');
} catch (Throwable $ex) {
    error_log('[smartmeet] ' . $ex);
    abort(500, 'Server error. Please try again.');
}
