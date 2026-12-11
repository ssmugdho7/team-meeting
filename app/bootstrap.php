<?php
declare(strict_types=1);

define('APP_ROOT', dirname(__DIR__));

function config(?string $key = null)
{
    static $cfg = null;
    if ($cfg === null) {
        // SMARTMEET_CONFIG (env) can point at another file; tests use it. Default: config.php next to index.php.
        $file = (string)(getenv('SMARTMEET_CONFIG') ?: APP_ROOT . '/config.php');
        if (!is_file($file)) {
            config_missing_page();
        }
        $cfg = require $file;
    }
    return $key === null ? $cfg : ($cfg[$key] ?? null);
}

function config_missing_page(): never
{
    http_response_code(500);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    echo '<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Setup needed</title><body style="font-family:system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;line-height:1.5">'
        . '<h1>SmartMeet is not configured yet</h1>'
        . '<p>Copy <code>config.sample.php</code> to <code>config.php</code>, fill in your database and site settings, then reload this page.</p>'
        . '<p>See <code>README.md</code> and <code>INSTALL.md</code> in the project folder for the setup steps.</p></body></html>';
    exit;
}

// ---------- Session (lazy: polling endpoints never touch it) ----------
function session(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    session_set_cookie_params([
        'lifetime' => 60 * 60 * 24 * 30,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => str_starts_with((string)config('base_url'), 'https://'),
    ]);
    session_name('smartmeet');
    ini_set('session.gc_maxlifetime', '2592000');
    $dir = APP_ROOT . '/storage/sessions';
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    if (is_dir($dir) && is_writable($dir)) {
        session_save_path($dir);
    }
    session_start();
}

// ---------- Database ----------
function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $dsn = sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', config('db_host'), config('db_name'));
        $pdo = new PDO($dsn, config('db_user'), config('db_pass'), [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $pdo->exec("SET time_zone = '+00:00'");
    }
    return $pdo;
}

function q(string $sql, array $args = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($args);
    return $st;
}

// ---------- URLs / responses ----------
function url(string $path = '/'): string
{
    return rtrim((string)config('base_url'), '/') . '/' . ltrim($path, '/');
}

/** Asset URL with ?v=mtime cache-buster. */
function asset(string $path): string
{
    $file = APP_ROOT . '/' . ltrim($path, '/');
    return url($path) . (is_file($file) ? '?v=' . filemtime($file) : '');
}

function redirect(string $path): never
{
    header('Location: ' . (preg_match('#^https?://#', $path) ? $path : url($path)));
    exit;
}

function json_out($data, int $code = 200): never
{
    http_response_code($code);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($data);
    exit;
}

function is_api_request(): bool
{
    return str_starts_with($GLOBALS['ROUTE_PATH'] ?? '', '/api/');
}

function abort(int $code, string $message = ''): never
{
    if (is_api_request()) {
        json_out(['error' => $message ?: 'Error ' . $code], $code);
    }
    http_response_code($code);
    require_once APP_ROOT . '/app/layout.php';
    layout_start('Error ' . $code);
    echo '<div class="card narrow center"><h1>' . e((string)$code) . '</h1><p>' . e($message ?: 'Something went wrong.') . '</p>'
        . '<p><a class="btn btn-primary" href="' . e(url('/')) . '">Go home</a></p></div>';
    layout_end();
    exit;
}

