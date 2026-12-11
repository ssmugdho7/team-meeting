# SmartMeet

SmartMeet is a self-hosted video meeting app for teams. Anyone with the link can join a call, and signed-in people
can host one. It runs on plain PHP and MySQL, with no framework, no build step, no WebSocket server and no
background process. That means it fits on ordinary Apache hosting, such as a cPanel shared plan, as well as on a
small VPS.

![Meeting room with two participants](docs/screenshots/room.png)

![Home page with a meeting list](docs/screenshots/home.png)

## Features

- **Video meetings.** HD peer-to-peer WebRTC calls. Media goes directly between browsers, never through the server.
  Meetings hold up to the `max_participants` you set (8 by default; a full mesh is not designed for more).
- **Chat and private chat.** Message everyone, or send a message to one person.
- **Reactions and hand raise.** Quick emoji reactions and a raised-hand signal.
- **Screen sharing with annotations.** Share a screen or window and draw on top of it.
- **Live subtitles.** Browser speech recognition shows captions. If someone's browser can't caption their voice,
  another participant's browser can caption it for them (the "listener fallback").
- **Private notes and calculator.** Each person has private notes in the meeting, with a calculator built in. Type a
  sum ending in `=` and it is worked out.
- **Spoken task capture.** Phrases such as "Sam will send the report by Friday" are turned into action items in your
  notes. It uses the team roster you configure to recognise names.
- **AI notetaker (opt-in).** A participant turns the notetaker on, and the transcript is stored. The notes contain an
  overview, key points, action items, decisions, questions and topics. An OpenAI key writes the notes; without a key,
  a built-in extractive engine writes basic notes, so the feature still works offline.
- **Meeting analytics.** Hosts see each person's join and leave times, how long their mic, camera and screen were on,
  and their chat, reaction, hand-raise and caption counts.
- **Admin observer mode.** Super admins can open a live meeting in an observer view. The observer's camera and
  microphone are off, and every observation is written to an access log.
- **Private meetings.** A host can mark a meeting private. Private meetings are hidden from the admin page and cannot
  be observed.
- **Google sign-in (optional).** Add Google sign-in with your own OAuth client. Without it, people sign up with an email
  and password.
- **Themes.** Light and dark modes, accent colours, and wallpapers with dawn, day, dusk and night scenes. Each person's
  choice is remembered in a cookie.

## Requirements

- **PHP 8.2 or newer** with the extensions `pdo_mysql`, `curl`, `mbstring`, `ctype` and `openssl`. `gd` is needed for
  profile photos. `exif` and `fileinfo` are optional.
- **MySQL 8.0+ or MariaDB 10.4+**, using `utf8mb4`.
- **Its own (sub)domain root.** SmartMeet must run at the root of a domain or subdomain, such as `https://meet.example.com/`,
  not in a subfolder.
- **Apache 2.4** with `mod_rewrite` and `AllowOverride All` (the `.htaccess` files do the routing and protect the
  private folders). Any cPanel host with Apache normally meets this.
- **HTTPS** on any live site. Browsers allow camera and microphone access only on HTTPS, or on `localhost`.
- No Composer on the server. The one dependency, `firebase/php-jwt`, is committed in `vendor/`.

## Quick start (about five minutes)

You will run SmartMeet on your own computer first. Choose one of the two options.

### Option 1: Docker Compose

Docker runs PHP, Apache and MySQL for you. Nothing else is needed.

```bash
cp config.sample.php config.php
docker compose up -d
```

Open <http://localhost:8090>, create an account and start a meeting. The first start takes a minute while the PHP
extensions install. The local settings are for trying it out only. Change the passwords in `docker-compose.yml` before
you use it anywhere else.

### Option 2: PHP's built-in server

You need PHP 8.2+ and a local MySQL or MariaDB.

```bash
cp config.sample.php config.php          # then set db_name, db_user, db_pass
mysql -u root -p -e "CREATE DATABASE smartmeet CHARACTER SET utf8mb4"
mysql -u root -p smartmeet < schema.sql
php -S localhost:8090 index.php
```

Open <http://localhost:8090> and create an account. The sample's `base_url` is `http://localhost:8090`, so keep that
port. If you serve on another port, set `base_url` to the same address you type in the browser, or the links and API
calls will point at the wrong place.

For a real site on shared hosting or a VPS, follow **[INSTALL.md](INSTALL.md)**. It covers the database, HTTPS,
permissions, the first admin account and the optional integrations.

## Configuration

All settings live in `config.php`, which you create by copying `config.sample.php`. Most keys can also come from an
environment variable, shown in the table, which suits Docker. Four keys have no environment variable and must be set in
`config.php`: `super_admin_emails`, `team_members`, `ice_servers` and `cloudflare_turn_config`. `SMARTMEET_CONFIG` can point at a config file stored
somewhere else.

