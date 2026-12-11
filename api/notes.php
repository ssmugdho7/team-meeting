<?php
declare(strict_types=1);

// GET|POST /api/meetings/{code}/notes — the signed-in user's private notes for one meeting.
// Session auth (CSRF enforced on POST by the router). Allowed: a signed-in user who is or was a participant of the
// room (any meet_participants row with that user_id, observers included). Each user only ever sees their own row.
// GET  → {body, updated_at}        POST {body} (JSON, or form fields body + _csrf for sendBeacon) → {ok, updated_at}
require_once __DIR__ . '/_common.php';

const MEET_NOTES_MAX = 204800; // 200 KB of UTF-8 text

$user = require_login();
$room = meet_room($params['code'] ?? '');
$roomId = (int)$room['id'];
$uid = (int)$user['id'];

if (!meet_notes_allowed($roomId, $uid)) {
    json_out(['error' => 'not_participant'], 403);
}
// Notes are addressed by the session user only. A request that names someone else's notes is refused outright
// (never silently answered with the caller's own row), so clients can't confuse the two.
$jsonBody = $method === 'POST' && !isset($_POST['body']) ? json_body() : [];
$target = $_GET['user_id'] ?? ($_POST['user_id'] ?? ($jsonBody['user_id'] ?? null));
if ($target !== null && (string)$target !== (string)$uid) {
    json_out(['error' => 'not_author'], 403);
}

if ($method === 'POST') {
    // Refuse obviously oversize uploads before reading them (JSON escaping can at most ~6× the text).
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > MEET_NOTES_MAX * 6 + 4096) {
        json_out(['error' => 'too_large', 'max' => MEET_NOTES_MAX], 413);
    }
    $body = $_POST['body'] ?? ($jsonBody['body'] ?? null);
    if (!is_string($body)) {
        json_out(['error' => 'bad_body'], 400);
    }
    if (strlen($body) > MEET_NOTES_MAX) {
        json_out(['error' => 'too_large', 'max' => MEET_NOTES_MAX], 413);
    }
    if (!mb_check_encoding($body, 'UTF-8')) {
        json_out(['error' => 'bad_encoding'], 400);
    }
    q('INSERT INTO meet_notes (room_id, user_id, body, updated_at) VALUES (?, ?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE body = VALUES(body), updated_at = UTC_TIMESTAMP()', [$roomId, $uid, $body]);
    $at = q('SELECT updated_at FROM meet_notes WHERE room_id = ? AND user_id = ?', [$roomId, $uid])->fetchColumn();
    json_out(['ok' => true, 'updated_at' => meet_iso($at ?: null), 'bytes' => strlen($body)]);
}

$row = q('SELECT body, updated_at FROM meet_notes WHERE room_id = ? AND user_id = ?', [$roomId, $uid])->fetch();
json_out(['body' => $row ? $row['body'] : '', 'updated_at' => $row ? meet_iso($row['updated_at']) : null, 'max' => MEET_NOTES_MAX]);

/** True when $uid has any participant row (any role/status, past or present) in the room. */
function meet_notes_allowed(int $roomId, int $uid): bool
{
    return (bool)q('SELECT 1 FROM meet_participants WHERE room_id = ? AND user_id = ? LIMIT 1', [$roomId, $uid])->fetchColumn();
}
