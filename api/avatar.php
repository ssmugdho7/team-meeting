<?php
declare(strict_types=1);

// POST /api/avatar         multipart `photo` → {avatar: url} | 4xx {error}
// POST /api/avatar/remove  → {avatar: null}
// Signed-in session + X-CSRF-Token (checked by the router). Always acts on the signed-in user only.
$user = require_login();
$uid = (int)$user['id'];

if (!empty($params['remove'])) {
    avatar_delete($uid);
    json_out(['avatar' => null]);
}

if (!isset($_FILES['photo']) && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
    json_out(['error' => avatar_too_large()], 413); // body exceeded post_max_size
}
$err = avatar_save($uid, is_array($_FILES['photo'] ?? null) ? $_FILES['photo'] : []);
if ($err !== '') {
    $code = match (true) {
        $err === avatar_too_large() => 413,
        str_contains($err, 'not available'), str_starts_with($err, 'Could not save') => 500,
        default => 422,
    };
    json_out(['error' => $err], $code);
}
$v = (int)q('SELECT avatar_version FROM users WHERE id = ?', [$uid])->fetchColumn();
json_out(['avatar' => avatar_url($uid, $v)]);
