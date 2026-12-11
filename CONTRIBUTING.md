# Contributing to SmartMeet

Thanks for helping. SmartMeet is deliberately small: plain PHP 8.2+, MySQL, vanilla JavaScript, no framework and no
build step. Please keep it that way, and keep it runnable on shared Apache hosting.

## Set up a development copy

```bash
git clone <repository-url> team-meeting
cd team-meeting
cp config.sample.php config.php    # then set db_* and base_url for your local MySQL
mysql -u root -p -e "CREATE DATABASE smartmeet CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
mysql -u root -p smartmeet < schema.sql
php -S localhost:8090 index.php    # then open http://localhost:8090 (the sample base_url)
```

`config.php` is git-ignored. Never commit it, or any real key, password or token.

## Run the checks

Run these before you open a pull request. All of them must pass.

```bash
# 1. PHP syntax (every file except vendor/)
find . -name '*.php' -not -path './vendor/*' -exec php -l {} \;

# 2. JavaScript syntax
for f in assets/*.js; do node --check "$f"; done

# 3. SmartNotes unit tests (no database, no browser)
node tests/smartnotes.test.js

# 3b. Microphone guard checks for assets/room.js (no database, no browser)
node tests/audio-regression.cjs

# 4. Notetaker and AI-notes tests (creates and drops a disposable database)
php tests/notetaker_test.php

# 5. Observer (super-admin) access tests (creates and drops a disposable database)
php tests/observer_test.php
```

Tests 4 and 5 connect to a local MySQL as `root` without a password by default. To use other credentials, set
`NOTETAKER_TEST_DSN`, `NOTETAKER_TEST_USER` and `NOTETAKER_TEST_PASS` (for test 4) or `OBSERVER_TEST_DSN`,
`OBSERVER_TEST_USER` and `OBSERVER_TEST_PASS` (for test 5). A DSN looks like `mysql:host=127.0.0.1`.

For a change that touches the meeting page, also try it in two browser windows (one signed in, one as a guest) and
check the browser console for errors.

## Conventions

- **No new dependencies** unless they are needed and can be vendored. `vendor/` is committed on purpose, because
  shared hosts have no Composer. Keep `composer.json` and `composer.lock` in step with `vendor/`.
- **Escape all output** with `e()`; build links with `url()` and assets with `asset()` (see `app/bootstrap.php`).
- **Database changes** go into `schema.sql` (the complete schema, idempotent with `IF NOT EXISTS`). If an existing
  table changes, describe the upgrade in `migrations/` as a numbered SQL file.
- **New routes** go into the table in `index.php` and get a row in [docs/API.md](docs/API.md).
- **Participant-facing text** is plain language. Keep names, emails and addresses out of code, fixtures and
  screenshots. Use `example.com` and invented names.
- Pull requests should say what changed and how you tested it.

## Reporting bugs and security issues

Bugs: open an issue with the steps to reproduce, the browser and PHP version, and any console or server error.

Security problems: do not open a public issue. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contribution is released under the MIT license in [LICENSE](LICENSE).
