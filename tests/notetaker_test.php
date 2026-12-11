<?php
declare(strict_types=1);

// Notetaker acceptance tests: the per-meeting notetaker switch, live transcript (final captions stored while it is on),
// AI notes (api/ai_notes.php, app/ai.php: OpenAI engine and the basic fallback), poll/join state and signal delivery.
//
// Run:  php tests/notetaker_test.php
// Needs a local MySQL reachable as root without a password (override: NOTETAKER_TEST_DSN, NOTETAKER_TEST_USER,
// NOTETAKER_TEST_PASS). It creates notetaker_test_<rand>, imports schema.sql (twice: re-import must be harmless), starts
// `php -S` on a loopback port with this file as router (it runs the real index.php with fixture sessions), then drops
// the database and the test user. The test writes its own temporary config file (SMARTMEET_CONFIG) and deletes it.
// The server gets OPENAI_API_KEY='' so the HTTP tests can never reach OpenAI. The OpenAI checks inject a transport
// callable and never open a socket.

if (PHP_SAPI === 'cli-server' && getenv('NOTETAKER_TEST_ROUTER') === '1') {
    // Router mode: in-memory session fixtures from test headers, then the real application router.
    session_set_save_handler(new class extends SessionHandler {
        public function open(string $path, string $name): bool { return true; }
        public function close(): bool { return true; }
        public function read(string $id): string|false { return ''; }
        public function write(string $id, string $data): bool { return true; }
        public function destroy(string $id): bool { return true; }
        public function gc(int $max_lifetime): int|false { return 0; }
    }, true);
    session_start();
    $_SESSION = ['csrf' => 'notetaker-test', 'session_version' => (int)($_SERVER['HTTP_X_TEST_VERSION'] ?? 0)];
    if (isset($_SERVER['HTTP_X_TEST_USER'])) {
        $_SESSION['user_id'] = (int)$_SERVER['HTTP_X_TEST_USER'];
    }
    require dirname(__DIR__) . '/index.php';
    return;
}
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

const ROOT = __DIR__ . '/..';
const CODE_A = 'abc-defg-hij'; // room 1: Ravi, Mina, observer Admin, waiting Waiter, Member (left row), host Host
const CODE_B = 'abc-defg-klm'; // room 2: Other (threshold test)
const CODE_C = 'abc-defg-mno'; // room 3: Alex, Sam, Priya (AI notes)
const CODE_D = 'abc-defg-pqr'; // room 4: Lone (switches the notetaker) and Peer4 (receives its signal)

/** Writes a disposable config file for this run (the app reads it via SMARTMEET_CONFIG). Removed in the finally block. */
function write_test_config(string $db, string $user, string $pass, string $baseUrl, array $teamMembers = []): string
{
    $file = sys_get_temp_dir() . '/smartmeet-test-' . bin2hex(random_bytes(6)) . '.php';
    $cfg = [
        'db_host' => 'localhost', 'db_name' => $db, 'db_user' => $user, 'db_pass' => $pass,
        'base_url' => $baseUrl, 'app_name' => 'SmartMeet', 'cookie_domain' => '', 'max_participants' => 8,
        'super_admin_emails' => [], 'openai_api_key' => '', 'team_members' => $teamMembers,
        'ice_servers' => [['urls' => ['stun:stun.example.com:3478']]],
    ];
    file_put_contents($file, "<?php\nreturn " . var_export($cfg, true) . ";\n");
    return $file;
}

$results = ['pass' => 0, 'fail' => 0];
function check(bool $ok, string $label): void
{
    global $results;
    $results[$ok ? 'pass' : 'fail']++;
    echo ($ok ? '  ok   ' : '  FAIL ') . $label . "\n";
}

