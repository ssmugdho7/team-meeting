<?php
declare(strict_types=1);

// Shared helpers for the SmartMeet JSON API (included by api/*.php; not routable: .htaccess blocks /api/*.php files).

const MEET_STALE_SEC = 20;          // participants not seen for this long count as "left"
const MEET_MAX_DATA = 65536;        // max length of the (base64) `data` field
const MEET_MAX_CHAT = 2000;         // max decoded chat text length (chars)
const MEET_SIGNAL_BATCH = 200;      // max signals returned per poll

/** Room row (id, code, title, host_user_id, knock, ended_at) or 404 JSON. Light query, no users join. */
function meet_room(string $code): array
{
    if (!valid_meeting_code($code)) {
        json_out(['error' => 'not_found'], 404);
    }
    $r = q('SELECT id, code, title, host_user_id, knock, is_private, ended_at FROM meet_rooms WHERE code = ?', [$code])->fetch();
    if (!$r) {
        json_out(['error' => 'not_found'], 404);
    }
    return $r;
}

/** SQL expression: effective status taking last_seen staleness into account (alias p). */
function meet_status_sql(string $alias = 'p'): string
{
    return "CASE WHEN $alias.status IN ('joined','waiting') AND $alias.last_seen < UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC
        . " SECOND THEN 'left' ELSE $alias.status END";
}

/** Count of active (joined + waiting, recently seen) participants in a room. */
function meet_active_count(int $roomId): int
{
    return (int)q("SELECT COUNT(*) FROM meet_participants WHERE room_id = ? AND status IN ('joined','waiting')
        AND last_seen >= UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC . " SECOND", [$roomId])->fetchColumn();
}

function meet_b64(array $payload): string
{
    return base64_encode(json_encode((object)$payload));
}

/** Decode base64 JSON `data`; returns array or null when not a JSON object/array. */
function meet_decode(string $data): ?array
{
    $raw = base64_decode($data, true);
    if ($raw === false) {
        return null;
    }
    $j = json_decode($raw, true);
    return is_array($j) ? $j : null;
}

/** Observer SDP may receive media and exchange data, but must never negotiate sending media. */
function meet_observer_sdp(string $data, string $type): bool
{
    $payload = meet_decode($data);
    if (!is_string($payload['sdp'] ?? null) || ($payload['type'] ?? null) !== $type) {
        return false;
    }
    $sessionDirection = 'sendrecv'; // RFC default when no direction is specified
    $direction = $sessionDirection;
    $media = null;
    $seenMedia = false;
    $directionSeen = false;
    foreach (preg_split('/\r\n|\n|\r/', $payload['sdp']) as $line) {
        if (str_starts_with($line, 'm=')) {
            if (in_array($media, ['audio', 'video'], true) && !in_array($direction, ['recvonly', 'inactive'], true)) {
                return false;
            }
            $media = explode(' ', substr($line, 2))[0];
            $direction = $sessionDirection;
            $seenMedia = true;
            $directionSeen = false;
        } elseif (preg_match('/^a=(sendrecv|sendonly|recvonly|inactive)$/', $line, $m)) {
            // Ambiguous duplicate attributes must not depend on how a browser resolves them.
            if ($directionSeen) {
                return false;
            }
            $directionSeen = true;
            if ($media === null) {
                $sessionDirection = $m[1];
            }
            $direction = $m[1];
        }
    }
    return $seenMedia && (!in_array($media, ['audio', 'video'], true) || in_array($direction, ['recvonly', 'inactive'], true));
}

function meet_insert_signal(int $roomId, int $from, ?int $to, string $type, string $data): int
{
    q('INSERT INTO meet_signals (room_id, from_pid, to_pid, type, data, created_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())',
        [$roomId, $from, $to, $type, $data]);
    return (int)db()->lastInsertId();
}

function meet_iso(?string $dt): ?string
{
    return $dt === null ? null : str_replace(' ', 'T', $dt) . 'Z';
}

/** Shape a meet_signals row (with optional `name`) for the API. */
function meet_signal_out(array $s): array
{
    return [
        'id' => (int)$s['id'],
        'from' => (int)$s['from_pid'],
        'to' => $s['to_pid'] === null ? null : (int)$s['to_pid'],
        'type' => $s['type'],
        'data' => $s['data'],
        'at' => meet_iso($s['created_at']),
        'name' => $s['name'] ?? null,
    ];
}

/** Normalised participant state object. */
function meet_state(?string $json): array
{
    $s = json_decode((string)$json, true);
    $out = ['mic' => false, 'cam' => false, 'hand' => false, 'screen' => false];
    if (is_array($s)) {
        foreach ($out as $k => $_) {
            if (isset($s[$k]) && is_bool($s[$k])) {
                $out[$k] = $s[$k];
            }
        }
    }
    return $out;
}

// ---------- Analytics capture (meet_participants counters, see schema.sql) ----------

