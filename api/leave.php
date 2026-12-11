<?php
declare(strict_types=1);

// POST /api/meetings/{code}/leave — participant-token auth.
require_once __DIR__ . '/_common.php';

$room = meet_room($params['code'] ?? '');
// navigator.sendBeacon() cannot set headers: accept {pid, token} in the body as a fallback.
if (empty($_SERVER['HTTP_X_MEET_PID'])) {
    $b = json_body();
    $_SERVER['HTTP_X_MEET_PID'] = (string)(int)($b['pid'] ?? 0);
    $_SERVER['HTTP_X_MEET_TOKEN'] = is_string($b['token'] ?? null) ? $b['token'] : '';
}
$me = participant_auth((int)$room['id']);
if (in_array($me['status'], ['joined', 'waiting'], true)) {
    q("UPDATE meet_participants SET status = 'left', last_seen = UTC_TIMESTAMP(), " . meet_close_sql() . ' WHERE id = ?',
        [(int)$me['id']]);
}
json_out(['ok' => true]);
