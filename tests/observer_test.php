<?php
declare(strict_types=1);

// CLI-only integration check: php tests/observer_test.php
// Uses a disposable local MySQL database (OBSERVER_TEST_DSN/USER/PASS override root via localhost).
// Its loopback-only HTTP router uses in-memory fixture sessions; no application session files are written.
if (PHP_SAPI === 'cli-server' && getenv('OBSERVER_TEST_ROUTER') === '1') {
    session_set_save_handler(new class extends SessionHandler {
        public function open(string $path, string $name): bool { return true; }
        public function close(): bool { return true; }
        public function read(string $id): string|false { return ''; }
        public function write(string $id, string $data): bool { return true; }
        public function destroy(string $id): bool { return true; }
        public function gc(int $max_lifetime): int|false { return 0; }
    }, true);
    session_start();
    $_SESSION = ['csrf' => 'observer-test', 'session_version' => (int)($_SERVER['HTTP_X_TEST_VERSION'] ?? 0)];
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

$pdo = new PDO(getenv('OBSERVER_TEST_DSN') ?: 'mysql:host=localhost', getenv('OBSERVER_TEST_USER') ?: 'root', getenv('OBSERVER_TEST_PASS') ?: '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db = 'meet_observer_test_' . bin2hex(random_bytes(6));
$server = null;
$count = 0;
function check(bool $ok, string $message): void {
    global $count;
    if (!$ok) { throw new RuntimeException($message); }
    $count++;
}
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

try {
    $pdo->exec("CREATE DATABASE `$db` CHARACTER SET utf8mb4");
    $pdo->exec("USE `$db`");
    // A fresh database from schema.sql alone; importing it a second time must be harmless.
    $schema = file_get_contents(dirname(__DIR__) . '/schema.sql');
    $pdo->exec($schema);
    $pdo->exec($schema);
    $pdo->exec("INSERT INTO users (id,name,email,password_hash,is_super_admin) VALUES (1,'Host','host@test','x',0),(2,'Admin','admin@test','x',1),(3,'Member','member@test','x',0),(4,'Other','other@test','x',0)");
    $pdo->exec("INSERT INTO meet_rooms (id,code,title,host_user_id,knock) VALUES (1,'abc-defg-hij','Private meeting',1,1),(2,'abc-defg-klm','Admin room',2,1)");
    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $error);
    $address = stream_socket_get_name($socket, false);
    fclose($socket);
    $env = array_merge(getenv(), ['OBSERVER_TEST_ROUTER' => '1']);
    // Give the HTTP process access only to this disposable database.
    $dbUser = 'obs_' . bin2hex(random_bytes(5));
    $dbPass = bin2hex(random_bytes(16));
    $pdo->exec("CREATE USER '$dbUser'@'localhost' IDENTIFIED BY '$dbPass'");
    $pdo->exec("GRANT ALL ON `$db`.* TO '$dbUser'@'localhost'");
    $configFile = write_test_config($db, $dbUser, $dbPass, 'http://' . $address);
    $env['SMARTMEET_CONFIG'] = $configFile;
    $server = proc_open([PHP_BINARY, '-S', $address, __FILE__], [0 => ['pipe','r'], 1 => ['pipe','w'], 2 => ['pipe','w']], $pipes, dirname(__DIR__), $env);
    foreach ([1,2] as $i) { stream_set_blocking($pipes[$i], false); }
    for ($i = 0; $i < 100; $i++) {
        $ready = @stream_socket_client('tcp://' . $address);
        if ($ready) { fclose($ready); break; }
        usleep(20000);
    }
    $request = function (string $path, ?array $body = null, ?int $uid = null, ?array $participant = null, int $version = 0) use ($address): array {
        $headers = ['Content-Type: application/json', 'X-CSRF-Token: observer-test', 'X-Test-Version: ' . $version];
        if ($uid !== null) { $headers[] = 'X-Test-User: ' . $uid; }
        if ($participant) { $headers[] = 'X-Meet-Pid: ' . $participant['pid']; $headers[] = 'X-Meet-Token: ' . $participant['token']; }
        $context = stream_context_create(['http' => ['method' => $body === null ? 'GET' : 'POST', 'header' => implode("\r\n", $headers), 'content' => $body === null ? '' : json_encode($body), 'ignore_errors' => true, 'timeout' => 5]]);
        $raw = file_get_contents('http://' . $address . $path, false, $context);
        $statusLine = (function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : $GLOBALS['http_response_header'] ?? [''])[0];
        preg_match('/\s(\d{3})\s/', $statusLine, $m);
        return [(int)$m[1], json_decode($raw, true)];
    };
    $base = '/api/meetings/abc-defg-hij';
    foreach ([null,1,3] as $uid) {
        [$code] = $request($base . '/join', ['observer' => true, 'name' => 'Guest'], $uid);
        check($code === 403, 'guest/nonadmin/ordinary host observer authorization');
    }
    [$code] = $request($base . '/join', ['observer' => true], 2, null, 1);
    check($code === 403, 'invalidated login session rejected');
    [$code] = $request($base . '/join', ['observer' => 'true'], 2);
    check($code === 400, 'observer requires boolean');
    [$code,$host] = $request($base . '/join', [], 1);
    check($code === 200 && $host['role'] === 'host', 'ordinary host preserved');
    [$code,$observer] = $request($base . '/join', ['observer' => true], 2);
    check($code === 200 && $observer['role'] === 'observer' && $observer['status'] === 'joined', 'admin bypasses lobby as observer');
    [$code,$creator] = $request('/api/meetings/abc-defg-klm/join', ['observer' => true], 2);
    check($code === 200 && $creator['role'] === 'observer', 'creator observer is never host');
    [$code] = $request($base . '/poll', null, null, $creator);
    check($code === 401, 'observer token from another room rejected');
    $wrongToken = $observer;
    $wrongToken['token'] = 'invalid-token';
    [$code] = $request($base . '/poll', null, null, $wrongToken);
    check($code === 401, 'invalid observer token rejected');
    [$code,$member] = $request($base . '/join', [], 3);
    check($code === 200 && $member['status'] === 'waiting', 'ordinary member still waits');
    $signal = function (array $who, string $type, array $payload, ?int $to = null) use ($request,$base): array {
        return $request($base . '/signal', ['type'=>$type, 'data'=>base64_encode(json_encode($payload)), 'to'=>$to], null, $who);
    };
    [$code] = $signal($host, 'admit', ['pid'=>$member['pid']]);
    check($code === 200, 'host can admit member');
    [$code,$other] = $request($base . '/join', ['name'=>'Other guest']);
    $signal($host,'admit',['pid'=>$other['pid']]);
    foreach ([$host,$member,$other,$observer] as $who) {
        [$code,$poll] = $request($base . '/poll', null, null, $who);
        $visible = array_filter($poll['participants'], fn($p) => $p['pid'] === $observer['pid'] && $p['role'] === 'observer');
        check($code === 200 && count($visible) === 1, 'observer visible in each joined participant poll');
    }
    foreach (['end','lock','mute','remove','admit','deny'] as $type) {
        [$code] = $signal($observer,$type,['pid'=>$member['pid'],'knock'=>false]);
        check($code === 403, 'observer denied host command ' . $type);
    }
    foreach (['mic','cam','screen'] as $key) {
        [$code] = $signal($observer,'state',[$key=>true]);
        check($code === 403, 'observer denied ' . $key);
    }
    [$code] = $signal($observer,'state',['mic'=>false,'cam'=>false,'screen'=>false]);
    check($code === 200, 'observer may send disabled state');
    $sdp = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
    foreach (['offer','answer'] as $type) {
        foreach (['',"a=sendrecv\r\n","a=sendonly\r\n","a=sendonly\r\na=recvonly\r\n"] as $direction) {
            [$code] = $signal($observer,$type,['type'=>$type,'sdp'=>$sdp.$direction],$host['pid']);
            check($code === 403, 'observer publishing/default SDP rejected');
        }
        foreach (["a=recvonly\r\n","a=inactive\r\n"] as $direction) {
            [$code] = $signal($observer,$type,['type'=>$type,'sdp'=>$sdp.$direction],$host['pid']);
            check($code === 200, 'observer receive/inactive SDP accepted');
        }
    }
    [$code] = $signal($observer,'offer',['type'=>'offer','sdp'=>"v=0\r\na=recvonly\r\nm=audio 9 RTP/AVP 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=sendrecv\r\n"],$host['pid']);
    check($code === 200, 'session inherited receive direction and bidirectional datachannel allowed');
    [$code] = $signal($observer,'offer',['type'=>'offer','sdp'=>$sdp."a=recvonly\r\nm=video 9 RTP/AVP 96\r\n"],$host['pid']);
    check($code === 403, 'second media section implicit sendrecv rejected');
    foreach ([[], ['type'=>'answer','sdp'=>$sdp."a=recvonly\r\n"]] as $invalid) {
        [$code] = $signal($observer,'offer',$invalid,$host['pid']);
        check($code === 403, 'missing or mismatched observer SDP rejected');
    }
    [$code] = $signal($observer,'offer',['type'=>'offer','sdp'=>"v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"],$host['pid']);
    check($code === 200, 'datachannel-only SDP accepted');
    [$code] = $signal($observer,'ice',['candidate'=>'candidate:test'],$host['pid']);
    check($code === 200, 'observer ICE preserved');
    [$code] = $signal($host,'offer',['type'=>'offer','sdp'=>$sdp."a=sendrecv\r\n"],$observer['pid']);
    check($code === 200, 'normal participant may send media to observer');
    [$code,$private] = $signal($host,'chat',['text'=>'private secret'],$member['pid']);
    check($code === 200, 'private chat sent');
    [$code,$public] = $signal($host,'chat',['text'=>'public hello']);
    [$code,$poll] = $request($base . '/poll',null,null,$observer);
    $ids = array_column($poll['signals'],'id');
    check(in_array($public['id'],$ids,true) && !in_array($private['id'],$ids,true), 'observer sees public chat only');
    [$code,$poll] = $request($base . '/poll',null,null,$member);
    check(in_array($private['id'],array_column($poll['signals'],'id'),true), 'private recipient receives private chat');
    [$code,$again] = $request($base . '/join',['observer'=>true],2);
    check($code === 200 && !in_array($private['id'],array_column($again['chat'],'id'),true), 'join history does not expose private chat');
    $row = $pdo->query('SELECT * FROM meet_participants WHERE id='.(int)$observer['pid'])->fetch(PDO::FETCH_ASSOC);
    check($row['role'] === 'observer' && (int)$row['user_id'] === 2 && (int)$row['room_id'] === 1 && $row['admitted_at'] !== null && $row['left_at'] !== null, 'rejoin retains closed observer access row');
    $pdo->exec('UPDATE users SET is_super_admin=0 WHERE id=2');
    [$code] = $request($base . '/poll',null,null,$again);
    check($code === 403, 'revoked admin token cannot poll');
    [$code] = $signal($again,'hello',[]);
    check($code === 403, 'revoked admin token cannot signal');
    $row = $pdo->query('SELECT * FROM meet_participants WHERE id='.(int)$again['pid'])->fetch(PDO::FETCH_ASSOC);
    check($row['left_at'] !== null && $row['status'] === 'left', 'revocation closes access log');
    $pdo->exec('UPDATE users SET is_super_admin=1 WHERE id=2');
    [$code,$last] = $request($base . '/join',['observer'=>true],2);
    [$code] = $request($base . '/leave',[],null,$last);
    $row = $pdo->query('SELECT * FROM meet_participants WHERE id='.(int)$last['pid'])->fetch(PDO::FETCH_ASSOC);
    check($code === 200 && $row['left_at'] !== null && $row['status'] === 'left', 'explicit leave retains and closes observer access row');
    echo "PASS: $count observer API assertions; schema.sql applied twice; disposable DB cleaned.\n";
} finally {
    if (is_resource($server)) {
        proc_terminate($server);
        foreach ($pipes as $pipe) { fclose($pipe); }
        proc_close($server);
    }
    $pdo->exec("DROP DATABASE IF EXISTS `$db`");
    if (isset($dbUser)) { $pdo->exec("DROP USER IF EXISTS '$dbUser'@'localhost'"); }
    if (isset($configFile) && is_file($configFile)) { unlink($configFile); }
}