/** Coarse "Browser · OS" from a User-Agent (≤ 80 chars). Never empty, so new rows are distinguishable from legacy ones. */
function meet_device(?string $ua): string
{
    $ua = (string)$ua;
    $browser = 'Other';
    foreach ([
        'Edge' => '/\bEdg(e|A|iOS)?\//', 'Opera' => '/\b(OPR|Opera)\//', 'Samsung Internet' => '/SamsungBrowser\//',
        'Firefox' => '/\b(Firefox|FxiOS)\//', 'Chrome' => '/\b(Chrome|CriOS|HeadlessChrome)\//', 'Safari' => '/Version\/[\d.]+.*Safari\//',
    ] as $name => $re) {
        if (preg_match($re, $ua)) {
            $browser = $name;
            break;
        }
    }
    $os = 'Other';
    foreach ([
        'iOS' => '/\b(iPhone|iPad|iPod)\b/', 'Android' => '/Android/', 'Windows' => '/Windows/', 'ChromeOS' => '/CrOS/',
        'macOS' => '/Mac OS X|Macintosh/', 'Linux' => '/Linux/',
    ] as $name => $re) {
        if (preg_match($re, $ua)) {
            $os = $name;
            break;
        }
    }
    return $ua === '' ? 'Unknown' : mb_substr($browser . ' · ' . $os, 0, 80);
}

/**
 * SQL SET fragment that closes a participant's attendance at $end (SQL expression): adds the open mic/cam/screen
 * time to the counters, sets left_at (first close wins) and closes the accumulator. Must be the last assignments.
 */
function meet_close_sql(string $end = 'UTC_TIMESTAMP()'): string
{
    $add = function (string $k) use ($end): string {
        return "{$k}_on_sec = {$k}_on_sec + IF(JSON_VALID(state) AND JSON_UNQUOTE(JSON_EXTRACT(state, '$.$k')) = 'true',"
            . " COALESCE(GREATEST(0, TIMESTAMPDIFF(SECOND, state_changed_at, $end)), 0), 0)";
    };
    return "left_at = COALESCE(left_at, IF(admitted_at IS NULL, NULL, $end)), " . $add('mic') . ', ' . $add('cam') . ', '
        . $add('screen') . ', state_changed_at = NULL';
}

/** SQL: "now", or last_seen for a participant who already vanished (stale) — when they really stopped attending. */
function meet_seen_end_sql(): string
{
    return 'IF(last_seen < UTC_TIMESTAMP() - INTERVAL ' . MEET_STALE_SEC . ' SECOND, last_seen, UTC_TIMESTAMP())';
}

// ---------- Analytics compute (pages/analytics.php, pages/meeting_analytics.php) ----------

function an_ts(?string $dt): ?int
{
    return $dt === null ? null : (int)strtotime($dt . ' UTC');
}

/** Merge [start, end] intervals; returns the sorted union. */
function an_union(array $iv): array
{
    usort($iv, fn($a, $b) => $a[0] <=> $b[0]);
    $out = [];
    foreach ($iv as [$s, $e]) {
        $n = count($out);
        if ($n && $s <= $out[$n - 1][1]) {
            $out[$n - 1][1] = max($out[$n - 1][1], $e);
        } else {
            $out[] = [$s, $e];
        }
    }
    return $out;
}

function an_len(array $iv): int
{
    return array_sum(array_map(fn($i) => $i[1] - $i[0], $iv));
}

/**
 * Attendance segments (one per participant row that was ever in the call), grouped by room id.
 * Open rows end at left_at, else "now" while still live, else last_seen (vanished without leave).
 */
