<?php
declare(strict_types=1);

// Command line only: grant (or remove) super admin on an existing account.
//   php bin/make-admin.php you@example.com
//   php bin/make-admin.php you@example.com --revoke
// The account must already exist (sign up on the site first). Needs config.php to be in place.

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/../app/bootstrap.php';

$args = array_slice($argv, 1);
$revoke = in_array('--revoke', $args, true);
$emails = array_values(array_filter($args, static fn(string $a): bool => $a !== '--revoke'));
if (count($emails) !== 1 || !filter_var($emails[0], FILTER_VALIDATE_EMAIL)) {
    fwrite(STDERR, "Usage: php bin/make-admin.php user@example.com [--revoke]\n");
    exit(2);
}

$email = strtolower(trim($emails[0]));
$user = q('SELECT id, name FROM users WHERE email = ?', [$email])->fetch();
if (!$user) {
    fwrite(STDERR, "No account uses that email. Sign up on the site first, then run this again.\n");
    exit(1);
}

q('UPDATE users SET is_super_admin = ? WHERE id = ?', [$revoke ? 0 : 1, (int)$user['id']]);
echo ($revoke ? 'Removed super admin from ' : 'Super admin granted to ') . $user['name'] . " <$email>\n";
