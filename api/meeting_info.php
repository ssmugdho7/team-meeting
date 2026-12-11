<?php
declare(strict_types=1);

// GET /api/meetings/{code} — public meeting summary (no auth, no session).
require_once __DIR__ . '/_common.php';

$room = meeting_by_code($params['code'] ?? '');
if (!$room) {
    json_out(['error' => 'not_found'], 404);
}
$joined = (int)q("SELECT COUNT(*) FROM meet_participants WHERE room_id = ? AND status = 'joined'
    AND last_seen >= UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC . " SECOND", [(int)$room['id']])->fetchColumn();

json_out([
    'code' => $room['code'],
    'title' => $room['title'],
    'host_name' => $room['host_name'],
    'ended' => $room['ended_at'] !== null,
    'knock' => (bool)$room['knock'],
    'participants' => $joined,
    'max' => (int)config('max_participants'),
]);
