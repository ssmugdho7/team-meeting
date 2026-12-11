<?php
declare(strict_types=1);

// GET /api/meetings/{code}/poll?since=<id> — participant-token auth. Must stay fast and never start a session.
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/../app/ai.php'; // meet_notetaker_state()

$room = meet_room($params['code'] ?? '');
$roomId = (int)$room['id'];
$me = participant_auth($roomId);
$pid = (int)$me['id'];
$since = max(0, (int)($_GET['since'] ?? 0));

$status = $me['status'];
$active = in_array($status, ['joined', 'waiting'], true);
if ($active) {
    // Seeing a poll revives a participant that was only stale (status never persisted as left).
    q('UPDATE meet_participants SET last_seen = UTC_TIMESTAMP() WHERE id = ?', [$pid]);
}

// Profile photo of signed-in participants (guests: null). Read alongside the list, never per participant.
$avatarOf = fn(array $r): ?string => $r['user_id'] !== null && $r['role'] !== 'observer' ? avatar_url((int)$r['user_id'], (int)$r['avatar_version']) : null;

$participants = [];
$myAvatar = null;
if ($status === 'joined') {
    $statusSql = meet_status_sql('p');
    $visible = $me['role'] === 'host' ? "('joined','waiting')" : "('joined')";
    $rows = q("SELECT p.id, p.name, p.role, $statusSql AS eff, p.state, p.user_id, u.avatar_version FROM meet_participants p
        LEFT JOIN users u ON u.id = p.user_id
        WHERE p.room_id = ? AND p.status IN $visible ORDER BY p.id", [$roomId])->fetchAll();
    foreach ($rows as $r) {
        if ($r['eff'] === 'left' && (int)$r['id'] !== $pid) {
            continue;
        }
        $isMe = (int)$r['id'] === $pid;
        $avatar = $avatarOf($r);
        if ($isMe) {
            $myAvatar = $avatar;
        }
        $participants[] = [
            'pid' => (int)$r['id'],
            'name' => $r['name'],
            'role' => $r['role'],
            'status' => $isMe ? $status : $r['eff'],
            'state' => meet_state($r['state']),
            'is_me' => $isMe,
            'avatar' => $avatar,
        ];
    }
} else {
    if ($me['user_id'] !== null) {
        $myAvatar = avatar_url((int)$me['user_id'], (int)q('SELECT avatar_version FROM users WHERE id = ?', [$me['user_id']])->fetchColumn());
    }
    $participants[] = ['pid' => $pid, 'name' => $me['name'], 'role' => $me['role'], 'status' => $status,
        'state' => meet_state($me['state']), 'is_me' => true, 'avatar' => $myAvatar];
}

// Joined: broadcasts from others + signals to me. Everyone else (waiting/denied/removed/left): only signals to me.
if ($status === 'joined') {
    $sql = 'SELECT s.id, s.from_pid, s.to_pid, s.type, s.data, s.created_at, p.name
        FROM meet_signals s LEFT JOIN meet_participants p ON p.id = s.from_pid
        WHERE s.room_id = ? AND s.id > ? AND (s.to_pid = ? OR (s.to_pid IS NULL AND s.from_pid <> ?))
        ORDER BY s.id LIMIT ' . MEET_SIGNAL_BATCH;
    $args = [$roomId, $since, $pid, $pid];
} else {
    $sql = 'SELECT s.id, s.from_pid, s.to_pid, s.type, s.data, s.created_at, p.name
        FROM meet_signals s LEFT JOIN meet_participants p ON p.id = s.from_pid
        WHERE s.room_id = ? AND s.id > ? AND s.to_pid = ?
        ORDER BY s.id LIMIT ' . MEET_SIGNAL_BATCH;
    $args = [$roomId, $since, $pid];
}
$signals = array_map('meet_signal_out', q($sql, $args)->fetchAll());
$newSince = $signals ? $signals[count($signals) - 1]['id'] : $since;

$nowT = microtime(true);
$started = q("SELECT MIN(joined_at) FROM meet_participants WHERE room_id = ? AND status IN ('joined','left','removed')", [$roomId])->fetchColumn();
$startedAt = $started ? str_replace(' ', 'T', (string)$started) . 'Z' : null;

json_out([
    'now' => gmdate('Y-m-d\TH:i:s', (int)$nowT) . sprintf('.%03dZ', (int)(($nowT - floor($nowT)) * 1000)),
    'me' => ['pid' => $pid, 'status' => $status, 'role' => $me['role'], 'name' => $me['name'], 'avatar' => $myAvatar],
    'room' => ['knock' => (bool)$room['knock'], 'ended' => $room['ended_at'] !== null, 'started_at' => $startedAt],
    'participants' => $participants,
    'signals' => $signals,
    'since' => $newSince,
    // Notetaker switch: {on, since (epoch ms | null), by}. Turning it on/off also arrives as a 'notetaker' signal.
    'notetaker' => meet_notetaker_state(q('SELECT notetaker_on, notetaker_since, notetaker_by FROM meet_rooms WHERE id = ?', [$roomId])->fetch()),
]);
