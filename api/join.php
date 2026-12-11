<?php
declare(strict_types=1);

// POST /api/meetings/{code}/join — session optional (CSRF checked by the router via X-CSRF-Token).
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/../app/ai.php'; // meet_notetaker_state()

$room = meeting_by_code($params['code'] ?? '');
if (!$room) {
    json_out(['error' => 'not_found'], 404);
}
if ($room['ended_at'] !== null) {
    json_out(['error' => 'ended'], 410);
}
$roomId = (int)$room['id'];

// Housekeeping (cheap, bounded).
q('DELETE FROM meet_signals WHERE created_at < UTC_TIMESTAMP() - INTERVAL 6 HOUR LIMIT 2000');

$user = current_user();
$body = json_body();
$observer = ($body['observer'] ?? false) === true;
if (isset($body['observer']) && !is_bool($body['observer'])) {
    json_out(['error' => 'bad_observer'], 400);
}
if ($observer && (!$user || empty($user['is_super_admin']))) {
    json_out(['error' => 'super_admin_only'], 403);
}
if ($observer && !empty($room['is_private'])) {
    json_out(['error' => 'private_meeting'], 403);
}
if ($user) {
    $name = (string)$user['name'];
} else {
    $name = trim(preg_replace('/\s+/u', ' ', (string)(is_string($body['name'] ?? null) ? $body['name'] : '')) ?? '');
    if ($name === '' || mb_strlen($name) > 80) {
        json_out(['error' => 'name_required', 'message' => 'Enter a name (1–80 characters).'], 400);
    }
}
$name = $observer ? 'Admin' : mb_substr($name, 0, 80);
$isHost = !$observer && $user && (int)$user['id'] === (int)$room['host_user_id'];
$max = (int)config('max_participants');

// Fetch before changing attendance: provider failure must not strand a participant without their token.
$token = random_token(40);
try {
    $iceServers = ice_servers($token);
} catch (Throwable $ex) {
    error_log('[smartmeet] ' . $ex->getMessage());
    json_out(['error' => 'relay_unavailable', 'message' => 'The call connection service is temporarily unavailable. Please try again.'], 503);
}
$pdo = db();
$pdo->beginTransaction();
try {
    // Serialise joins per room (capacity check + insert).
    $locked = q('SELECT knock, ended_at, notetaker_on, notetaker_since, notetaker_by FROM meet_rooms WHERE id = ? FOR UPDATE', [$roomId])->fetch();
    if ($locked['ended_at'] !== null) {
        $pdo->rollBack();
        json_out(['error' => 'ended'], 410);
    }
    if ($user) {
        // A signed-in user re-joining replaces their previous row.
        q("UPDATE meet_participants SET status = 'left', " . meet_close_sql('last_seen') . "
            WHERE room_id = ? AND user_id = ? AND status IN ('joined','waiting')",
            [$roomId, (int)$user['id']]);
    }
    if (meet_active_count($roomId) >= $max) {
        $pdo->rollBack();
        json_out(['error' => 'full'], 409);
    }
    $status = ($observer || $isHost || !(int)$locked['knock']) ? 'joined' : 'waiting';
    $role = $observer ? 'observer' : ($isHost ? 'host' : 'guest');
    $inCall = $status === 'joined' ? 'UTC_TIMESTAMP()' : 'NULL'; // analytics: attendance + mic/cam accumulator start
    q("INSERT INTO meet_participants (room_id, user_id, name, token_hash, role, status, state, joined_at, last_seen,
           admitted_at, state_changed_at, device)
       VALUES (?, ?, ?, ?, ?, ?, '{}', UTC_TIMESTAMP(), UTC_TIMESTAMP(), $inCall, $inCall, ?)",
        [$roomId, $user ? (int)$user['id'] : null, $name, hash('sha256', $token), $role, $status,
            meet_device($_SERVER['HTTP_USER_AGENT'] ?? '')]);
    $pid = (int)$pdo->lastInsertId();

    if ($status === 'waiting') {
        $hosts = q("SELECT id FROM meet_participants WHERE room_id = ? AND role = 'host' AND status = 'joined'
            AND last_seen >= UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC . " SECOND", [$roomId])->fetchAll(PDO::FETCH_COLUMN);
        foreach ($hosts as $hid) {
            meet_insert_signal($roomId, $pid, (int)$hid, 'knock', meet_b64(['pid' => $pid, 'name' => $name]));
        }
    }
    $pdo->commit();
} catch (Throwable $ex) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $ex;
}

$chat = [];
if ($status === 'joined') {
    $rows = q("SELECT s.id, s.from_pid, s.to_pid, s.type, s.data, s.created_at, p.name
        FROM meet_signals s LEFT JOIN meet_participants p ON p.id = s.from_pid
        WHERE s.room_id = ? AND s.type = 'chat' AND s.to_pid IS NULL ORDER BY s.id DESC LIMIT 100", [$roomId])->fetchAll();
    $chat = array_map('meet_signal_out', array_reverse($rows));
}
$since = (int)q('SELECT COALESCE(MAX(id), 0) FROM meet_signals WHERE room_id = ?', [$roomId])->fetchColumn();

json_out([
    'pid' => $pid,
    'token' => $token,
    'role' => $role,
    'status' => $status,
    'name' => $name,
    'ice_servers' => $iceServers,
    'max_participants' => $max,
    'title' => $room['title'],
    'host_name' => $room['host_name'],
    'chat' => $chat,
    'since' => $since,
    'notetaker' => meet_notetaker_state($locked), // {on, since (epoch ms | null), by}
]);