| Key | Required | Default | What it does |
|---|---|---|---|
| `db_host` (`DB_HOST`) | yes | `localhost` | MySQL host name. |
| `db_name` (`DB_NAME`) | yes | `smartmeet` | Database you created and imported `schema.sql` into. |
| `db_user` (`DB_USER`) | yes | `smartmeet` | Database user. It needs full access to that database. |
| `db_pass` (`DB_PASS`) | yes | empty | Password for `db_user`. |
| `base_url` (`BASE_URL`) | yes | `http://localhost:8090` | Public address without a trailing slash. Use `https://` on a live site, because cookies are then marked secure. |
| `app_name` (`APP_NAME`) | no | `SmartMeet` | Name shown in the header and page titles. |
| `cookie_domain` (`COOKIE_DOMAIN`) | no | empty | Domain for the appearance cookie, such as `.example.com`, to share it across subdomains. Empty means a cookie for this host only. |
| `max_participants` (`MAX_PARTICIPANTS`) | no | `8` | Most people allowed in one meeting. Keep it at 8 or fewer. |
| `super_admin_emails` | no | `[]` | Emails that become super admins when they sign in with Google. Only Google-verified emails count. |
| `google_oauth_credentials_file` (`GOOGLE_OAUTH_CREDENTIALS_FILE`) | no | empty | Path to the Google OAuth client JSON, stored outside the web root. Alternatively set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Leave both empty to hide the Google button. |
| `team_members` | no | `[]` | Team roster, `['name' => …, 'aliases' => […]]`. Helps AI notes and spoken-task capture spell names. |
| `openai_api_key` (`OPENAI_API_KEY`) | no | empty | Enables OpenAI-written notes. Empty means the built-in basic notes. |
| `ai_model` (`AI_MODEL`) | no | `gpt-4o-mini` | OpenAI model used for the notes. |
| `ice_servers` | no | one Cloudflare STUN server | WebRTC STUN and TURN servers. Add a TURN relay for networks that block direct connections. |
| `cloudflare_turn_config` | no | unset | Path to a JSON file with a Cloudflare TURN key ID and API token, outside the web root. Short-lived TURN credentials are issued and cached on disk. |

Full setup steps for each of these are in [INSTALL.md](INSTALL.md).

## Browser support

- **Chrome and Edge (desktop) are the best choice for everything**, including live subtitles.
- **Firefox** runs calls, chat and notes, but has no built-in speech recognition, so it cannot caption.
- **Safari** runs calls and chat. Its support for live captions is limited.
- **Mobile browsers** run calls. Live captions depend on the browser, so expect them to be patchy.

Captions and the notetaker need a microphone and an internet connection.

## Privacy

SmartMeet is self-hosted, so your data stays on your server, with three exceptions that you choose to enable.

- **OpenAI (only when `openai_api_key` is set).** When notes are generated, the transcript lines are sent to OpenAI.
  Each line includes the speaker's display name and the text they said. Without a key, nothing is sent to OpenAI.
- **TURN relay (only when you configure one).** Calls that go through a relay pass through the relay provider. Media is
  encrypted end to end between the browsers, but the relay can see IP addresses and traffic volume. Cloudflare TURN
  credentials are requested by your server, so the API token never reaches a browser.
- **Browser speech recognition.** Captions are produced by the speaker's browser. In Chrome and Edge that usually means
  the audio is processed by the browser vendor's speech service (on-device recognition is used when the browser offers
  it). The app does not record or upload audio itself.
- **Google sign-in (only when configured).** Google handles the sign-in and tells SmartMeet who you are.

What the server stores in your database: accounts (names, emails, password hashes), meetings, who joined and when, the
chat and signalling messages (deleted after six hours), the transcript and notes while the notetaker is on, admin
observer logs, and simple usage counters for analytics. Deleting a meeting from a host's list is a soft delete, so the
row stays in the database. Back up and delete data according to your own policy.

## Limits

- **Meeting size.** A full mesh means every person connects to every other person, so quality and bandwidth fall as
  the meeting grows. Eight people is the practical upper limit.
- **Polling, not push.** Signalling uses short HTTP polling, about once a second during a call. That is what lets it run
  on shared hosting, and it adds a small delay to chat and reactions.
- **No recording.** In-call recording is not part of SmartMeet. The notetaker stores the transcript, not audio or video.
- **Captions depend on the browser.** See Browser support above.

## Documentation

- [INSTALL.md](INSTALL.md): installation, integrations, upgrading and troubleshooting.
- [docs/API.md](docs/API.md): HTTP API, signalling protocol and client rules, for developers.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to run the tests and make a change.
- [SECURITY.md](SECURITY.md): how to report a vulnerability.

## License

SmartMeet is released under the [MIT License](LICENSE). Copyright (c) 2026 SmartMeet contributors.

The bundled `vendor/firebase/php-jwt` library is licensed under BSD-3-Clause; its licence file is in
`vendor/firebase/php-jwt/LICENSE`.
