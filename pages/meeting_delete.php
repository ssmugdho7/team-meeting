<?php
declare(strict_types=1);

$user = require_login();
$room = meeting_by_code($params['code']);
if (!$room || (int)$room['host_user_id'] !== (int)$user['id']) {
    abort(404, 'Meeting not found.');
}
q('UPDATE meet_rooms SET deleted_at = UTC_TIMESTAMP(), ended_at = COALESCE(ended_at, UTC_TIMESTAMP()) WHERE id = ?', [(int)$room['id']]);
flash('Meeting deleted.', 'success');
redirect('/');
