<?php
declare(strict_types=1);

// GET /api/meetings/{code}/transcript?after=<id> → {lines:[{id,pid,name,text,ts,dur,src}], last_id, more}
// Access: participant token headers (any joined participant, observers included) or a signed-in participant/host.
// Everything else → 403. At most MEET_TRANSCRIPT_PAGE lines per call, ordered by id. ts = epoch ms, dur = ms.
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/../app/ai.php';

$room = meet_room($params['code'] ?? '');
$roomId = (int)$room['id'];
meet_transcript_access($room);

$after = max(0, (int)($_GET['after'] ?? 0));
$rows = q('SELECT id, participant_id, speaker_name, text, ts_ms, dur_ms, src FROM meet_transcript
    WHERE room_id = ? AND id > ? ORDER BY id LIMIT ' . (MEET_TRANSCRIPT_PAGE + 1), [$roomId, $after])->fetchAll();

$more = count($rows) > MEET_TRANSCRIPT_PAGE;
$rows = array_slice($rows, 0, MEET_TRANSCRIPT_PAGE);
$lines = array_map(static fn(array $r): array => [
    'id' => (int)$r['id'],
    'pid' => (int)$r['participant_id'],
    'name' => $r['speaker_name'],
    'text' => $r['text'],
    'ts' => (int)$r['ts_ms'],
    'dur' => (int)$r['dur_ms'],
    'src' => $r['src'],
], $rows);

json_out([
    'lines' => $lines,
    'last_id' => $lines ? $lines[count($lines) - 1]['id'] : $after,
    'more' => $more,
]);
