<?php
declare(strict_types=1);

// POST /api/meetings/{code}/notetaker  {on: bool} — participant-token auth (same as signal.php).
// Any joined non-observer participant may switch the room's notetaker on or off. While it is on, final captions are
// stored (signal.php). Turning it on sets notetaker_since; both directions set notetaker_by to the caller's name and
// broadcast a stored 'notetaker' signal {on, by}. A request that changes nothing returns the state, with no signal.
// Response: {ok:true, on, since (epoch ms, null while off), by}.
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/../app/ai.php';

$room = meet_room($params['code'] ?? '');
$roomId = (int)$room['id'];
$me = participant_auth($roomId);
$pid = (int)$me['id'];

if ($me['status'] !== 'joined') {
    json_out(['error' => 'not_joined', 'status' => $me['status']], 403);
}
if ($me['role'] === 'observer') {
    json_out(['error' => 'observer_cannot_toggle'], 403);
}
if ($room['ended_at'] !== null) {
    json_out(['error' => 'ended'], 410);
}
$b = json_body();
if (!is_bool($b['on'] ?? null)) {
    json_out(['error' => 'bad_on'], 400);
}
$on = $b['on'];
$by = (string)$me['name'];

// Keep this participant alive, like signal.php.
q('UPDATE meet_participants SET last_seen = UTC_TIMESTAMP() WHERE id = ?', [$pid]);

$pdo = db();
$pdo->beginTransaction();
try {
    $cur = q('SELECT notetaker_on FROM meet_rooms WHERE id = ? FOR UPDATE', [$roomId])->fetch();
    if ((int)$cur['notetaker_on'] !== ($on ? 1 : 0)) {
        q('UPDATE meet_rooms SET notetaker_on = ?, notetaker_since = IF(?, UTC_TIMESTAMP(), NULL), notetaker_by = ?
            WHERE id = ?', [$on ? 1 : 0, $on ? 1 : 0, $by, $roomId]);
        meet_insert_signal($roomId, $pid, null, 'notetaker', meet_b64(['on' => $on, 'by' => $by]));
    }
    $pdo->commit();
} catch (Throwable $ex) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    throw $ex;
}

$state = meet_notetaker_state(q('SELECT notetaker_on, notetaker_since, notetaker_by FROM meet_rooms WHERE id = ?', [$roomId])->fetch());
json_out(['ok' => true, 'on' => $state['on'], 'since' => $state['since'], 'by' => $state['by']]);