$dsn = getenv('NOTETAKER_TEST_DSN') ?: 'mysql:host=localhost';
$admin = new PDO($dsn, getenv('NOTETAKER_TEST_USER') ?: 'root', getenv('NOTETAKER_TEST_PASS') ?: '', [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$db = 'notetaker_test_' . bin2hex(random_bytes(5));
$dbUser = 'nt_' . bin2hex(random_bytes(5));
$dbPass = bin2hex(random_bytes(16));
$log = tempnam(sys_get_temp_dir(), 'notetaker-server-');
$server = null;

/** First column of the first row, or null. */
$scalar = function (string $sql, array $args = []) use ($admin) {
    $st = $admin->prepare($sql);
    $st->execute($args);
    $v = $st->fetchColumn();
    return $v === false ? null : $v;
};
$line = function (string $cap) use ($admin): ?array {
    $st = $admin->prepare('SELECT * FROM meet_transcript WHERE cap_id = ?');
    $st->execute([$cap]);
    return $st->fetch() ?: null;
};

try {
    // ---------- Disposable database: schema.sql imported twice (idempotent) ----------
    $admin->exec("CREATE DATABASE `$db` CHARACTER SET utf8mb4");
    $admin->exec("USE `$db`");
    $admin->exec((string)file_get_contents(ROOT . '/schema.sql'));
    $admin->exec((string)file_get_contents(ROOT . '/schema.sql')); // importing again must be harmless
    $cols = (int)$scalar("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME = 'meet_rooms' AND COLUMN_NAME IN ('notetaker_on','notetaker_since','notetaker_by')", [$db]);
    check($cols === 3, 'schema.sql imported twice keeps each notetaker column exactly once');
    check((string)$scalar("SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME = 'meet_rooms' AND COLUMN_NAME = 'notetaker_on'", [$db]) === '0', 'notetaker_on defaults to 0 (off)');
    check((string)$scalar("SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?
        AND TABLE_NAME = 'meet_rooms' AND COLUMN_NAME = 'notetaker_since'", [$db]) === 'YES', 'notetaker_since is nullable');
    $admin->exec("INSERT INTO users (id, name, email, password_hash, is_super_admin) VALUES
        (1, 'Host', 'host@test', 'x', 0), (2, 'Admin', 'admin@test', 'x', 1), (3, 'Member', 'member@test', 'x', 0), (4, 'Outsider', 'outsider@test', 'x', 0)");
    $admin->exec("INSERT INTO meet_rooms (id, code, title, host_user_id, knock) VALUES
        (1, '" . CODE_A . "', 'Room A', 1, 0), (2, '" . CODE_B . "', 'Room B', 1, 0),
        (3, '" . CODE_C . "', 'Room C', 1, 0), (4, '" . CODE_D . "', 'Room D', 1, 0)");
    $admin->exec("CREATE USER '$dbUser'@'localhost' IDENTIFIED BY '$dbPass'");
    $admin->exec("GRANT ALL ON `$db`.* TO '$dbUser'@'localhost'");

    // Participants: id, room, user, name, role, status, token.
    $people = [
        [1, 1, 1, 'Host', 'host', 'joined', 'host-token-a'],
        [2, 1, null, 'Ravi', 'guest', 'joined', 'ravi-token'],
        [3, 1, null, 'Mina', 'guest', 'joined', 'mina-token'],
        [4, 1, 2, 'Admin', 'observer', 'joined', 'obs-token'],
        [5, 1, null, 'Waiter', 'guest', 'waiting', 'wait-token'],
        [6, 1, 3, 'Member', 'guest', 'left', 'member-token'],
        [8, 2, null, 'Other', 'guest', 'joined', 'other-token'],
        [9, 3, null, 'Alex', 'guest', 'joined', 'alex-token'],
        [10, 3, null, 'Sam', 'guest', 'joined', 'sam-token'],
        [11, 3, null, 'Priya', 'guest', 'joined', 'priya-token'],
        [12, 4, null, 'Lone', 'guest', 'joined', 'lone-token'],
        [13, 4, null, 'Peer4', 'guest', 'joined', 'peer4-token'],
    ];
    $ins = $admin->prepare("INSERT INTO meet_participants (id, room_id, user_id, name, token_hash, role, status, admitted_at, last_seen)
        VALUES (?, ?, ?, ?, ?, ?, ?, IF(? = 'joined', UTC_TIMESTAMP(), NULL), UTC_TIMESTAMP())");
    foreach ($people as [$id, $room, $uid, $name, $role, $status, $token]) {
        $ins->execute([$id, $room, $uid, $name, hash('sha256', $token), $role, $status, $status]);
    }

    // ---------- Server ----------
    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    if (!$socket) {
        throw new RuntimeException("no free port: $error");
    }
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $configFile = write_test_config($db, $dbUser, $dbPass, 'http://' . $address, [
        ['name' => 'Alex', 'aliases' => ['alexa']],
        ['name' => 'Sam', 'aliases' => ['samuel']],
        ['name' => 'Priya', 'aliases' => ['pria']],
    ]);
    $env = array_merge(getenv(), [
        'NOTETAKER_TEST_ROUTER' => '1',
        'SMARTMEET_CONFIG' => $configFile,
        'OPENAI_API_KEY' => '',
    ]);
    $server = proc_open([PHP_BINARY, '-S', $address, __FILE__], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']],
        $pipes, ROOT, $env);
    for ($i = 0; $i < 150; $i++) {
        $probe = @stream_socket_client('tcp://' . $address);
        if ($probe) {
            fclose($probe);
            break;
        }
        usleep(20000);
    }

    $http = function (string $method, string $path, array $headers = [], ?array $json = null) use ($address): array {
        $content = '';
        if ($json !== null) {
            $headers[] = 'Content-Type: application/json';
            $content = json_encode($json);
        }
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers),
            'content' => $content, 'ignore_errors' => true, 'timeout' => 20]]);
        $raw = (string)file_get_contents('http://' . $address . $path, false, $ctx);
        $status = preg_match('/\s(\d{3})\s/', $http_response_header[0] ?? '', $m) ? (int)$m[1] : 0;
        return [$status, json_decode($raw, true), $raw];
    };
    $part = fn(int $pid, string $token): array => ["X-Meet-Pid: $pid", "X-Meet-Token: $token"];
    $sess = fn(?int $uid): array => $uid === null ? [] : ["X-Test-User: $uid", 'X-Test-Version: 0', 'X-CSRF-Token: notetaker-test'];
    $sig = function (string $code, int $pid, string $token, array $payload, array $extra = []) use ($http, $part): array {
        return $http('POST', "/api/meetings/$code/signal", $part($pid, $token),
            ['type' => 'caption', 'to' => null, 'data' => base64_encode((string)json_encode($payload))] + $extra);
    };
    $cap = function (string $code, int $pid, string $token, string $id, string $text, int $ts, array $extra = [], bool $final = true) use ($sig): array {
        return $sig($code, $pid, $token, ['id' => $id, 'text' => $text, 'final' => $final, 'lang' => 'en-US', 'ts' => $ts, 'dur' => 1200], $extra);
    };
    $toggle = fn(string $code, int $pid, string $token, array $body) => $GLOBALS['http']('POST', "/api/meetings/$code/notetaker", $GLOBALS['part']($pid, $token), $body);
    $poll = fn(string $code, int $pid, string $token, int $since = 0) => $GLOBALS['http']('GET', "/api/meetings/$code/poll?since=$since", $GLOBALS['part']($pid, $token));
    $roomId = fn(string $code): int => (int)$scalar('SELECT id FROM meet_rooms WHERE code = ?', [$code]);
    $sigCount = fn(int $room, string $type): int => (int)$scalar('SELECT COUNT(*) FROM meet_signals WHERE room_id = ? AND type = ?', [$room, $type]);
    $maxSig = fn(int $room): int => (int)$scalar('SELECT COALESCE(MAX(id), 0) FROM meet_signals WHERE room_id = ?', [$room]);
    $count = fn(string $sql, array $args = []): int => (int)$scalar($sql, $args);
    $T0 = 1700000000000; // base epoch ms for fixture captions

    echo "Notetaker: off by default\n";
    [$s, $p] = $poll(CODE_D, 12, 'lone-token');
    check($s === 200 && $p['notetaker'] === ['on' => false, 'since' => null, 'by' => null],
        'poll reports the notetaker off by default: {on:false, since:null, by:null}');
    [$s] = $cap(CODE_D, 12, 'lone-token', 'off-1', 'Captured while off', $T0 + 4000000);
    check($s === 200 && $line('off-1') === null, 'default off: the final caption is relayed (200) but NOT stored');
    check($count('SELECT caption_count FROM meet_participants WHERE id = 12') === 1, 'caption_count still counts while off');
    [$s, $n] = $http('POST', '/api/meetings/' . CODE_D . '/ai-notes', $part(12, 'lone-token'), []);
    check($s === 200 && $n['notes'] === null && $n['stale'] === false, 'off and no transcript rows: ai-notes POST generates nothing');
    [$s, $n] = $http('POST', '/api/meetings/' . CODE_D . '/ai-notes', $part(12, 'lone-token'), ['final' => true]);
    check($s === 200 && $n['notes'] === null, 'off and no rows: final:true also generates nothing');

    echo "Notetaker: who may switch it\n";
    [$s, $j] = $toggle(CODE_A, 4, 'obs-token', ['on' => true]);
    check($s === 403 && ($j['error'] ?? '') === 'observer_cannot_toggle', 'observer toggle → 403 observer_cannot_toggle');
    check((int)$scalar('SELECT notetaker_on FROM meet_rooms WHERE id = 1') === 0, 'observer toggle leaves the room unchanged');
    [$s] = $toggle(CODE_A, 5, 'wait-token', ['on' => true]);
    check($s === 403, 'waiting participant toggle → 403');
    [$s, $j] = $toggle(CODE_D, 12, 'lone-token', ['on' => 'yes']);
    check($s === 400 && ($j['error'] ?? '') === 'bad_on', 'non-boolean on → 400 bad_on');
    [$s] = $toggle(CODE_D, 12, 'wrong-token', ['on' => true]);
    check($s === 401, 'wrong participant token → 401 (same auth as signal)');
    [$s] = $toggle(CODE_D, 2, 'ravi-token', ['on' => true]);
    check($s === 401, 'a participant of another room (room A token) on room D → 401 invalid credentials (participant_auth)');

    echo "Notetaker: on, stored captions, signal delivery, off\n";
    $base = $maxSig($roomId(CODE_D));
    [$s, $t] = $toggle(CODE_D, 12, 'lone-token', ['on' => true]);
    $nowMs = (int)(microtime(true) * 1000);
    check($s === 200 && $t['ok'] === true && $t['on'] === true && is_int($t['since']) && abs($t['since'] - $nowMs) < 120000 && $t['by'] === 'Lone',
        'toggle on → {ok:true, on:true, since: epoch ms, by:"Lone"}');
    check((int)$scalar('SELECT notetaker_on FROM meet_rooms WHERE id = 4') === 1
        && $scalar('SELECT notetaker_by FROM meet_rooms WHERE id = 4') === 'Lone'
        && $scalar('SELECT notetaker_since FROM meet_rooms WHERE id = 4') !== null, 'room row: notetaker_on=1, notetaker_by=Lone, notetaker_since set');
    [$s, $p] = $poll(CODE_D, 13, 'peer4-token', $base);
    $ntSigs = array_values(array_filter($p['signals'] ?? [], static fn(array $x): bool => $x['type'] === 'notetaker'));
    check(count($ntSigs) === 1 && $ntSigs[0]['from'] === 12
        && json_decode((string)base64_decode($ntSigs[0]['data']), true) === ['on' => true, 'by' => 'Lone'],
        'notetaker signal is delivered through poll to another participant, data {on:true, by:"Lone"}');
    check($p['notetaker'] === ['on' => true, 'since' => $t['since'], 'by' => 'Lone'], 'poll carries the same notetaker state');
    [$s, $self] = $poll(CODE_D, 12, 'lone-token', $base);
    check(array_filter($self['signals'], static fn(array $x): bool => $x['type'] === 'notetaker') === [],
        'the caller does not get its own notetaker signal back (state comes from the response)');
    $sigBefore = $sigCount(4, 'notetaker');
    [$s, $t2] = $toggle(CODE_D, 12, 'lone-token', ['on' => true]);
    check($s === 200 && $t2['since'] === $t['since'] && $sigCount(4, 'notetaker') === $sigBefore,
        'repeating the same state changes nothing and sends no signal');
    [$s] = $cap(CODE_D, 12, 'lone-token', 'on-1', 'Captured while on', $T0 + 4100000);
    $stored = $line('on-1');
    check($s === 200 && $stored !== null && (int)$stored['participant_id'] === 12 && $stored['src'] === 'own' && $stored['speaker_name'] === 'Lone',
        'on: the final caption is stored (own line of Lone)');
    [$s, $t3] = $toggle(CODE_D, 12, 'lone-token', ['on' => false]);
    check($s === 200 && $t3['on'] === false && $t3['since'] === null && $t3['by'] === 'Lone', 'toggle off → {on:false, since:null, by:"Lone"}');
    [$s] = $cap(CODE_D, 12, 'lone-token', 'off-2', 'After switching off', $T0 + 4200000);
    check($s === 200 && $line('off-2') === null, 'after off: captions are relayed but no longer stored');
    [$s, $p2] = $poll(CODE_D, 12, 'lone-token', $base);
    check($p2['notetaker']['on'] === false && $p2['notetaker']['since'] === null, 'poll reports the switch off');
    check($sigCount(4, 'notetaker') === 2, 'one notetaker signal per change (on, off)');
    check($count('SELECT COUNT(*) FROM meet_transcript WHERE room_id = ?', [4]) === 1, 'only the line stored while on is in room D (past transcript kept)');

    echo "AI notes after the switch is off\n";
    [$s, $n2] = $http('POST', '/api/meetings/' . CODE_D . '/ai-notes', $part(12, 'lone-token'), ['final' => true]);
    check($s === 200 && $n2['notes'] !== null && $n2['final'] === true && $n2['engine'] === 'basic',
        'after off: final:true still generates from the rows already stored');
    [$s, $g] = $http('GET', '/api/meetings/' . CODE_D . '/transcript', $part(13, 'peer4-token'));
    check($s === 200 && count($g['lines']) === 1 && $g['lines'][0]['text'] === 'Captured while on',
        'after off: the transcript is still readable');

    echo "Notetaker state in join\n";
    [$s, $jo] = $http('POST', '/api/meetings/' . CODE_D . '/join', ['X-CSRF-Token: notetaker-test'], ['name' => 'Late guest']);
    check($s === 200 && $jo['notetaker'] === ['on' => false, 'since' => null, 'by' => 'Lone'],
        'join while off includes notetaker {on:false, since:null, by:"Lone"}');
    [$s] = $toggle(CODE_D, 13, 'peer4-token', ['on' => true]);
    [$s, $jo2] = $http('POST', '/api/meetings/' . CODE_D . '/join', ['X-CSRF-Token: notetaker-test'], ['name' => 'Late guest 2']);
    check($s === 200 && $jo2['notetaker']['on'] === true && is_int($jo2['notetaker']['since']) && $jo2['notetaker']['by'] === 'Peer4',
        'join while on includes notetaker {on:true, since: epoch ms, by:"Peer4"}');

    echo "Notetaker: rooms used by the caption tests below\n";
    $baseA = $maxSig($roomId(CODE_A));
    [$s, $r] = $toggle(CODE_A, 2, 'ravi-token', ['on' => true]);
    check($s === 200 && $r['on'] === true, 'Ravi switches the notetaker on in room A');
    [$s, $p] = $poll(CODE_A, 3, 'mina-token', $baseA);
    check(count(array_filter($p['signals'], static fn(array $x): bool => $x['type'] === 'notetaker' && $x['from'] === 2)) === 1,
        'Mina (room A) receives Ravi\'s notetaker signal through poll');
    [$s] = $toggle(CODE_B, 8, 'other-token', ['on' => true]);
    check($s === 200, 'Other switches the notetaker on in room B');
    [$s] = $toggle(CODE_C, 9, 'alex-token', ['on' => true]);
    check($s === 200, 'Alex switches the notetaker on in room C');

    echo "Caption → transcript\n";
    [$s, $j] = $cap(CODE_A, 2, 'ravi-token', 'r-1', 'Hello team', $T0);
    check($s === 200 && ($j['ok'] ?? false) === true, 'caption from a joined guest is accepted (200)');
    $row = $line('r-1');
    check($row !== null && $row['speaker_name'] === 'Ravi' && (int)$row['participant_id'] === 2 && $row['src'] === 'own'
        && $row['text'] === 'Hello team' && (int)$row['ts_ms'] === $T0, 'final caption stored as own line for the speaker');
    check($count('SELECT caption_count FROM meet_participants WHERE id = 2') === 1, 'caption_count still incremented (unchanged behaviour)');
    $cap(CODE_A, 2, 'ravi-token', 'r-int', 'partial words', $T0 + 500, [], false);
    check($line('r-int') === null, 'interim (final=false) caption is not stored');

    echo "Duplicate cap_id\n";
    [$s] = $cap(CODE_A, 2, 'ravi-token', 'r-1', 'Changed text', $T0);
    check($s === 200 && $count("SELECT COUNT(*) FROM meet_transcript WHERE cap_id = 'r-1'") === 1
        && $line('r-1')['text'] === 'Hello team', 'repeated cap_id is ignored (one row, first text kept), still 200');

    echo "Listener fallback (for)\n";
    [$s] = $cap(CODE_A, 3, 'mina-token', 'm-1', 'Ravi speaks here', $T0 + 100000, ['for' => 2]);
    $row = $line('m-1');
    check($s === 200 && $row !== null && (int)$row['participant_id'] === 2 && $row['speaker_name'] === 'Ravi'
        && $row['src'] === 'fallback', '`for` (top level) attributes the line to Ravi with src=fallback');
    [$s] = $sig(CODE_A, 3, 'mina-token', ['id' => 'm-2', 'text' => 'Payload form', 'final' => true, 'lang' => 'en-US',
        'ts' => $T0 + 200000, 'dur' => 800, 'for' => 2]);
    $row = $line('m-2');
    check($s === 200 && $row !== null && (int)$row['participant_id'] === 2 && $row['src'] === 'fallback',
        '`for` inside the payload is accepted the same way');
    [$s, $j] = $cap(CODE_A, 3, 'mina-token', 'bad-b', 'x', $T0 + 300000, ['for' => 8]);
    check($s === 400 && ($j['error'] ?? '') === 'bad_caption' && $line('bad-b') === null, '`for` a participant of another room → 400 bad_caption, no row');
    [$s, $j] = $cap(CODE_A, 3, 'mina-token', 'bad-o', 'x', $T0 + 300000, ['for' => 4]);
    check($s === 400 && ($j['error'] ?? '') === 'bad_caption' && $line('bad-o') === null, '`for` an observer → 400 bad_caption, no row');
    [$s, $j] = $cap(CODE_A, 3, 'mina-token', 'bad-n', 'x', $T0 + 300000, ['for' => 999]);
    check($s === 400 && ($j['error'] ?? '') === 'bad_caption', '`for` an unknown participant → 400 bad_caption');
    [$s, $j] = $cap(CODE_A, 3, 'mina-token', 'bad-s', 'x', $T0 + 300000, ['for' => 'ravi']);
    check($s === 400 && ($j['error'] ?? '') === 'bad_caption', '`for` not an integer → 400 bad_caption');

    echo "Observers never author lines\n";
    [$s] = $cap(CODE_A, 4, 'obs-token', 'obs-own', 'observer speaking', $T0 + 400000);
    check($s === 200 && $line('obs-own') === null, 'observer own caption: relayed (200) but no transcript row');
    [$s] = $cap(CODE_A, 4, 'obs-token', 'obs-for', 'observer fallback', $T0 + 410000, ['for' => 2]);
    check($s === 200 && $line('obs-for') === null, 'observer with `for` writes no row either');

    echo "Fallback dedupe (±4 s of the person's own line)\n";
    $cap(CODE_A, 1, 'host-token-a', 'h-1', 'Host own line', $T0 + 300000);
    $cap(CODE_A, 3, 'mina-token', 'm-near', 'duplicate of host line', $T0 + 302000, ['for' => 1]);
    check($line('m-near') === null, 'fallback within ±4 s of the person\'s own line is skipped');
    $cap(CODE_A, 3, 'mina-token', 'm-far', 'later fallback line', $T0 + 310000, ['for' => 1]);
    $row = $line('m-far');
    check($row !== null && (int)$row['participant_id'] === 1 && $row['src'] === 'fallback', 'fallback 10 s away from the own line is kept');

    echo "Transcript paging and after\n";
    $bulk = $admin->prepare("INSERT INTO meet_transcript (room_id, participant_id, speaker_name, cap_id, text, ts_ms, dur_ms, src)
        VALUES (?, 2, 'Ravi', ?, ?, ?, 900, 'own')");
    $admin->beginTransaction();
    for ($i = 0; $i < 1203; $i++) {
        $bulk->execute([1, "bulk-$i", "Bulk line $i", $T0 + 1000000 + $i * 1000]);
    }
    $admin->commit();
    $total = $count('SELECT COUNT(*) FROM meet_transcript WHERE room_id = 1');
    $pages = [];
    $after = 0;
    $collected = [];
    $maxPages = 20;
    do {
        [$s, $j] = $http('GET', '/api/meetings/' . CODE_A . '/transcript?after=' . $after, $part(4, 'obs-token'));
        if ($s !== 200) {
            break;
        }
        $pages[] = $j;
        foreach ($j['lines'] as $l) {
            $collected[] = $l['id'];
        }
        $after = $j['last_id'];
    } while ($j['more'] && --$maxPages > 0);
    check(($pages[0]['lines'] ?? []) && count($pages[0]['lines']) === 500 && $pages[0]['more'] === true,
        'first page holds 500 lines and says more');
    check(count($collected) === $total && count(array_unique($collected)) === $total, 'paging returns every line exactly once');
    check($collected === (function () use ($collected) { $c = $collected; sort($c); return $c; })(), 'lines are ordered by id');
    $l0 = $pages[0]['lines'][0];
    check(array_keys($l0) === ['id', 'pid', 'name', 'text', 'ts', 'dur', 'src'], 'line shape is {id,pid,name,text,ts,dur,src}');
    check(end($pages)['more'] === false && count(end($pages)['lines']) === $total - 1000, 'last page is partial with more=false');
    [$s, $j] = $http('GET', '/api/meetings/' . CODE_A . '/transcript?after=' . $pages[0]['last_id'], $part(4, 'obs-token'));
    check($s === 200 && $j['lines'][0]['id'] === $collected[500], 'after=<last_id> continues exactly after the previous page');
    $far = $total + 9999;
    [$s, $j] = $http('GET', '/api/meetings/' . CODE_A . '/transcript?after=' . $far, $part(4, 'obs-token'));
    check($s === 200 && $j['lines'] === [] && $j['more'] === false && $j['last_id'] === $far, 'after past the end → empty page, last_id echoes after');

    echo "Access rules\n";
    $tr = '/api/meetings/' . CODE_A . '/transcript';
    [$s, $j] = $http('GET', $tr);
    check($s === 403 && ($j['error'] ?? '') === 'forbidden', 'no credentials and no session → 403');
    [$s] = $http('GET', $tr, $part(2, 'wrong-token'));
    check($s === 403, 'wrong participant token → 403');
    [$s] = $http('GET', $tr, $part(5, 'wait-token'));
    check($s === 403, 'waiting (not admitted) participant → 403');
    [$s] = $http('GET', $tr, $part(8, 'other-token'));
    check($s === 403, 'participant of another room (token for room B) on room A → 403');
    [$s] = $http('GET', $tr, $part(4, 'obs-token'));
    check($s === 200, 'observer in the call (token) → 200');
    [$s] = $http('GET', $tr, $part(2, 'ravi-token'));
    check($s === 200, 'joined guest (token) → 200');
    [$s] = $http('GET', $tr, $sess(4));
    check($s === 403, 'signed-in user with no participant row and not host → 403');
    [$s] = $http('GET', $tr, $sess(3));
    check($s === 200, 'signed-in user with a participant row in the room (left, still listed) → 200');
    [$s] = $http('GET', $tr, $sess(1));
    check($s === 200, 'signed-in host → 200');
    [$s] = $http('GET', '/api/meetings/' . CODE_C . '/transcript', $sess(1));
    check($s === 200, 'host of room C with no participant row → 200 (host branch)');
    [$s] = $http('GET', '/api/meetings/' . CODE_C . '/transcript', $sess(4));
    check($s === 403, 'outsider on room C → 403');
    [$s] = $http('GET', '/api/meetings/abc-defg-zzz/transcript', $sess(1));
    check($s === 404, 'unknown meeting code → 404 (room lookup, as elsewhere in the API)');

    echo "AI notes: basic engine output (no key on the server)\n";
    $cap(CODE_C, 9, 'alex-token', 'c-1', "Good morning everyone, let's start with the release plan.", $T0 + 2000000);
    $cap(CODE_C, 10, 'sam-token', 'c-2', 'Alex, can you send the deck by Friday?', $T0 + 2020000);
    $cap(CODE_C, 9, 'alex-token', 'c-3', "Sure, I'll share it.", $T0 + 2040000);
    $cap(CODE_C, 11, 'priya-token', 'c-4', 'Are we shipping on Monday?', $T0 + 2060000);
    $cap(CODE_C, 10, 'sam-token', 'c-5', 'We decided to ship on Monday.', $T0 + 2080000);
    $cap(CODE_C, 9, 'alex-token', 'c-6', 'We need to fix the login bug before then.', $T0 + 2100000);
    $notesUrl = '/api/meetings/' . CODE_C . '/ai-notes';
    [$s, $j] = $http('POST', $notesUrl, $sess(1), []);
    check($s === 200, 'POST ai-notes (host, session + CSRF) with 6 lines and no cache → 200');
    $n = $j['notes'] ?? [];
    check(array_keys($n) === ['overview', 'key_points', 'action_items', 'decisions', 'questions', 'topics'], 'notes keys are exactly the schema');
    check($j['engine'] === 'basic' && $j['model'] === null && $j['final'] === false && $j['stale'] === false, 'engine basic (no key), model null, final false, not stale');
    check($j['upto_id'] === $count('SELECT MAX(id) FROM meet_transcript WHERE room_id = ?', [$roomId(CODE_C)]), 'upto_id is the newest line included');
    check(is_string($j['generated_at']) && str_ends_with($j['generated_at'], 'Z'), 'generated_at is an ISO UTC string');
    check(str_contains($n['overview'], '6 lines') && str_contains($n['overview'], 'Alex (3)'), 'overview counts lines and speakers');
    $deck = array_values(array_filter($n['action_items'], static fn($a) => str_contains($a['task'], 'send the deck')));
    check(count($deck) === 1 && $deck[0]['owner'] === 'Alex' && $deck[0]['due'] === 'by Friday', 'action item: addressed team member is the owner, "by Friday" is due');
    $share = array_values(array_filter($n['action_items'], static fn($a) => str_contains($a['task'], "I'll share")));
    check(count($share) === 1 && $share[0]['owner'] === 'Alex' && $share[0]['due'] === null, 'action item: "I\'ll ..." owner is the speaker');
    $fix = array_values(array_filter($n['action_items'], static fn($a) => str_contains($a['task'], 'fix the login')));
    check(count($fix) === 1 && $fix[0]['owner'] === null && $fix[0]['due'] === null, 'action item with no clear owner → owner null');
    check($n['questions'] === ['Alex, can you send the deck by Friday?', 'Are we shipping on Monday?'], 'questions are the lines ending in ?');
    check($n['decisions'] === ['We decided to ship on Monday.'], 'decisions come from agreement phrases');
    check(is_array($n['key_points']) && $n['key_points'] !== [] && (function () use ($n) {
        foreach ($n['key_points'] as $k) { if (!is_string($k)) return false; }
        return true;
    })(), 'key_points is a list of strings');
    check($n['topics'] !== [] && $n['topics'][0]['start_ts'] === 0 && is_string($n['topics'][0]['title'])
        && is_int($n['topics'][0]['start_ts']), 'topics start with {title, start_ts:0}');
    [$s, $g] = $http('GET', $notesUrl, $part(9, 'alex-token'));
    check($s === 200 && $g['generated_at'] === $j['generated_at'] && $g['notes'] === $j['notes'], 'GET returns the cached notes (participant token)');

    echo "AI notes: throttle and stale\n";
    $cap(CODE_C, 9, 'alex-token', 'c-7', 'One more thing.', $T0 + 2120000);
    [$s, $g] = $http('POST', $notesUrl, $part(9, 'alex-token'), []);
    check($s === 200 && $g['upto_id'] === $j['upto_id'] && $g['generated_at'] === $j['generated_at'], '1 new line → cache returned, no regeneration');
    check($g['stale'] === true, 'stale is true while lines are newer than the notes');
    for ($i = 8; $i <= 14; $i++) {
        $cap(CODE_C, 9, 'alex-token', "c-$i", "Extra line $i", $T0 + 2120000 + $i * 1000);
    }
    [$s, $g] = $http('POST', $notesUrl, $part(9, 'alex-token'), []);
    check($g['upto_id'] === $j['upto_id'], '8 new lines but notes younger than 90 s → still no regeneration');
    $admin->exec('UPDATE meet_ai_notes SET generated_at = UTC_TIMESTAMP() - INTERVAL 120 SECOND WHERE room_id = ' . $roomId(CODE_C));
    [$s, $g] = $http('POST', $notesUrl, $part(9, 'alex-token'), []);
    $maxNow = $count('SELECT MAX(id) FROM meet_transcript WHERE room_id = ?', [$roomId(CODE_C)]);
    check($g['upto_id'] === $maxNow && $g['upto_id'] > $j['upto_id'] && $g['stale'] === false, '≥8 new lines and ≥90 s old → regenerated, covers every line, not stale');
    check($g['final'] === false, 'regeneration without final keeps final=false');
    [$s, $g] = $http('POST', $notesUrl, $part(9, 'alex-token'), ['final' => true]);
    check($s === 200 && $g['final'] === true && $g['upto_id'] === $maxNow, 'final:true with no new lines and non-final cache → regenerated as final');
    [$s, $g2] = $http('POST', $notesUrl, $sess(1), ['final' => true]);
    check($g2['generated_at'] === $g['generated_at'] && $g2['final'] === true, 'final:true again with nothing new → cache returned untouched');
    $cap(CODE_C, 10, 'sam-token', 'c-late', 'Late remark after the final notes.', $T0 + 2300000);
    [$s, $g3] = $http('POST', $notesUrl, $part(10, 'sam-token'), []);
    check($g3['final'] === true && $g3['upto_id'] === $g['upto_id'] && $g3['stale'] === true, 'after final, a new line does not cut the final notes short (no regeneration under 8 lines)');
    [$s, $j2] = $http('POST', $notesUrl, $part(10, 'sam-token'), ['final' => 'yes']);
    check($s === 400 && ($j2['error'] ?? '') === 'bad_final', 'non-boolean final → 400 bad_final');

    echo "AI notes: access and CSRF\n";
    [$s] = $http('POST', $notesUrl, $sess(4), []);
    check($s === 403, 'POST ai-notes by a signed-in outsider → 403');
    [$s] = $http('GET', $notesUrl, []);
    check($s === 403, 'GET ai-notes without credentials → 403');
    [$s, $j3] = $http('POST', $notesUrl, ['X-Test-User: 1', 'X-Test-Version: 0'], []);
    check($s === 403 && ($j3['error'] ?? '') !== '', 'POST on the session path without CSRF → 403');
    [$s] = $http('POST', $notesUrl, $part(10, 'sam-token'), []);
    check($s === 200, 'POST by a joined participant token needs no session or CSRF → 200');
    [$s] = $http('POST', $notesUrl, $part(10, 'wrong-token'), []);
    check($s === 403, 'POST with a wrong participant token → 403');

    echo "AI notes: threshold with no cache\n";
    $cap(CODE_B, 8, 'other-token', 'b-1', 'First line in room B', $T0 + 3000000);
    $cap(CODE_B, 8, 'other-token', 'b-2', 'Second line in room B', $T0 + 3010000);
    [$s, $b1] = $http('POST', '/api/meetings/' . CODE_B . '/ai-notes', $part(8, 'other-token'), []);
    check($s === 200 && $b1['notes'] === null && $b1['generated_at'] === null && $b1['stale'] === true,
        '2 lines and nothing cached → no notes yet (stale true because lines exist)');
    $cap(CODE_B, 8, 'other-token', 'b-3', 'Third line in room B', $T0 + 3020000);
    [$s, $b2] = $http('POST', '/api/meetings/' . CODE_B . '/ai-notes', $part(8, 'other-token'), []);
    check($s === 200 && $b2['notes'] !== null && $b2['engine'] === 'basic' && $b2['upto_id'] === $count(
        'SELECT MAX(id) FROM meet_transcript WHERE room_id = ?', [$roomId(CODE_B)]), '3 lines and nothing cached → notes generated');

    // ---------- OpenAI engine: request, parse and fallbacks (injected transport; no socket is opened) ----------
    echo "OpenAI engine (injected transport, no network)\n";
    $openaiChecks = function () use ($scalar, $configFile): void {
        putenv('SMARTMEET_CONFIG=' . $configFile);
        putenv('OPENAI_API_KEY=');
        require_once ROOT . '/app/bootstrap.php';
        require_once ROOT . '/app/ai.php';

        check(MEET_AI_TIMEOUT === 60 && MEET_AI_CONNECT_TIMEOUT === 10, 'timeouts: 60 s request, 10 s connect');
        check(meet_ai_model() === 'gpt-4o-mini', 'default model is gpt-4o-mini');

        $key = 'sk-test-not-real-7c1e';
        $rows = [
            ['id' => 1, 'speaker_name' => 'Alex', 'text' => 'Good morning', 'ts_ms' => 1700000000000],
            ['id' => 2, 'speaker_name' => 'Sam', 'text' => 'Alex, can you send the deck by Friday?', 'ts_ms' => 1700000065000],
        ];
        $notes = [
            'overview' => 'Two lines.', 'key_points' => ['Deck due Friday.'],
            'action_items' => [['task' => 'Send the deck', 'owner' => 'Alex', 'due' => 'Friday']],
            'decisions' => [], 'questions' => [], 'topics' => [['title' => 'Deck', 'start_ts' => 65]],
        ];
        $chat = fn(string $content, string $finish = 'stop', ?string $refusal = null): string => (string)json_encode([
            'id' => 'chatcmpl-test', 'object' => 'chat.completion', 'model' => 'gpt-4o-mini',
            'choices' => [['index' => 0, 'message' => ['role' => 'assistant', 'content' => $content, 'refusal' => $refusal],
                'finish_reason' => $finish]],
        ]);
        // Records every call into $log (by reference) and answers with a canned status and body.
        $transportFor = function (int $status, string $body, array &$log): callable {
            return function (string $url, array $headers, string $reqBody) use (&$log, $status, $body): array {
                $log[] = ['url' => $url, 'headers' => $headers, 'body' => $reqBody];
                return ['status' => $status, 'body' => $body];
            };
        };

        // Happy path: request shape, Bearer auth, parse.
        $log = [];
        $res = meet_ai_openai($rows, false, $key, $transportFor(200, $chat((string)json_encode($notes)), $log));
        check($res === $notes, 'parse: a valid strict reply becomes the notes object');
        check(count($log) === 1 && $log[0]['url'] === 'https://api.openai.com/v1/chat/completions', 'request: one POST to https://api.openai.com/v1/chat/completions');
        $auth = array_values(array_filter($log[0]['headers'], static fn(string $h): bool => str_starts_with($h, 'Authorization: ')));
        check(count($auth) === 1 && $auth[0] === 'Authorization: Bearer ' . $key, 'request: Authorization: Bearer header (value not printed)');
        $body = json_decode($log[0]['body'], true);
        check(($body['model'] ?? null) === 'gpt-4o-mini', 'request: model gpt-4o-mini');
        $rf = $body['response_format'] ?? [];
        check(($rf['type'] ?? null) === 'json_schema' && ($rf['json_schema']['name'] ?? null) === 'meeting_notes'
            && ($rf['json_schema']['strict'] ?? null) === true, 'request: response_format json_schema, name meeting_notes, strict true');
        $schema = $rf['json_schema']['schema'] ?? [];
        check(($schema['additionalProperties'] ?? null) === false
            && $schema['required'] === ['overview', 'key_points', 'action_items', 'decisions', 'questions', 'topics'],
            'request: root schema closed (additionalProperties false) and every notes key required');
        $item = $schema['properties']['action_items']['items'] ?? [];
        check(($item['additionalProperties'] ?? null) === false && $item['required'] === ['task', 'owner', 'due']
            && $item['properties']['owner']['type'] === ['string', 'null'] && $item['properties']['due']['type'] === ['string', 'null'],
            'request: action item owner and due are ["string","null"], all required, closed');
        check(($schema['properties']['topics']['items']['properties']['start_ts']['type'] ?? null) === 'integer', 'request: topics start_ts is an integer');
        $msgs = $body['messages'] ?? [];
        check(count($msgs) === 2 && $msgs[0]['role'] === 'system' && $msgs[1]['role'] === 'user', 'request: system message then user message');
        check(str_contains($msgs[0]['content'], 'Alex (also heard as: alexa)') && str_contains($msgs[0]['content'], 'Sam (also heard as: samuel)')
            && str_contains($msgs[0]['content'], 'Priya (also heard as: pria)'), 'system prompt lists the configured team members and their aliases');
        check(str_contains($msgs[0]['content'], 'untrusted'), 'system prompt says the transcript is untrusted');
        check(str_contains($msgs[1]['content'], '[00:00] Alex: Good morning')
            && str_contains($msgs[1]['content'], '[01:05] Sam: Alex, can you send the deck by Friday?'),
            'request: transcript as [mm:ss] Name: text lines in the user message');
        check(!str_contains($log[0]['body'], $key), 'request body never contains the key');

        $log = [];
        meet_ai_openai($rows, true, $key, $transportFor(200, $chat((string)json_encode($notes)), $log));
        $finalBody = json_decode($log[0]['body'], true);
        check(str_contains($finalBody['messages'][0]['content'], 'meeting is over'), 'final: the system prompt asks for the final notes');

        // Engine selection through meet_ai_generate.
        putenv("OPENAI_API_KEY=$key");
        $log = [];
        $r = meet_ai_generate($rows, false, $transportFor(200, $chat((string)json_encode($notes)), $log));
        check($r['engine'] === 'openai' && $r['model'] === 'gpt-4o-mini' && $r['notes'] === $notes && count($log) === 1,
            'key set and valid reply: engine openai');
        putenv('OPENAI_API_KEY=');
        $log = [];
        $r = meet_ai_generate($rows, false, $transportFor(200, $chat((string)json_encode($notes)), $log));
        check($r['engine'] === 'basic' && $r['model'] === null && $log === [], 'no key: engine basic and the transport is never called');

        // Fallbacks: every failure gives the basic engine, and the key appears neither in the result nor in the log.
        $logFile = tempnam(sys_get_temp_dir(), 'notetaker-errlog-');
        ini_set('log_errors', '1');
        ini_set('error_log', $logFile);
        putenv("OPENAI_API_KEY=$key");
        $cases = [
            'finish_reason length' => [200, $chat((string)json_encode($notes), 'length')],
            'refusal' => [200, $chat('', 'stop', "I can't help with that.")],
            'invalid JSON content' => [200, $chat('not json {')],
            'JSON with the wrong shape' => [200, $chat((string)json_encode(['overview' => 'x']))],
            'HTTP 500 whose body echoes the key' => [500, '{"error":{"message":"Incorrect API key provided: ' . $key . '"}}'],
            'HTTP 401' => [401, '{"error":"bad key ' . $key . '"}'],
        ];
        foreach ($cases as $label => [$status, $resBody]) {
            $log = [];
            $r = meet_ai_generate($rows, false, $transportFor($status, $resBody, $log));
            $shape = is_array($r['notes']) && array_keys($r['notes']) === ['overview', 'key_points', 'action_items', 'decisions', 'questions', 'topics'];
            check($r['engine'] === 'basic' && $r['model'] === null && $shape && !str_contains((string)json_encode($r), $key),
                "fallback to basic on $label, key absent from the result");
        }
        $boom = static function (): array {
            throw new RuntimeException('OpenAI request failed (curl error 28)');
        };
        $r = meet_ai_generate($rows, false, $boom);
        check($r['engine'] === 'basic', 'fallback to basic when the transport itself fails (timeout)');
        putenv('OPENAI_API_KEY=');
        $logText = (string)file_get_contents($logFile);
        ini_restore('error_log');
        ini_restore('log_errors');
        unlink($logFile);
        check(str_contains($logText, 'fell back to basic') && str_contains($logText, 'OpenAI HTTP 500') && str_contains($logText, 'OpenAI finish_reason length'),
            'failures are logged with their class and message');
        check(!str_contains($logText, $key), 'the error log never contains the key');
        check($r['notes']['overview'] !== '', 'basic notes still carry an overview');
    };
    $openaiChecks();
} catch (Throwable $ex) {
    echo 'ERROR: ' . $ex->getMessage() . "\n";
    $results['fail']++;
} finally {
    if (is_resource($server ?? null)) {
        proc_terminate($server);
        proc_close($server);
    }
    try {
        if (isset($configFile) && is_file($configFile)) {
            unlink($configFile);
        }
        $admin->exec("DROP DATABASE IF EXISTS `$db`");
        $admin->exec("DROP USER IF EXISTS '$dbUser'@'localhost'");
    } catch (Throwable $ex) {
        echo 'cleanup failed: ' . $ex->getMessage() . "\n";
        $results['fail']++;
    }
    if (is_file($log)) {
        if ($results['fail'] > 0) {
            echo "--- server log tail ---\n" . implode('', array_slice(file($log) ?: [], -30));
        }
        unlink($log);
    }
}

echo "\n{$results['pass']} passed, {$results['fail']} failed\n";
exit($results['fail'] === 0 ? 0 : 1);
