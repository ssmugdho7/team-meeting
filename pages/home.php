<?php
declare(strict_types=1);

// GET / — landing: start a meeting, or join by code / link.
$user = current_user();
$recent = $user
    ? q('SELECT code, title, created_at, ended_at FROM meet_rooms WHERE host_user_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 30', [(int)$user['id']])->fetchAll()
    : [];
// Meetings in the list where this user saved private notes (in-call Notes panel) → "Notes" link.
$withNotes = $user && $recent
    ? array_flip(q("SELECT r.code FROM meet_notes n JOIN meet_rooms r ON r.id = n.room_id
        WHERE n.user_id = ? AND n.body <> '' AND r.host_user_id = ? AND r.deleted_at IS NULL", [(int)$user['id'], (int)$user['id']])->fetchAll(PDO::FETCH_COLUMN))
    : [];

csrf_token(); // start the session before any output (layout prints the token mid-page)
layout_start('Video calls for everyone', ['head' => '<link rel="stylesheet" href="' . e(asset('/assets/home.css')) . '"><link rel="stylesheet" href="' . e(asset('/assets/doodle.css')) . '">']);
?>
<div class="home <?= $user ? 'home-in' : 'home-out' ?>">
<section class="home-hero" aria-labelledby="home-title">
  <p class="home-eyebrow"><span class="home-live-dot" aria-hidden="true"></span>Free browser video calls</p>
  <h1 id="home-title">Video calls for <span class="home-hl">everyone</span></h1>
  <p class="home-lead muted">Meet face to face in your browser. Share a link, and anyone can join.</p>

  <div class="home-actions">
    <?php if ($user): ?>
      <form method="post" action="<?= e(url('/new')) ?>" class="home-new">
        <?= csrf_field() ?>
        <label for="new-title" class="sr-only">Meeting title (optional)</label>
        <input type="text" id="new-title" name="title" maxlength="120" placeholder="Meeting title (optional)" autocomplete="off">
        <button class="btn btn-primary btn-lg" type="submit"><span class="home-cam" aria-hidden="true"></span>New meeting</button>
        <label class="home-private"><input type="checkbox" name="private" value="1"> Private meeting <span class="muted">(hidden from the admin page)</span></label>
      </form>
    <?php else: ?>
      <div class="home-cta">
        <a class="btn btn-primary btn-lg" href="<?= e(url('/login?next=' . rawurlencode('/'))) ?>"><span class="home-cam" aria-hidden="true"></span>New meeting</a>
        <a class="btn btn-lg" href="<?= e(url('/register')) ?>">Create account</a>
      </div>
    <?php endif; ?>

    <form class="home-join" id="join-form" novalidate>
      <label for="join-code" class="sr-only">Enter a code or link</label>
      <span class="home-join-ic" aria-hidden="true">#</span>
      <input type="text" id="join-code" placeholder="Enter a code or link" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="join-err">
      <button class="btn" type="submit" id="join-btn" disabled>Join</button>
    </form>
    <div class="field-error" id="join-err" role="alert" aria-live="polite"></div>
  </div>
  <?php if ($user && google_oauth_enabled() && !google_oauth_linked((int)$user['id'])): ?><div class="home-google"><?php google_oauth_button('Connect Google', '/'); ?></div><?php endif; ?>
  <?php if (!$user): ?>
    <p class="muted small home-note">Sign in to start a meeting. No account needed to join.</p>
    <ul class="home-chips" aria-label="Highlights">
      <li>Runs in your browser</li><li>Share a link</li><li>Join without an account</li>
    </ul>
  <?php endif; ?>
</section>

<div class="home-doodle" aria-hidden="true"><?php readfile(APP_ROOT . '/assets/doodle.svg'); ?></div>

<?php if ($user): ?>
<div class="home-lists" id="home-lists">
  <section class="home-panel home-recent" id="meet-panel" aria-labelledby="meet-h">
    <header class="panel-head"><h2 id="meet-h">Recent meetings</h2><span class="count"><?= count($recent) ?></span></header>
    <?php if ($recent): ?>
    <ul class="recent-list scroll-y">
      <?php foreach ($recent as $r): ?>
        <li>
          <a href="<?= e(url('/' . $r['code'])) ?>" class="recent-link">
            <span class="recent-title"><?= e($r['title'] !== '' ? $r['title'] : 'Untitled meeting') ?></span>
            <span class="recent-meta muted small"><code><?= e($r['code']) ?></code> · <time datetime="<?= e(str_replace(' ', 'T', $r['created_at']) . 'Z') ?>"><?= e(gmdate('M j, Y H:i', strtotime($r['created_at'] . ' UTC'))) ?> UTC</time><?= $r['ended_at'] !== null ? ' · Ended' : '' ?></span>
          </a>
          <span class="row-actions">
            <?php if (isset($withNotes[$r['code']])): ?><a class="btn btn-ghost small notes-link" href="<?= e(url('/notes/' . $r['code'])) ?>">Notes</a><?php endif; ?>
            <button type="button" class="btn btn-ghost small copy-link" data-link="<?= e(url('/' . $r['code'])) ?>">Copy link</button>
            <form method="post" action="<?= e(url('/meetings/' . $r['code'] . '/delete')) ?>" class="inline" onsubmit="return confirm('Delete this meeting? Its link will stop working.');"><?= csrf_field() ?><button class="btn btn-ghost small btn-del">Delete</button></form>
          </span>
        </li>
      <?php endforeach; ?>
    </ul>
    <?php else: ?>
    <p class="panel-empty muted">No meetings yet. Start one above and it will show up here.</p>
    <?php endif; ?>
  </section>
</div>
<?php endif; ?>
</div>
<?php
$script = <<<'JS'
<script>
(function () {
  var form = document.getElementById('join-form'), input = document.getElementById('join-code'),
      btn = document.getElementById('join-btn'), err = document.getElementById('join-err');
  var base = (document.querySelector('meta[name="base-url"]') || {}).content || '';
  function normalise(v) {
    v = (v || '').trim();
    var m = v.match(/([a-z]{3})-?([a-z]{4})-?([a-z]{3})(?:[/?#]|$)/i);
    if (!m) { var s = v.replace(/[^a-z]/gi, ''); if (s.length === 10) m = [0, s.slice(0, 3), s.slice(3, 7), s.slice(7)]; }
    return m ? (m[1] + '-' + m[2] + '-' + m[3]).toLowerCase() : null;
  }
  input.addEventListener('input', function () { btn.disabled = input.value.trim() === ''; err.textContent = ''; });
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var code = normalise(input.value);
    if (!code) { err.textContent = 'That doesn’t look like a meeting code (e.g. abc-defg-hij).'; input.focus(); return; }
    location.href = base + '/' + code;
  });
  document.querySelectorAll('.copy-link').forEach(function (b) {
    b.addEventListener('click', function () {
      var done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy link'; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.link).then(done, function () {}); 
    });
  });
  // Pause the doodle while the tab is hidden.
  var doodle = document.querySelector('.home-doodle');
  if (doodle) document.addEventListener('visibilitychange', function () { doodle.classList.toggle('doodle-paused', document.hidden); });
  document.querySelectorAll('time[datetime]').forEach(function (t) {
    var d = new Date(t.getAttribute('datetime'));
    if (!isNaN(d)) t.textContent = d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  });
})();
</script>
JS;
layout_end(['scripts' => $script]);
