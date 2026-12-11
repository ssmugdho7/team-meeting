<?php
declare(strict_types=1);

// GET|POST /login — sign in with an account from the `users` table.
$rawNext = $_GET['next'] ?? $_POST['next'] ?? null;
$rawNext = is_string($rawNext) ? $rawNext : null;
$next = safe_next($rawNext);

if (current_user()) {
    redirect($next);
}

const LOGIN_MAX_FAILS_EMAIL = 5;
const LOGIN_MAX_FAILS_IP = 20;
const LOGIN_WINDOW_SEC = 600;

$email = '';
$error = null;

if ($method === 'POST') {
    $email = strtolower(trim((string)(is_string($_POST['email'] ?? null) ? $_POST['email'] : '')));
    $password = (string)(is_string($_POST['password'] ?? null) ? $_POST['password'] : '');
    $ip = substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
    $emailKey = substr($email, 0, 190);

    // DB-backed throttle (per email and per IP, 10 min window).
    $since = 'UTC_TIMESTAMP() - INTERVAL ' . LOGIN_WINDOW_SEC . ' SECOND';
    $byEmail = (int)q("SELECT COUNT(*) FROM login_attempts WHERE email = ? AND created_at > $since", [$emailKey])->fetchColumn();
    $byIp = (int)q("SELECT COUNT(*) FROM login_attempts WHERE ip = ? AND created_at > $since", [$ip])->fetchColumn();

    if ($byEmail >= LOGIN_MAX_FAILS_EMAIL || $byIp >= LOGIN_MAX_FAILS_IP) {
        $error = 'Too many failed attempts. Please wait a few minutes and try again.';
    } else {
        $user = $email !== '' ? q('SELECT id, password_hash FROM users WHERE email = ?', [$email])->fetch() : false;
        if ($user && password_verify($password, $user['password_hash'])) {
            if (password_needs_rehash($user['password_hash'], PASSWORD_DEFAULT)) {
                q('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), $user['id']]);
            }
            q('DELETE FROM login_attempts WHERE email = ?', [$emailKey]);
            login_user((int)$user['id']);
            redirect($next);
        }
        q('INSERT INTO login_attempts (email, ip, created_at) VALUES (?, ?, UTC_TIMESTAMP())', [$emailKey, $ip]);
        $error = ($byEmail + 1 >= LOGIN_MAX_FAILS_EMAIL || $byIp + 1 >= LOGIN_MAX_FAILS_IP)
            ? 'Too many failed attempts. Please wait a few minutes and try again.'
            : 'Invalid email or password.';
    }
}

$nextQs = $rawNext !== null && $next === $rawNext ? '?next=' . rawurlencode($next) : '';

csrf_token(); // start the session before any output (layout prints the token mid-page)
layout_start('Sign in', ['head' => '<link rel="stylesheet" href="' . e(asset('/assets/home.css')) . '"><link rel="stylesheet" href="' . e(asset('/assets/doodle.css')) . '">']);
?>
<div class="auth-page">
<div class="card narrow auth-card">
  <?php readfile(APP_ROOT . '/assets/doodle-mini.svg'); ?>
  <h1>Sign in</h1>
  <p class="muted">Sign in to host meetings. Joining a meeting needs no account.</p>
  <?php if ($error): ?><div class="flash flash-error" role="alert"><?= e($error) ?></div><?php endif; ?>
  <?php google_oauth_button('Continue with Google', $next); ?>
  <?php if (google_oauth_enabled()): ?><p class="muted small center auth-or">or use email</p><?php endif; ?>
  <form method="post" action="<?= e(url('/login' . $nextQs)) ?>">
    <?= csrf_field() ?>
    <?php if ($nextQs !== ''): ?><input type="hidden" name="next" value="<?= e($next) ?>"><?php endif; ?>
    <label for="email">Email</label>
    <input type="email" id="email" name="email" value="<?= e($email) ?>" required autocomplete="email" autofocus>
    <label for="password">Password</label>
    <input type="password" id="password" name="password" required autocomplete="current-password">
    <p><button class="btn btn-primary btn-block" type="submit">Sign in</button></p>
  </form>
  <p class="muted small auth-foot">No account yet? <a href="<?= e(url('/register' . $nextQs)) ?>">Create one</a></p>
</div>
</div>
<?php
layout_end();
