<?php
declare(strict_types=1);

// Google sign-in (OpenID Connect + PKCE). Needs config 'google_oauth_credentials_file' or GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET.
// Sessions use this app's own host-only cookie (see bootstrap.php).
require_once __DIR__ . '/../vendor/autoload.php';

function google_oauth_config(): array
{
    $path = (string)(config('google_oauth_credentials_file') ?: getenv('GOOGLE_OAUTH_CREDENTIALS_FILE'));
    $data = [];
    if ($path !== '' && is_readable($path)) {
        $data = json_decode((string)file_get_contents($path), true) ?: [];
        $data = $data['web'] ?? $data;
    }
    return [
        'client_id' => (string)($data['client_id'] ?? getenv('GOOGLE_CLIENT_ID') ?: ''),
        'client_secret' => (string)($data['client_secret'] ?? getenv('GOOGLE_CLIENT_SECRET') ?: ''),
    ];
}

function google_oauth_enabled(): bool
{
    $c = google_oauth_config();
    return $c['client_id'] !== '' && $c['client_secret'] !== '';
}

function google_oauth_local_path(?string $path, string $default = '/'): string
{
    // Backslashes and control characters can turn a seemingly local redirect into an external URL.
    $decoded = rawurldecode((string)$path);
    return $path && str_starts_with($path, '/') && !str_starts_with($decoded, '//')
        && !preg_match('/[\\\\\x00-\x20\x7f]/', $decoded) ? $path : $default;
}

function google_oauth_button(string $label = 'Continue with Google', string $next = '/'): void
{
    if (!google_oauth_enabled()) return;
    echo '<form class="google-auth" method="post" action="' . e(url('/auth/google')) . '">'
        . csrf_field() . '<input type="hidden" name="next" value="' . e(google_oauth_local_path($next)) . '">'
        . '<button type="submit" class="btn btn-block" style="display:flex;align-items:center;justify-content:center;gap:10px;width:100%;margin:16px 0">'
        . '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.2h6.7c3.9-3.6 6-8.9 6-15.1z"/><path fill="#34A853" d="M24 44c5.5 0 10.2-1.8 13.6-4.9l-6.7-5.2c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.7v5.4A20.5 20.5 0 0 0 24 44z"/><path fill="#FBBC05" d="M12.6 27.4a12.3 12.3 0 0 1 0-6.8v-5.4H5.7a20.5 20.5 0 0 0 0 17.6z"/><path fill="#EA4335" d="M24 12.2c3 0 5.6 1 7.7 3l5.8-5.8A19.5 19.5 0 0 0 24 4 20.5 20.5 0 0 0 5.7 15.2l6.9 5.4c1.6-4.8 6.1-8.4 11.4-8.4z"/></svg>'
        . e($label) . '</button></form>';
}

function google_oauth_linked(int $uid): bool
{
    return (bool)q("SELECT 1 FROM user_oauth_accounts WHERE user_id = ? AND provider = 'google'", [$uid])->fetchColumn();
}

/** Requests go only to fixed Google endpoints; responses and tokens are never logged or persisted. */
function google_oauth_request(string $endpoint, ?array $fields = null): array
{
    if (!in_array($endpoint, ['https://oauth2.googleapis.com/token', 'https://www.googleapis.com/oauth2/v3/certs'], true)) {
        throw new RuntimeException('Unexpected Google endpoint.');
    }
    $curl = curl_init($endpoint);
    curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 15, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_FOLLOWLOCATION => false]);
    if ($fields !== null) {
        curl_setopt_array($curl, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => http_build_query($fields),
            CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded']]);
    }
    $body = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    if (!is_string($body) || $status !== 200) throw new RuntimeException('Google authentication is temporarily unavailable.');
    $json = json_decode($body, true);
    if (!is_array($json)) throw new RuntimeException('Invalid Google response.');
    return $json;
}

function google_oauth_verify(string $token, string $clientId, string $nonce, array $jwks): array
{
    // Pin Google signing keys to RSA/RS256; firebase/php-jwt verifies signatures and time claims.
    $jwks['keys'] = array_values(array_filter($jwks['keys'] ?? [],
        fn($key) => is_array($key) && ($key['kty'] ?? '') === 'RSA' && ($key['alg'] ?? '') === 'RS256'));
    $claims = (array)\Firebase\JWT\JWT::decode($token, \Firebase\JWT\JWK::parseKeySet($jwks));
    if (!in_array($claims['iss'] ?? '', ['https://accounts.google.com', 'accounts.google.com'], true)
        || ($claims['aud'] ?? '') !== $clientId
        || (isset($claims['azp']) && $claims['azp'] !== $clientId)
        || !is_int($claims['exp'] ?? null) || $claims['exp'] <= time()
        || !is_int($claims['iat'] ?? null) || $claims['iat'] > time()
        || !is_string($claims['nonce'] ?? null) || !hash_equals($nonce, $claims['nonce'])
        || !is_string($claims['sub'] ?? null) || $claims['sub'] === '' || strlen($claims['sub']) > 255
        || ($claims['email_verified'] ?? false) !== true
        || !is_string($claims['email'] ?? null) || strlen($claims['email']) > 190
        || !filter_var($claims['email'], FILTER_VALIDATE_EMAIL)) {
        throw new RuntimeException('Google identity validation failed.');
    }
    return $claims;
}

