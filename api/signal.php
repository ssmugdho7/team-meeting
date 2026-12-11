<?php
declare(strict_types=1);

// POST /api/meetings/{code}/signal  {to, type, data} — participant-token auth (status joined; host-only types checked).
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/../app/ai.php';

$room = meet_room($params['code'] ?? '');
$roomId = (int)$room['id'];
$me = participant_auth($roomId);
$pid = (int)$me['id'];

if ($me['status'] !== 'joined') {
    json_out(['error' => 'not_joined', 'status' => $me['status']], 403);
}
if ($room['ended_at'] !== null) {
    json_out(['error' => 'ended'], 410);
}

$b = json_body();
$type = is_string($b['type'] ?? null) ? $b['type'] : '';
$data = $b['data'] ?? '';
$data = is_string($data) ? $data : '';
$to = isset($b['to']) && $b['to'] !== null && $b['to'] !== '' ? (int)$b['to'] : null;

const PEER_TYPES = ['offer', 'answer', 'ice'];
const BROADCAST_TYPES = ['chat', 'reaction', 'state', 'hello', 'caption'];
// Server-only types (never accepted from clients): knock, admitted, denied, removed, notetaker.
const HOST_TYPES = ['admit', 'deny', 'remove', 'mute', 'lock', 'end'];
$chatTo = null; // private chat recipient (only 'chat' may target a participant among the broadcast types)
$captionFor = null; // caption listener fallback: the participant row whose audio was transcribed (null = own line)

if (!in_array($type, array_merge(PEER_TYPES, BROADCAST_TYPES, HOST_TYPES), true)) {
    json_out(['error' => 'bad_type'], 400);
}
if (strlen($data) > MEET_MAX_DATA) {
    json_out(['error' => 'too_large'], 413);
}
if (in_array($type, HOST_TYPES, true) && $me['role'] !== 'host') {
    json_out(['error' => 'host_only'], 403);
}
if ($me['role'] === 'observer' && in_array($type, ['offer', 'answer'], true) && !meet_observer_sdp($data, $type)) {
    json_out(['error' => 'observer_receive_only'], 403);
}

