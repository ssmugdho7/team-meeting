<?php
declare(strict_types=1);

// GET|POST /register — create an account in the `users` table.
$rawNext = $_GET['next'] ?? $_POST['next'] ?? null;
$rawNext = is_string($rawNext) ? $rawNext : null;
$next = safe_next($rawNext);

if (current_user()) {
    redirect($next);
}

$str = fn(string $k): string => is_string($_POST[$k] ?? null) ? $_POST[$k] : '';
$name = '';
$email = '';
$errors = [];

if ($method === 'POST') {
    $name = trim(preg_replace('/\s+/u', ' ', $str('name')) ?? '');
    $email = strtolower(trim($str('email')));
    $password = $str('password');
    $confirm = $str('confirm');

    if ($name === '' || mb_strlen($name) > 100) {
        $errors['name'] = 'Enter your name (up to 100 characters).';
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 190) {
        $errors['email'] = 'Enter a valid email address.';
    }
    if (strlen($password) < 8) {
        $errors['password'] = 'Password must be at least 8 characters.';
    } elseif (strlen($password) > 1024) {
        $errors['password'] = 'Password is too long.';
    }
    if ($password !== $confirm) {
        $errors['confirm'] = 'Passwords do not match.';
    }
    if (!$errors && q('SELECT 1 FROM users WHERE email = ?', [$email])->fetchColumn()) {
        $errors['email'] = 'An account with this email already exists. Sign in instead.';
    }
    if (!$errors) {
        try {
            q('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', [$name, $email, password_hash($password, PASSWORD_DEFAULT)]);
        } catch (PDOException $ex) {
            if (($ex->errorInfo[1] ?? 0) !== 1062) {
                throw $ex;
            }
            $errors['email'] = 'An account with this email already exists. Sign in instead.';
        }
        if (!$errors) {
            login_user((int)db()->lastInsertId());
            flash('Welcome!', 'success');
            redirect($next);
        }
    }
}

$nextQs = $rawNext !== null && $next === $rawNext ? '?next=' . rawurlencode($next) : '';
$err = fn(string $k): string => isset($errors[$k]) ? '<div class="field-error" id="' . $k . '-err">' . e($errors[$k]) . '</div>' : '';
$aria = fn(string $k): string => isset($errors[$k]) ? ' aria-invalid="true" aria-describedby="' . $k . '-err"' : '';

csrf_token(); // start the session before any output (layout prints the token mid-page)
layout_start('Create account', ['head' => '<link rel="stylesheet" href="' . e(asset('/assets/home.css')) . '"><link rel="stylesheet" href="' . e(asset('/assets/doodle.css')) . '">']);
?>
<div class="auth-page">
<div class="card narrow auth-card">
  <?php readfile(APP_ROOT . '/assets/doodle-mini.svg'); ?>
  <h1>Create account</h1>
  <p class="muted">Create an account to host meetings. Joining a meeting needs no account.</p>
  <?php google_oauth_button('Continue with Google', $next); ?>
  <?php if (google_oauth_enabled()): ?><p class="muted small center auth-or">or use email</p><?php endif; ?>
  <form method="post" action="<?= e(url('/register' . $nextQs)) ?>" novalidate>
    <?= csrf_field() ?>
    <?php if ($nextQs !== ''): ?><input type="hidden" name="next" value="<?= e($next) ?>"><?php endif; ?>
    <label for="name">Name</label>
    <input type="text" id="name" name="name" value="<?= e($name) ?>" required maxlength="100" autocomplete="name" autofocus<?= $aria('name') ?>>
    <?= $err('name') ?>
    <label for="email">Email</label>
    <input type="email" id="email" name="email" value="<?= e($email) ?>" required maxlength="190" autocomplete="email"<?= $aria('email') ?>>
    <?= $err('email') ?>
    <label for="password">Password</label>
    <input type="password" id="password" name="password" required minlength="8" autocomplete="new-password"<?= $aria('password') ?>>
    <?= $err('password') ?>
    <label for="confirm">Confirm password</label>
    <input type="password" id="confirm" name="confirm" required minlength="8" autocomplete="new-password"<?= $aria('confirm') ?>>
    <?= $err('confirm') ?>
    <p><button class="btn btn-primary btn-block" type="submit">Create account</button></p>
  </form>
  <p class="muted small auth-foot">Already have an account? <a href="<?= e(url('/login' . $nextQs)) ?>">Sign in</a></p>
</div>
</div>
<?php
layout_end();