/** Never merge accounts based solely on an email match: connect from an existing signed-in session. */
function google_oauth_account(array $claims, ?int $linkUid): int
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $linked = q("SELECT user_id FROM user_oauth_accounts WHERE provider = 'google' AND subject = ? FOR UPDATE", [$claims['sub']])->fetchColumn();
        if ($linked) {
            if ($linkUid !== null && $linkUid !== (int)$linked) throw new DomainException('That Google account is already connected to another account.');
            $uid = (int)$linked;
        } else {
            if ($linkUid !== null) {
                $uid = $linkUid;
                if (google_oauth_linked($uid)) throw new DomainException('This account already has a Google account connected.');
            } else {
                $email = strtolower($claims['email']);
                if (q('SELECT id FROM users WHERE email = ? FOR UPDATE', [$email])->fetchColumn()) {
                    throw new DomainException('An account already uses this email. Sign in with your existing password, then use Connect Google on the home page.');
                }
                $name = is_string($claims['name'] ?? null) ? trim($claims['name']) : '';
                $name = mb_substr($name !== '' ? $name : strstr($email, '@', true), 0, 100);
                // Google-only accounts have no usable password. Existing account passwords are untouched.
                q('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
                    [$name, $email, password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT)]);
                $uid = (int)$pdo->lastInsertId();
            }
            q("INSERT INTO user_oauth_accounts (user_id, provider, subject) VALUES (?, 'google', ?)", [$uid, $claims['sub']]);
        }
        $pdo->commit();
        return $uid;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

/** Consume before checking so a response can never be replayed, including failed attempts. */
function google_oauth_consume(array &$session, string $state): array
{
    $attempt = $session['google_oauth'] ?? null;
    unset($session['google_oauth']);
    if (!is_array($attempt) || $state === '' || !hash_equals((string)($attempt['state'] ?? ''), $state)
        || time() - (int)($attempt['created'] ?? 0) > 600) {
        throw new DomainException('Google sign-in expired or could not be verified. Please try again.');
    }
    return $attempt;
}

function google_oauth_handle(bool $callback): never
{
    if (session_status() !== PHP_SESSION_ACTIVE && function_exists('session')) session();
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');
    if (!google_oauth_enabled()) abort(503, 'Google sign-in is not configured yet.');
    $c = google_oauth_config();
    if (!$callback) {
        $next = google_oauth_local_path(is_string($_POST['next'] ?? null) ? $_POST['next'] : null);
        $verifier = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
        $attempt = ['state' => bin2hex(random_bytes(32)), 'nonce' => bin2hex(random_bytes(32)),
            'verifier' => $verifier, 'created' => time(), 'next' => $next, 'link_uid' => current_user()['id'] ?? null];
        session_regenerate_id(true);
        $_SESSION['google_oauth'] = $attempt;
        $query = ['client_id' => $c['client_id'], 'redirect_uri' => url('/auth/google/callback'),
            'response_type' => 'code', 'scope' => 'openid email profile', 'state' => $attempt['state'],
            'nonce' => $attempt['nonce'], 'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='),
            'code_challenge_method' => 'S256', 'prompt' => 'select_account', 'access_type' => 'online'];
        header('Location: https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query($query), true, 303);
        exit;
    }
    try {
        $attempt = google_oauth_consume($_SESSION, is_string($_GET['state'] ?? null) ? $_GET['state'] : '');
        if (isset($_GET['error'])) throw new DomainException('Google sign-in was cancelled. You can try again or use your password.');
        $code = is_string($_GET['code'] ?? null) ? $_GET['code'] : '';
        if ($code === '' || strlen($code) > 4096) throw new DomainException('Google did not return an authorization code. Please try again.');
        if (($attempt['link_uid'] ?? null) !== (current_user()['id'] ?? null)) throw new DomainException('Your sign-in session changed. Please try again.');
        $tokens = google_oauth_request('https://oauth2.googleapis.com/token', [
            'client_id' => $c['client_id'], 'client_secret' => $c['client_secret'], 'code' => $code,
            'redirect_uri' => url('/auth/google/callback'), 'grant_type' => 'authorization_code',
            'code_verifier' => $attempt['verifier'],
        ]);
        $idToken = $tokens['id_token'] ?? null;
        if (!is_string($idToken) || strlen($idToken) > 16384) throw new RuntimeException('Missing Google identity token.');
        $claims = google_oauth_verify($idToken, $c['client_id'], $attempt['nonce'], google_oauth_request('https://www.googleapis.com/oauth2/v3/certs'));
        $uid = google_oauth_account($claims, isset($attempt['link_uid']) ? (int)$attempt['link_uid'] : null);
        // Only a Google-verified email can grant super admin from config (password emails are not verified here).
        super_admin_from_config($uid, $claims['email']);
        login_user($uid);
        flash('Signed in with Google.', 'success');
        redirect(google_oauth_local_path($attempt['next']));
    } catch (DomainException $e) {
        flash($e->getMessage(), 'error');
    } catch (Throwable $e) {
        // Do not log provider tokens, authorization codes, claims, or database payloads.
        error_log('[google-oauth] Sign-in failed: ' . get_class($e));
        flash('Google sign-in could not be completed. Please try again or sign in with your password.', 'error');
    }
    redirect(current_user() ? '/' : '/login');
}
