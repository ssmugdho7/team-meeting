<?php
declare(strict_types=1);

// POST /new — create a meeting (signed-in users only; creator becomes host).
$user = require_login();

$title = trim(preg_replace('/\s+/u', ' ', (string)(is_string($_POST['title'] ?? null) ? $_POST['title'] : '')) ?? '');
if (mb_strlen($title) > 120) {
    flash('Meeting title must be 120 characters or fewer.', 'error');
    redirect('/');
}

$private = ($_POST['private'] ?? '') === '1' ? 1 : 0;
$code = null;
for ($i = 0; $i < 10; $i++) {
    $candidate = new_meeting_code();
    try {
        q('INSERT INTO meet_rooms (code, title, host_user_id, knock, is_private, created_at) VALUES (?, ?, ?, 0, ?, UTC_TIMESTAMP())',
            [$candidate, $title, (int)$user['id'], $private]);
        $code = $candidate;
        break;
    } catch (PDOException $ex) {
        if (($ex->errorInfo[1] ?? 0) !== 1062) { // not a duplicate code
            throw $ex;
        }
    }
}
if ($code === null) {
    abort(500, 'Could not create a meeting. Please try again.');
}
redirect('/' . $code);
