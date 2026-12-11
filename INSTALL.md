# Install SmartMeet

This guide takes you from an empty server to a working meeting. Part A is for a cPanel shared host, which is the most
common setup. Part B is for a VPS with Ubuntu, Apache and MySQL. Both end at the same checks, so read Part A's
steps even if you use a VPS.

Replace these example values everywhere they appear:

| Placeholder | Meaning | Example |
|---|---|---|
| `meet.example.com` | the address people will open | `meet.yourcompany.org` |
| `youraccount` | your hosting account name (cPanel) | `acme` |
| `you@example.com` | the email of the first admin | your own email |

Before you start, read the requirements in [README.md](README.md#requirements).

**SmartMeet must run at the root of a (sub)domain**, for example `https://meet.example.com/`. It does not work in a
subfolder such as `https://example.com/meet/`, because the `.htaccess` routing assumes the site starts at `/`
(`RewriteBase /`).

---

## A) cPanel shared hosting

### A1. Create the subdomain

1. In cPanel, open **Domains** (or **Subdomains**) and create `meet.example.com`.
2. Note its **document root**. cPanel usually proposes `public_html/meet`. The steps below call it `DOCROOT`.

### A2. Choose PHP 8.2 or newer, with the extensions

1. Open **Select PHP Version** (or **MultiPHP Manager**) and select the subdomain or the account.
2. Pick **PHP 8.2** or any newer version offered.
3. In the same screen, turn on these extensions: `curl`, `gd`, `mbstring`, `pdo_mysql`, `ctype`, `exif`, `fileinfo`
   and `openssl`. Click **Save**.

`gd`, `exif` and `fileinfo` are optional, but profile photos need `gd`.

### A3. Put the files in the document root

Choose one option.

- **Git (easiest, updates are one click).** Open **Git™ Version Control**, click **Create**, choose **Clone a
  repository**, paste the repository's clone URL (`https://github.com/<owner>/team-meeting.git`, from the green
  **Code** button on the repository page), and set the repository path to `DOCROOT`.
- **ZIP upload.** On the repository page on GitHub choose **Code → Download ZIP**. In cPanel's **File Manager**, open
  `DOCROOT`, upload the ZIP and choose **Extract**. Move the files out of the extra top folder, so that `index.php` sits
  directly in `DOCROOT`.

Check that `DOCROOT/index.php` and `DOCROOT/vendor/autoload.php` both exist.

### A4. Create the database and its user

1. Open **MySQL® Databases**.
2. Under **Create New Database**, enter `smartmeet`. cPanel adds your account prefix, so the real name becomes
   `youraccount_smartmeet`. Write the full name down.
3. Under **Add New User**, create a user such as `youraccount_meet` with a long random password. Write the password down.
4. Under **Add User To Database**, pick that user and that database, then grant **ALL PRIVILEGES**.

### A5. Import the schema

1. Open **phpMyAdmin** from cPanel and select your new database in the left column.
2. Open the **Import** tab, choose `DOCROOT/schema.sql` (download it from the repository if you did not use Git),
   and click **Go**.
3. You should see nine tables, including `users`, `meet_rooms` and `meet_participants`.

