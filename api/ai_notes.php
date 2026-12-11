<?php
declare(strict_types=1);

// GET|POST /api/meetings/{code}/ai-notes — same access rules as transcript.php (CSRF on POST for the session path).
// GET  → cached notes: {notes, upto_id, generated_at, engine, model, final, stale}. Never generates.
//        notes = {overview, key_points[], action_items[{task, owner, due}], decisions[], questions[], topics[{title, start_ts}]}
//        engine 'basic' = built-in extractive fallback (no AI key or the call failed); stale = lines newer than the notes.
// POST {final?: bool} → regenerates only when the throttle allows (see meet_ai_notes_refresh), returns the same shape.
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/../app/ai.php';

$room = meet_room($params['code'] ?? '');
$roomId = (int)$room['id'];
meet_transcript_access($room, $method === 'POST');

if ($method === 'POST') {
    $body = json_body();
    if (array_key_exists('final', $body) && !is_bool($body['final'])) {
        json_out(['error' => 'bad_final'], 400);
    }
    json_out(meet_ai_notes_refresh($roomId, ($body['final'] ?? false) === true));
}
json_out(meet_ai_notes_view($roomId));
