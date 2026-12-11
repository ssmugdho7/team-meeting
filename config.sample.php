<?php
// SmartMeet configuration. Copy this file to config.php and fill it in.
// config.php is git-ignored: never commit real passwords, API keys or tokens.
// Most keys can also come from an environment variable (named in each comment), which is handy for Docker.
// super_admin_emails, team_members, ice_servers and cloudflare_turn_config have no environment variable: set them here.
// Set SMARTMEET_CONFIG=/path/to/file.php to load a config file from somewhere else.
return [
    // ---- Database (MySQL 8 / MariaDB 10.4+, utf8mb4). Import schema.sql into this database once. ----
    'db_host' => getenv('DB_HOST') ?: 'localhost',
    'db_name' => getenv('DB_NAME') ?: 'smartmeet',
    'db_user' => getenv('DB_USER') ?: 'smartmeet',
    'db_pass' => getenv('DB_PASS') ?: '',

    // ---- Site ----
    // Public URL of the app, without a trailing slash. Use https:// on a live site (it also marks cookies Secure).
    'base_url' => getenv('BASE_URL') ?: 'http://localhost:8090',
    'app_name' => getenv('APP_NAME') ?: 'SmartMeet',
    // Domain for the appearance (theme) cookie, e.g. '.example.com' to share it across subdomains.
    // '' (default) = host-only cookie, which is what you want for a single site.
    'cookie_domain' => getenv('COOKIE_DOMAIN') ?: '',
    // Most people allowed in one meeting (full-mesh WebRTC: keep it at 8 or fewer).
    'max_participants' => (int)(getenv('MAX_PARTICIPANTS') ?: 8),

    // ---- Accounts ----
    // Emails that become super admins when they sign in with Google (the email must be the one Google verified).
    // Super admins can open /admin, observe live meetings and see analytics for every meeting.
    // Password accounts are not promoted here: run `php bin/make-admin.php you@example.com` on the server instead.
    'super_admin_emails' => [],

    // ---- Google sign-in (optional) ----
    // Path to the OAuth "Web application" client JSON downloaded from Google Cloud Console. Keep it OUTSIDE the web root.
    // Alternatively set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Leave both empty to hide Google sign-in.
    // Authorised redirect URI in Google Cloud Console: {base_url}/auth/google/callback
    'google_oauth_credentials_file' => getenv('GOOGLE_OAUTH_CREDENTIALS_FILE') ?: '',

    // ---- Team name hints for AI notes (optional) ----
    // Helps the notes spell people's names the way your team does. Empty = no name hints.
    // 'aliases' are the lowercase spellings speech recognition may produce for that person.
    'team_members' => [
        // ['name' => 'Alex', 'aliases' => ['alex', 'alexa']],
        // ['name' => 'Sam', 'aliases' => ['sam', 'samuel']],
    ],

    // ---- AI meeting notes (optional) ----
    // Without a key the notes use the built-in extractive engine ('basic'). Env OPENAI_API_KEY works too.
    // Never commit a real key.
    'openai_api_key' => getenv('OPENAI_API_KEY') ?: '',
    // OpenAI Chat Completions model used for the notes.
    'ai_model' => getenv('AI_MODEL') ?: 'gpt-4o-mini',

    // ---- WebRTC servers ----
    // STUN is free. Add a TURN relay for networks that block direct connections (strict firewalls, some mobile networks).
    // Format: [['urls' => [...], 'username' => '...', 'credential' => '...'], ...]
    'ice_servers' => [
        ['urls' => ['stun:stun.cloudflare.com:3478']],
        // ['urls' => ['turn:turn.example.com:3478?transport=udp', 'turns:turn.example.com:443?transport=tcp'], 'username' => '...', 'credential' => '...'],
    ],

    // Optional: Cloudflare TURN. When set, ice_servers() asks Cloudflare for short-lived credentials (24 h, cached on disk).
    // Value = absolute path to a JSON file outside the web root: {"keyId": "<32 hex chars>", "apiToken": "<token>"}
    // The cache directory "turn-cache" is created next to that file. Leave it unset to use the static ice_servers above.
    // 'cloudflare_turn_config' => '/home/youruser/private/smartmeet-turn.json',
];