function e(?string $s): string
{
    return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function random_token(int $length = 32): string
{
    $alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $out = '';
    for ($i = 0; $i < $length; $i++) {
        $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    return $out;
}

/** JSON request body as array ([] when empty/invalid). */
function json_body(): array
{
    $b = json_decode((string)file_get_contents('php://input'), true);
    return is_array($b) ? $b : [];
}

// ---------- CSRF (session-based pages and session-based API calls) ----------
function csrf_token(): string
{
    session();
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

function csrf_field(): string
{
    return '<input type="hidden" name="_csrf" value="' . e(csrf_token()) . '">';
}

function csrf_check(): void
{
    $sent = $_POST['_csrf'] ?? ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    if (!is_string($sent) || !hash_equals(csrf_token(), $sent)) {
        abort(403, 'Your session expired. Please reload the page and try again.');
    }
}

function flash(string $message, string $type = 'info'): void
{
    session();
    $_SESSION['flash'][] = ['message' => $message, 'type' => $type];
}

function take_flashes(): array
{
    if (session_status() !== PHP_SESSION_ACTIVE && empty($_COOKIE[session_name() ?: 'smartmeet'])) {
        return [];
    }
    session();
    $f = $_SESSION['flash'] ?? [];
    unset($_SESSION['flash']);
    return $f;
}

// ---------- Accounts (`users` table) ----------
function current_user(): ?array
{
    static $user = false;
    if ($user !== false) {
        return $user;
    }
    $user = null;
    if (empty($_COOKIE['smartmeet']) && session_status() !== PHP_SESSION_ACTIVE) {
        return null; // no session cookie: guest, don't create a session
    }
    session();
    if (!empty($_SESSION['user_id'])) {
        $u = q('SELECT id, name, email, is_super_admin, session_version, avatar_version FROM users WHERE id = ?', [$_SESSION['user_id']])->fetch();
        if ($u && (int)$u['session_version'] === (int)($_SESSION['session_version'] ?? 0)) {
            $user = $u;
        } else {
            unset($_SESSION['user_id']);
        }
    }
    return $user;
}

function login_user(int $userId): void
{
    session();
    session_regenerate_id(true);
    $_SESSION['user_id'] = $userId;
    $_SESSION['session_version'] = (int)q('SELECT session_version FROM users WHERE id = ?', [$userId])->fetchColumn();
}

/**
 * Super admin from config 'super_admin_emails'. Only called with an email that Google verified (see google_oauth.php):
 * password sign-up does not verify email addresses, so it must never grant admin. Use bin/make-admin.php otherwise.
 */
function super_admin_from_config(int $userId, string $verifiedEmail): void
{
    $allowed = array_map(static fn($e): string => strtolower(trim((string)$e)), (array)config('super_admin_emails'));
    $email = strtolower(trim($verifiedEmail));
    if ($email !== '' && in_array($email, $allowed, true)) {
        q('UPDATE users SET is_super_admin = 1 WHERE id = ? AND email = ?', [$userId, $email]);
    }
}

function logout_user(): void
{
    session();
    $_SESSION = [];
    session_regenerate_id(true);
}

function require_login(): array
{
    $u = current_user();
    if (!$u) {
        if (is_api_request()) {
            json_out(['error' => 'Not signed in'], 401);
        }
        redirect('/login?next=' . rawurlencode($GLOBALS['ROUTE_PATH'] ?? '/'));
    }
    return $u;
}

function safe_next(?string $next, string $default = '/'): string
{
    return ($next && str_starts_with($next, '/') && !str_starts_with($next, '//')) ? $next : $default;
}

// ---------- Meetings ----------
/** Meeting code like abc-defg-hij. */
function new_meeting_code(): string
{
    $l = 'abcdefghijkmnopqrstuvwxyz';
    $part = function (int $n) use ($l) {
        $s = '';
        for ($i = 0; $i < $n; $i++) {
            $s .= $l[random_int(0, strlen($l) - 1)];
        }
        return $s;
    };
    return $part(3) . '-' . $part(4) . '-' . $part(3);
}

function valid_meeting_code(string $code): bool
{
    return (bool)preg_match('/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/', $code);
}

function meeting_by_code(string $code): ?array
{
    if (!valid_meeting_code($code)) {
        return null;
    }
    return q('SELECT r.*, u.name AS host_name FROM meet_rooms r JOIN users u ON u.id = r.host_user_id WHERE r.code = ? AND r.deleted_at IS NULL', [$code])->fetch() ?: null;
}

/**
 * Participant from headers X-Meet-Pid + X-Meet-Token for room $roomId. Aborts 401 on mismatch.
 * Polling/signalling endpoints use this instead of cookies (no CSRF needed, no session lock).
 */
function participant_auth(int $roomId): array
{
    $pid = (int)($_SERVER['HTTP_X_MEET_PID'] ?? 0);
    $token = (string)($_SERVER['HTTP_X_MEET_TOKEN'] ?? '');
    if ($pid <= 0 || $token === '') {
        json_out(['error' => 'Missing participant credentials'], 401);
    }
    $p = q('SELECT * FROM meet_participants WHERE id = ? AND room_id = ?', [$pid, $roomId])->fetch();
    if (!$p || !hash_equals($p['token_hash'], hash('sha256', $token))) {
        json_out(['error' => 'Invalid participant credentials'], 401);
    }
    // Observer tokens remain usable only while the linked account is a super admin.
    // Recheck without opening a session, including on every poll and signal request.
    if ($p['role'] === 'observer' && !q('SELECT is_super_admin FROM users WHERE id = ?', [$p['user_id']])->fetchColumn()) {
        require_once APP_ROOT . '/api/_common.php';
        q("UPDATE meet_participants SET status = 'left', " . meet_close_sql(meet_seen_end_sql()) . ' WHERE id = ?', [$pid]);
        json_out(['error' => 'observer_access_revoked'], 403);
    }
    return $p;
}

/** ICE servers for RTCPeerConnection, from config. */
function ice_servers(string $identity = ''): array
{
    if (config('cloudflare_turn_config')) {
        require_once __DIR__ . '/turn.php';
        return cloudflare_ice_servers($identity)['ice_servers'];
    }
    return config('ice_servers') ?: [['urls' => ['stun:stun.cloudflare.com:3478']]];
}

// Google sign-in (app/google_oauth.php, uses vendor/firebase/php-jwt) and profile photos (app/avatar.php).
require_once __DIR__ . '/google_oauth.php';
require_once __DIR__ . '/avatar.php';