Importing again is harmless, but it does not add columns to tables that already exist. See [Upgrading](#e-upgrading).

### A6. Create `config.php`

1. In **File Manager**, open `DOCROOT`, right-click `config.sample.php`, choose **Copy**, and name the copy `config.php`.
2. Right-click `config.php` and choose **Edit**. Replace the values as follows. Keep the quotes and the commas.

```php
'db_host' => 'localhost',
'db_name' => 'youraccount_smartmeet',
'db_user' => 'youraccount_meet',
'db_pass' => 'the-password-from-A4',
'base_url' => 'https://meet.example.com',
'app_name' => 'SmartMeet',
```

The sample file reads each value from an environment variable first (`getenv(...) ?: 'default'`). Replacing the
right-hand side with a plain string, as shown, is the simplest choice on shared hosting.

Leave the other keys as they are for now. You will fill in the optional ones in Part C.

`config.php` contains a database password. Do not share it, and do not commit it. The repository's `.gitignore`
already excludes it.

### A7. Turn on HTTPS

Browsers only allow camera and microphone access on HTTPS, so this step is required.

1. Open **SSL/TLS Status** (or **Let's Encrypt SSL**), select `meet.example.com`, and run **AutoSSL** or issue a
   certificate. Wait until the status shows a valid certificate. This can take a few minutes.
2. Open `https://meet.example.com` in a browser. You should see a padlock and no warning.
3. Only then, edit `DOCROOT/.htaccess`. Under the line `# Optional: force HTTPS`, there are three commented lines:

   ```
   # RewriteCond %{HTTPS} off
   # RewriteCond %{HTTP_HOST} .
   # RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]
   ```

   Remove only the leading `# ` from each of those three lines, so they read `RewriteCond %{HTTPS} off`,
   `RewriteCond %{HTTP_HOST} .` and `RewriteRule ^ https://...`. Do not touch any other line. Save the file. Now plain
   `http://` requests redirect to `https://`.

### A8. Make the storage folders writable

PHP keeps sessions in `storage/sessions/` and profile photos in `storage/avatars/`.

1. In **File Manager**, select `DOCROOT/storage`, `storage/sessions` and `storage/avatars`, and set their permissions to
   **755** (folders). Do not use 777.
2. If the folders are missing (some uploads drop empty folders), create `storage/sessions` and `storage/avatars` and
   add an empty file named `.gitkeep` to each.

### A9. Check the install

Open `https://meet.example.com`. You should see the SmartMeet home page, not a "not configured yet" message and not an
error page. If you see an error, go to [Troubleshooting](#f-troubleshooting).

### A10. Create the first account and make it an admin

1. Open `https://meet.example.com/register` and create an account with your email and a password of at least 8
   characters.
2. Make that account a super admin. Admins can open `/admin` and observe live meetings. Use one of these two routes.

**Route 1: cPanel Terminal (recommended, works without Google).**

Open **Terminal** in cPanel and run the commands below. cPanel installs one PHP binary per version. Find the PHP 8.2+
binary with `ls /opt/cpanel/`. It is usually something like `/opt/cpanel/ea-php83/root/usr/bin/php`.

```bash
cd ~/public_html/meet                      # use your DOCROOT
/opt/cpanel/ea-php83/root/usr/bin/php -v   # must say 8.2 or newer
/opt/cpanel/ea-php83/root/usr/bin/php bin/make-admin.php you@example.com
```

You should see `Super admin granted to <your name> <you@example.com>`. To remove the role later, add `--revoke` at
the end.

**Route 2: Google sign-in.** Set `super_admin_emails` in `config.php` and sign in with Google. See
[Part C, Google sign-in](#google-sign-in-optional). Only a Google-verified email is promoted this way.

### A11. Run the first meeting

1. Sign in and click **New meeting** on the home page.
2. Copy the meeting link. Open it in a **private (incognito) window** and sign in with a second account, or join as a
   guest by typing a name.
3. Allow camera and microphone when the browser asks. Both windows should show both people.
4. Send a chat message and raise a hand to check that the call is working.
5. Open **AI notes** from the toolbar. It works without an OpenAI key (it uses the built-in basic notes).

If all of this works, the install is complete.

---

## B) VPS (Ubuntu 24.04, Apache, MySQL)

These commands are for a fresh Ubuntu 24.04 server with a DNS record for `meet.example.com` already pointing at it.
Run them as a user with `sudo`.

### B1. Install the packages

```bash
sudo apt update
sudo apt install -y apache2 mysql-server git unzip certbot python3-certbot-apache \
  php php-cli php-mysql php-curl php-mbstring php-gd php-zip
sudo a2enmod rewrite headers
php -v                                   # must say 8.2 or newer
php -m | grep -Ei 'pdo_mysql|curl|mbstring|gd|ctype|openssl|fileinfo|exif'
```

Ubuntu 24.04 ships PHP 8.3, which is fine. The last command should list each extension.

### B2. Get the code

```bash
sudo git clone https://github.com/<owner>/team-meeting.git /var/www/team-meeting
sudo chown -R www-data:www-data /var/www/team-meeting/storage
sudo chmod 750 /var/www/team-meeting/storage/sessions /var/www/team-meeting/storage/avatars
```

### B3. Create the database

```bash
sudo mysql
```

Then, in the MySQL prompt (replace the password with a long random one):

```sql
CREATE DATABASE smartmeet CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'smartmeet'@'localhost' IDENTIFIED BY 'REPLACE-WITH-A-LONG-RANDOM-PASSWORD';
GRANT ALL PRIVILEGES ON smartmeet.* TO 'smartmeet'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```

Import the schema:

```bash
mysql -u smartmeet -p smartmeet < /var/www/team-meeting/schema.sql
```

### B4. Configure the site

```bash
cd /var/www/team-meeting
sudo cp config.sample.php config.php
sudo nano config.php        # set db_name, db_user, db_pass and base_url (https://meet.example.com)
sudo chown root:www-data config.php
sudo chmod 640 config.php
```

Set the values as in A6, using `smartmeet` for the name, user and password you created in B3.

### B5. Create the Apache site

Create `/etc/apache2/sites-available/meet.example.com.conf`:

```apache
<VirtualHost *:80>
    ServerName meet.example.com
    DocumentRoot /var/www/team-meeting

    <Directory /var/www/team-meeting>
        AllowOverride All
        Require all granted
    </Directory>

    ErrorLog ${APACHE_LOG_DIR}/meet-error.log
    CustomLog ${APACHE_LOG_DIR}/meet-access.log combined
</VirtualHost>
```

Enable it and reload Apache:

```bash
sudo a2ensite meet.example.com.conf
sudo a2dissite 000-default.conf
sudo apache2ctl configtest
sudo systemctl reload apache2
```

### B6. Turn on HTTPS

```bash
sudo certbot --apache -d meet.example.com
```

Choose the option that redirects HTTP to HTTPS when Certbot asks. Then check that `config.php` has
`base_url` set to `https://meet.example.com`. Browsers require HTTPS for camera and microphone access.

### B7. Create the first admin

Sign up at `https://meet.example.com/register`, then:

```bash
cd /var/www/team-meeting
sudo -u www-data php bin/make-admin.php you@example.com
```

### B8. Check the install

Follow steps A9 to A11 in Part A.

---

## C) Optional integrations

Each integration is optional. Each one edits only `config.php`, and none needs a change to the code.

### TURN relay (strongly recommended for real use)

Some networks, including many corporate and mobile networks, block direct connections between browsers. People on
those networks can't hear each other unless the call goes through a TURN relay. Without TURN, the meeting still works
for everyone on ordinary home and office networks.

**Option 1: Cloudflare Realtime TURN (what SmartMeet supports out of the box).**

1. In the Cloudflare dashboard, open the Realtime (Calls) section and create a **TURN** app. Copy its **key ID**, which
   is 32 hexadecimal characters.
2. Create an **API token** with permission to generate TURN credentials for that app. Copy the token once, because
   Cloudflare does not show it again.
3. Create a JSON file **outside** the web root. On cPanel that is your home folder, for example
   `/home/youraccount/private/smartmeet-turn.json`. On a VPS use `/etc/smartmeet/turn.json`. The content is:

   ```json
   {"keyId": "0123456789abcdef0123456789abcdef", "apiToken": "paste-the-token-here"}
   ```

   Make it readable by the web server user only (`chmod 640`, owned by `root:www-data` on a VPS). The server creates a
   `turn-cache` folder next to this file, so the folder that holds it must be writable by PHP.
4. In `config.php`, set:

   ```php
   'cloudflare_turn_config' => '/home/youraccount/private/smartmeet-turn.json',
   ```

Cloudflare's interface and pricing change from time to time, so check the current Cloudflare documentation for the exact
menu names and the costs of relayed traffic.

**Option 2: your own TURN server** (for example coturn). Add it to `ice_servers` in `config.php`:

```php
'ice_servers' => [
    ['urls' => ['stun:stun.cloudflare.com:3478']],
    ['urls' => ['turn:turn.example.com:3478?transport=udp', 'turns:turn.example.com:443?transport=tcp'],
     'username' => 'your-turn-user', 'credential' => 'your-turn-password'],
],
```

Use `cloudflare_turn_config` or your own server, not both. When `cloudflare_turn_config` is set, it takes over.

### Google sign-in (optional)

Google sign-in is optional. Without it, people sign up with an email and password.

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project, or select one.
2. Open **APIs & Services → OAuth consent screen**. Choose **External**, enter an app name, a support email and a
   developer contact email, and save. The basic scopes (`openid`, `email`, `profile`) need no review. While the app is
   in **Testing**, add each person who will sign in under **Test users**, or publish the app.
3. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**.
4. Set **Application type** to **Web application**.
5. Under **Authorized redirect URIs**, add exactly:

   ```
   https://meet.example.com/auth/google/callback
   ```

   Use your own `base_url`, the same scheme (`https`), host and port.
6. Create the client and download the JSON file. Save it **outside** the web root, for example
   `/home/youraccount/private/google-oauth.json`.
7. In `config.php`, set the path:

   ```php
   'google_oauth_credentials_file' => '/home/youraccount/private/google-oauth.json',
   ```

   Alternatively, set the environment variables `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Leave both empty to hide
   the sign-in button.

To make someone a super admin through Google, add their email to `super_admin_emails`:

```php
'super_admin_emails' => ['you@example.com'],
```

They must sign in with Google using that address, and Google must have verified it.

### OpenAI key for AI notes (optional)

With no key, the AI notes use a built-in extractive engine (labelled `basic`). With a key, the notes are written by an
OpenAI model.

1. Create an API key in your OpenAI account. Set a monthly usage limit there, so a runaway integration cannot surprise
   you.
2. Put the key in `config.php`:

   ```php
   'openai_api_key' => 'paste-your-key-here',
   'ai_model' => 'gpt-4o-mini',
   ```

   You can instead set the `OPENAI_API_KEY` environment variable, which keeps the key out of the file.

**What it costs and what it sends.** Each generation sends the meeting's transcript lines, with the speaker names, to
OpenAI. The notes are regenerated during the meeting and once more when it ends, so the cost grows with the length of the
meeting. Check OpenAI's current pricing for the model you choose. Only enable the notetaker in meetings where everyone
has agreed to a transcript. The app shows that notice in the call.

If OpenAI fails, the app falls back to basic notes and logs only the error class, never the key.

### Team roster for name hints (optional)

The roster helps AI notes and spoken-task capture spell people's names the way your team does, and it recognises how
speech recognition might mishear them. It does not give anyone any permission.

```php
'team_members' => [
    ['name' => 'Alex', 'aliases' => ['alex', 'alexa']],
    ['name' => 'Sam',  'aliases' => ['sam', 'samuel']],
],
```

Use lowercase aliases, one per spelling speech recognition might produce. Leave the list empty if you don't need it.

---

## D) Cron

No cron job is needed. Signalling data is cleaned up when someone joins a meeting, and nothing else runs in the
background.

---

## E) Upgrading

SmartMeet has no installer and no migration runner yet.

1. Back up the database (in phpMyAdmin, **Export**, or `mysqldump smartmeet > backup.sql`).
2. Update the code. With Git, run `git pull` in the document root (cPanel: **Git™ Version Control → Update from
   Remote**). With a ZIP, upload the new files over the old ones, but **keep** your `config.php`, `storage/` and any
   file outside the web root.
3. Check [migrations/README.md](migrations/README.md) for any new numbered SQL files. Run only the files that are newer
   than your install, in order.
4. Check the upgrade against `schema.sql`. Re-importing `schema.sql` is safe, because every statement uses
   `IF NOT EXISTS`, but it does not add columns to tables that already exist. Compare the two.
5. Open the site and make a test call.

---

## F) Troubleshooting

**Blank page, 500 error, or "SmartMeet is not configured yet".**
- `config.php` is missing or in the wrong folder. It must sit in the same folder as `index.php`.
- The PHP version is below 8.2. In cPanel, change it under **Select PHP Version**. On a VPS, check `php -v` for the
  web server's PHP.
- A required extension is missing. Enable `pdo_mysql`, `curl`, `mbstring`, `ctype` and `openssl`. Check `php -m`.
- Read the error log. On cPanel: **Errors** or `error_log` in the document root. On a VPS:
  `sudo tail -n 50 /var/log/apache2/meet-error.log`.

**Camera or microphone is blocked.**
- The page is not on HTTPS. Browsers block camera and microphone access on plain `http://`, except on `localhost`. Finish
  step A7 or B6.
- The browser has denied the site permission. Click the lock icon in the address bar and allow **Camera** and
  **Microphone**, then reload.
- Another app is using the camera. Close it and try again.

**People can't hear each other, or the call connects and then drops.**
- Some networks block direct connections. Add a TURN relay (Part C, TURN relay). Test again from a phone on mobile data.
- Check that `ice_servers` in `config.php` is not empty and that the TURN credentials are correct.

**Subtitles are missing or say the browser can't do them.**
- Live captions use the browser's speech recognition. Use **Google Chrome** or **Microsoft Edge** on a computer. Firefox
  and most mobile browsers don't offer it.
- Allow microphone access for the site. Captions need your microphone to be on.
- Chrome uses an online speech service, so captions need an internet connection. The app then offers listener captions
  when a participant's own captions are unavailable.

**"Not Acceptable" or HTTP 406 when joining or sending data.**
- The host's ModSecurity firewall is blocking the request. SmartMeet already sends the connection details as base64
  text to avoid the most common rule, so this is usually a host-specific rule. In cPanel, open **ModSecurity™ Tools**
  and disable the rule for this domain, or ask your host to exclude `/api/meetings/` for `meet.example.com`.

**"Your session expired. Please reload the page" or you keep getting signed out.**
- `base_url` in `config.php` does not match the address you open. Use exactly `https://meet.example.com`, with no
  trailing slash, and the same scheme.
- The `storage/sessions` folder is not writable by PHP. Fix the permissions (step A8 or B2).

**Profile photos fail to upload.**
- The `gd` extension is missing, or `storage/avatars` is not writable. Enable `gd` and check the permissions.

---

## G) Security checklist

- [ ] `config.php` is **not** in git and is not in a public folder other than the document root. It holds the database
  password and any keys.
- [ ] The Google credentials JSON and the Cloudflare TURN JSON sit **outside** the web root (for example
  `/home/youraccount/private/`). Only the path goes in `config.php`.
- [ ] You changed every example value: the database password, `base_url`, the admin email and any roster names.
- [ ] The site uses HTTPS only, and the redirect in `.htaccess` is enabled.
- [ ] `storage/` is writable by PHP and not by everyone (no 777).
- [ ] Only the people who should run the server have shell access to the account.
- [ ] You back up the database. Meeting transcripts and notes are stored in it.
- [ ] You keep PHP and the operating system updated.