function an_segments(array $roomIds): array
{
    if (!$roomIds) {
        return [];
    }
    $now = (int)q('SELECT UNIX_TIMESTAMP()')->fetchColumn();
    $in = implode(',', array_fill(0, count($roomIds), '?'));
    $rows = q("SELECT p.id, p.room_id, p.user_id, p.name, p.role, p.status, p.state, p.admitted_at, p.last_seen, p.left_at,
            p.device, p.chat_count, p.reaction_count, p.hand_count, p.caption_count, p.mic_on_sec, p.cam_on_sec,
            p.screen_on_sec, p.state_changed_at, r.ended_at
        FROM meet_participants p JOIN meet_rooms r ON r.id = p.room_id
        WHERE p.room_id IN ($in) AND p.admitted_at IS NOT NULL ORDER BY p.id", array_map('intval', $roomIds))->fetchAll();
    $out = [];
    foreach ($rows as $r) {
        $start = an_ts($r['admitted_at']);
        $seen = an_ts($r['last_seen']);
        $live = false;
        if ($r['left_at'] !== null) {
            $end = an_ts($r['left_at']);
        } elseif ($r['status'] === 'joined' && $r['ended_at'] === null && $seen >= $now - MEET_STALE_SEC) {
            $end = $now;
            $live = true;
        } else {
            $end = $seen;
        }
        $end = max($start, $end);
        $st = meet_state($r['state']);
        $open = $r['state_changed_at'] !== null ? max(0, $end - an_ts($r['state_changed_at'])) : 0;
        $out[(int)$r['room_id']][] = [
            'pid' => (int)$r['id'],
            'key' => $r['user_id'] !== null ? 'u' . $r['user_id'] : 'g' . mb_strtolower(trim($r['name'])),
            'user_id' => $r['user_id'] !== null ? (int)$r['user_id'] : null,
            'name' => $r['name'], 'role' => $r['role'], 'device' => (string)$r['device'],
            'start' => $start, 'end' => $end, 'live' => $live,
            'chat' => (int)$r['chat_count'], 'reaction' => (int)$r['reaction_count'], 'hand' => (int)$r['hand_count'],
            'caption' => (int)$r['caption_count'],
            'mic' => (int)$r['mic_on_sec'] + ($st['mic'] ? $open : 0),
            'cam' => (int)$r['cam_on_sec'] + ($st['cam'] ? $open : 0),
            'screen' => (int)$r['screen_on_sec'] + ($st['screen'] ? $open : 0),
        ];
    }
    return $out;
}

/** Per-meeting stats from its segments: duration, people (merged per person), peak concurrency + step series. */
function an_meeting_stats(array $segs): array
{
    $res = ['start' => null, 'end' => null, 'duration' => 0, 'people' => [], 'peak' => 0, 'series' => [], 'live' => false,
        'avg' => 0, 'median' => 0, 'chat' => 0, 'reaction' => 0, 'hand' => 0, 'caption' => 0, 'sessions' => count($segs)];
    if (!$segs) {
        return $res;
    }
    $res['start'] = min(array_column($segs, 'start'));
    $res['end'] = max(array_column($segs, 'end'));
    $res['duration'] = $res['end'] - $res['start'];
    $people = [];
    foreach ($segs as $s) {
        $k = $s['key'];
        if (!isset($people[$k])) {
            $people[$k] = ['key' => $k, 'name' => $s['name'], 'user_id' => $s['user_id'], 'role' => 'guest', 'devices' => [],
                'segs' => [], 'chat' => 0, 'reaction' => 0, 'hand' => 0, 'caption' => 0, 'mic' => 0, 'cam' => 0, 'screen' => 0,
                'live' => false];
        }
        $p = &$people[$k];
        $p['name'] = $s['name']; // latest name for the person
        if ($s['role'] === 'host') {
            $p['role'] = 'host';
        }
        if ($s['device'] !== '' && !in_array($s['device'], $p['devices'], true)) {
            $p['devices'][] = $s['device'];
        }
        $p['segs'][] = [$s['start'], $s['end']];
        $p['live'] = $p['live'] || $s['live'];
        foreach (['chat', 'reaction', 'hand', 'caption', 'mic', 'cam', 'screen'] as $c) {
            $p[$c] += $s[$c];
            if (isset($res[$c])) {
                $res[$c] += $s[$c];
            }
        }
        $res['live'] = $res['live'] || $s['live'];
        unset($p);
    }
    $events = [];
    foreach ($people as &$p) {
        $u = an_union($p['segs']);
        $p['attended'] = an_len($u);
        $p['first'] = $u[0][0];
        $p['last'] = $u[count($u) - 1][1];
        $p['pct'] = $res['duration'] > 0 ? min(100, round($p['attended'] * 100 / $res['duration'])) : 100;
        usort($p['segs'], fn($a, $b) => $a[0] <=> $b[0]);
        foreach ($u as [$s, $e]) {
            $events[] = [$s, 1];
            $events[] = [$e, -1];
        }
    }
    unset($p);
    // Ends before starts at the same second (a hand-off is not an overlap).
    usort($events, fn($a, $b) => $a[0] <=> $b[0] ?: $a[1] <=> $b[1]);
    $c = 0;
    $series = [];
    foreach ($events as [$t, $d]) {
        $c += $d;
        $res['peak'] = max($res['peak'], $c);
        $n = count($series);
        if ($n && $series[$n - 1][0] === $t) {
            $series[$n - 1][1] = $c;
        } else {
            $series[] = [$t, $c];
        }
    }
    $res['series'] = $series;
    uasort($people, fn($a, $b) => [$a['role'] !== 'host', $a['first']] <=> [$b['role'] !== 'host', $b['first']]);
    $res['people'] = array_values($people);
    $att = array_column($res['people'], 'attended');
    sort($att);
    $n = count($att);
    $res['avg'] = (int)round(array_sum($att) / $n);
    $res['median'] = (int)($n % 2 ? $att[intdiv($n, 2)] : round(($att[$n / 2 - 1] + $att[$n / 2]) / 2));
    return $res;
}

/** "1 h 05 min", "12 min", "45 s". */
function an_dur(int $sec): string
{
    if ($sec < 60) {
        return $sec . ' s';
    }
    $m = intdiv($sec + 30, 60);
    return $m >= 60 ? intdiv($m, 60) . ' h ' . sprintf('%02d', $m % 60) . ' min' : $m . ' min';
}
