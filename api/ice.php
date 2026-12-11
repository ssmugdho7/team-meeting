<?php
declare(strict_types=1);
require_once __DIR__ . '/_common.php';
$room = meet_room($params['code'] ?? '');
$me = participant_auth((int)$room['id']);
if ($room['ended_at'] !== null || $me['status'] !== 'joined') {
    json_out(['error' => 'not_in_call'], 403);
}
try {
    $servers = ice_servers((string)$_SERVER['HTTP_X_MEET_TOKEN']);
    json_out(['ice_servers' => $servers]);
} catch (Throwable $ex) {
    error_log('[smartmeet] ' . $ex->getMessage());
    json_out(['error' => 'relay_unavailable'], 503);
}