// Best-effort rate limit: ≤ 20 signals/s (checked over the last ~2 s of this room's recent signals).
$recent = (int)q('SELECT COUNT(*) FROM (SELECT from_pid, created_at FROM meet_signals WHERE room_id = ? ORDER BY id DESC LIMIT 200) t
    WHERE t.from_pid = ? AND t.created_at >= UTC_TIMESTAMP() - INTERVAL 1 SECOND', [$roomId, $pid])->fetchColumn();
if ($recent >= 40) {
    json_out(['error' => 'rate_limited'], 429);
}

// Keep this participant alive.
q('UPDATE meet_participants SET last_seen = UTC_TIMESTAMP() WHERE id = ?', [$pid]);

/** Target participant (same room, not me) for host commands. */
function meet_target(int $roomId, int $pid, ?array $payload): array
{
    $tid = (int)($payload['pid'] ?? 0);
    if ($tid <= 0 || $tid === $pid) {
        json_out(['error' => 'bad_target'], 400);
    }
    $t = q('SELECT id, status, role FROM meet_participants WHERE id = ? AND room_id = ?', [$tid, $roomId])->fetch();
    if (!$t) {
        json_out(['error' => 'bad_target'], 404);
    }
    return $t;
}

if (in_array($type, PEER_TYPES, true)) {
    if ($to === null || $to === $pid) {
        json_out(['error' => 'to_required'], 400);
    }
    $ok = q("SELECT 1 FROM meet_participants WHERE id = ? AND room_id = ? AND status = 'joined'", [$to, $roomId])->fetchColumn();
    if (!$ok) {
        json_out(['error' => 'bad_target'], 404);
    }
    $id = meet_insert_signal($roomId, $pid, $to, $type, $data);
    json_out(['ok' => true, 'id' => $id]);
}

if (in_array($type, BROADCAST_TYPES, true)) {
    $payload = $data === '' ? [] : meet_decode($data);
    if ($type !== 'hello' && $payload === null) {
        json_out(['error' => 'bad_data'], 400);
    }
    if ($type === 'chat') {
        $text = $payload['text'] ?? null;
        if (!is_string($text) || trim($text) === '' || mb_strlen($text) > MEET_MAX_CHAT) {
            json_out(['error' => 'bad_chat'], 400);
        }
        // Optional private recipient: another participant of this room who is currently in the call.
        // Stored with to_pid so poll.php only delivers it to that person (the sender echoes it locally);
        // join.php's history only returns to_pid IS NULL chats, so it never leaks into anyone's history.
        $rawTo = $b['to'] ?? null;
        if ($rawTo !== null && $rawTo !== '') {
            if (!(is_int($rawTo) || (is_string($rawTo) && ctype_digit($rawTo)))) {
                json_out(['error' => 'bad_target'], 400);
            }
            $chatTo = (int)$rawTo;
            if ($chatTo <= 0 || $chatTo === $pid) {
                json_out(['error' => 'bad_target'], 400);
            }
            $ok = q("SELECT 1 FROM meet_participants WHERE id = ? AND room_id = ? AND status = 'joined'", [$chatTo, $roomId])->fetchColumn();
            if (!$ok) {
                json_out(['error' => 'bad_target'], 404);
            }
        }
    } elseif ($type === 'caption') {
        // Final transcript line of the sender's own mic: {id, text, final, lang, ts, dur} (stored in the transcript while the notetaker is on).
        $ok = is_string($payload['id'] ?? null) && $payload['id'] !== '' && strlen($payload['id']) <= 64
            && is_string($payload['text'] ?? null) && mb_strlen($payload['text']) <= 500
            && is_bool($payload['final'] ?? null)
            && is_string($payload['lang'] ?? null) && strlen($payload['lang']) <= 16
            && is_int($payload['ts'] ?? null) && $payload['ts'] > 0
            && is_int($payload['dur'] ?? null) && $payload['dur'] >= 0;
        if (!$ok) {
            json_out(['error' => 'bad_caption'], 400);
        }
        // Listener fallback: `for` (top level, or inside the payload) = the participant whose remote audio this
        // listener transcribed. Must be a participant of this room who is not an observer.
        $rawFor = $b['for'] ?? ($payload['for'] ?? null);
        if ($rawFor !== null && $rawFor !== '') {
            if (!(is_int($rawFor) || (is_string($rawFor) && ctype_digit($rawFor)))) {
                json_out(['error' => 'bad_caption'], 400);
            }
            $forId = (int)$rawFor;
            if ($forId !== $pid) { // naming yourself is just an own line
                $forRow = $forId > 0
                    ? q('SELECT id, name, role FROM meet_participants WHERE id = ? AND room_id = ?', [$forId, $roomId])->fetch()
                    : false;
                if (!$forRow || $forRow['role'] === 'observer') {
                    json_out(['error' => 'bad_caption'], 400);
                }
                $captionFor = $forRow;
            }
        }
    } elseif ($type === 'state') {
        $allowed = ['mic', 'cam', 'hand', 'screen'];
        if (array_is_list($payload) && $payload !== []) {
            json_out(['error' => 'bad_state'], 400);
        }
        foreach ($payload as $k => $v) {
            if (!in_array($k, $allowed, true) || !is_bool($v)) {
                json_out(['error' => 'bad_state'], 400);
            }
        }
        if ($me['role'] === 'observer' && (!empty($payload['mic']) || !empty($payload['cam']) || !empty($payload['screen']))) {
            json_out(['error' => 'observer_receive_only'], 403);
        }
        $old = meet_state($me['state']);
        $state = array_merge($old, $payload);
        // Analytics: bank the time mic/cam/screen were on since the last change, count hand raises (false → true).
        $since = 'COALESCE(GREATEST(0, TIMESTAMPDIFF(SECOND, state_changed_at, UTC_TIMESTAMP())), 0)';
        q("UPDATE meet_participants SET state = ?,
            mic_on_sec = mic_on_sec + IF(?, $since, 0), cam_on_sec = cam_on_sec + IF(?, $since, 0),
            screen_on_sec = screen_on_sec + IF(?, $since, 0), hand_count = hand_count + ?,
            state_changed_at = IF(left_at IS NULL, UTC_TIMESTAMP(), NULL) WHERE id = ?",
            [json_encode($state), (int)$old['mic'], (int)$old['cam'], (int)$old['screen'],
                (!$old['hand'] && $state['hand']) ? 1 : 0, $pid]);
    } elseif ($type === 'reaction') {
        q('UPDATE meet_participants SET reaction_count = reaction_count + 1 WHERE id = ?', [$pid]);
    }
    if ($type === 'chat') {
        q('UPDATE meet_participants SET chat_count = chat_count + 1 WHERE id = ?', [$pid]);
    } elseif ($type === 'caption' && $payload['final']) {
        q('UPDATE meet_participants SET caption_count = caption_count + 1 WHERE id = ?', [$pid]);
        // Transcript: store the final line while the room's notetaker is on (api/notetaker.php; off by default).
        // A storage failure is logged and never fails the relayed caption.
        try {
            if ((int)q('SELECT notetaker_on FROM meet_rooms WHERE id = ?', [$roomId])->fetchColumn() === 1) {
                meet_transcript_store($roomId, $me, $payload, $captionFor);
            }
        } catch (Throwable $ex) {
            error_log('[smartmeet] transcript store failed: ' . $ex->getMessage());
        }
    }
    $id = meet_insert_signal($roomId, $pid, $type === 'chat' ? $chatTo : null, $type, $data);
    json_out(['ok' => true, 'id' => $id]);
}

// ---- Host-only commands: apply the effect, then store the signal. ----
$payload = $data === '' ? [] : meet_decode($data);
if ($payload === null) {
    json_out(['error' => 'bad_data'], 400);
}

switch ($type) {
    case 'admit':
    case 'deny':
        $t = meet_target($roomId, $pid, $payload);
        if ($t['status'] !== 'waiting') {
            json_out(['error' => 'not_waiting', 'status' => $t['status']], 409);
        }
        if ($type === 'admit') {
            $joined = (int)q("SELECT COUNT(*) FROM meet_participants WHERE room_id = ? AND status = 'joined'
                AND last_seen >= UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC . " SECOND", [$roomId])->fetchColumn();
            if ($joined >= (int)config('max_participants')) {
                json_out(['error' => 'full'], 409);
            }
        }
        $newStatus = $type === 'admit' ? 'joined' : 'denied';
        q('UPDATE meet_participants SET status = ?, admitted_at = IF(? , UTC_TIMESTAMP(), admitted_at),
            state_changed_at = IF(?, UTC_TIMESTAMP(), state_changed_at) WHERE id = ?',
            [$newStatus, $type === 'admit' ? 1 : 0, $type === 'admit' ? 1 : 0, (int)$t['id']]);
        $id = meet_insert_signal($roomId, $pid, $to, $type, $data);
        meet_insert_signal($roomId, $pid, (int)$t['id'], $type === 'admit' ? 'admitted' : 'denied', meet_b64(['pid' => (int)$t['id']]));
        json_out(['ok' => true, 'id' => $id]);

    case 'remove':
        $t = meet_target($roomId, $pid, $payload);
        if ($t['role'] === 'host') {
            json_out(['error' => 'cannot_remove_host'], 403);
        }
        q("UPDATE meet_participants SET status = 'removed', " . meet_close_sql(meet_seen_end_sql()) . ' WHERE id = ?', [(int)$t['id']]);
        $id = meet_insert_signal($roomId, $pid, $to, 'remove', $data);
        meet_insert_signal($roomId, $pid, (int)$t['id'], 'removed', meet_b64(['pid' => (int)$t['id']]));
        json_out(['ok' => true, 'id' => $id]);

    case 'mute':
        $t = meet_target($roomId, $pid, $payload);
        // Address it to the target so only they obey it.
        $id = meet_insert_signal($roomId, $pid, (int)$t['id'], 'mute', $data);
        json_out(['ok' => true, 'id' => $id]);

    case 'lock':
        if (!isset($payload['knock']) || !is_bool($payload['knock'])) {
            json_out(['error' => 'bad_data'], 400);
        }
        q('UPDATE meet_rooms SET knock = ? WHERE id = ?', [$payload['knock'] ? 1 : 0, $roomId]);
        $id = meet_insert_signal($roomId, $pid, null, 'lock', $data);
        json_out(['ok' => true, 'id' => $id]);

    case 'end':
        q('UPDATE meet_rooms SET ended_at = UTC_TIMESTAMP() WHERE id = ? AND ended_at IS NULL', [$roomId]);
        // Analytics: everyone still in the call stops attending now (vanished ones at last_seen). Status is kept so
        // clients still receive the `end` broadcast; their own leave keeps this left_at.
        q("UPDATE meet_participants SET " . meet_close_sql(meet_seen_end_sql()) . "
            WHERE room_id = ? AND status = 'joined' AND left_at IS NULL", [$roomId]);
        $id = meet_insert_signal($roomId, $pid, null, 'end', $data === '' ? meet_b64([]) : $data);
        json_out(['ok' => true, 'id' => $id]);
}
json_out(['error' => 'bad_type'], 400);
