<?php
declare(strict_types=1);

// GET /admin — super admins only: live meetings (with Observe) and the observer access log.
// Private meetings are never listed here, and no admin can observe them (see api/join.php).
require_once APP_ROOT . '/api/_common.php'; // MEET_STALE_SEC

$me = require_login();
if (empty($me['is_super_admin'])) {
    abort(403, 'Only super admins can open this page.');
}

// Live = at least one participant is currently in the call (joined and seen recently).
$live = q("SELECT r.id, r.code, r.title, r.created_at, u.name AS host_name, u.email AS host_email,
        (SELECT COUNT(*) FROM meet_participants p WHERE p.room_id = r.id AND p.status = 'joined'
            AND p.last_seen >= UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC . " SECOND) AS live_now
    FROM meet_rooms r JOIN users u ON u.id = r.host_user_id
    WHERE r.ended_at IS NULL AND r.deleted_at IS NULL AND r.is_private = 0
      AND EXISTS (SELECT 1 FROM meet_participants p WHERE p.room_id = r.id AND p.status = 'joined'
            AND p.last_seen >= UTC_TIMESTAMP() - INTERVAL " . MEET_STALE_SEC . " SECOND)
    ORDER BY live_now DESC, r.id DESC LIMIT 200")->fetchAll();

// Observer access log: every time a super admin joined a meeting as an observer (attendance rows with role 'observer').
$observers = q("SELECT p.joined_at, p.admitted_at, p.left_at, p.last_seen, p.status, p.device,
        r.code, r.title, r.ended_at, u.name AS admin_name, u.email AS admin_email
    FROM meet_participants p JOIN meet_rooms r ON r.id = p.room_id LEFT JOIN users u ON u.id = p.user_id
    WHERE p.role = 'observer' AND r.is_private = 0
    ORDER BY p.id DESC LIMIT 200")->fetchAll();

$fmt = fn(?string $utc): string => $utc === null ? '–' : gmdate('M j, Y H:i', strtotime($utc . ' UTC')) . ' UTC';

layout_start('Admin', [
    'head' => '<style>
.admin-page { display: grid; gap: 22px; }
.admin-page h1 { margin: 0; }
.admin-page h2 { margin: 0 0 8px; font-size: 18px; }
.admin-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.admin-table th, .admin-table td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line, rgba(127,127,127,.25)); vertical-align: top; }
.admin-table th { font-weight: 600; }
.admin-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.admin-live { color: var(--primary, #2563eb); font-weight: 600; }
.admin-scroll { overflow-x: auto; }
</style>',
]);
?>
<div class="admin-page">
  <header>
    <h1>Admin</h1>
    <p class="muted small"><?= count($live) ?> live meeting<?= count($live) === 1 ? '' : 's' ?> · <?= count($observers) ?> observer visit<?= count($observers) === 1 ? '' : 's' ?> in the log</p>
  </header>

  <section class="card" aria-labelledby="live-h">
    <h2 id="live-h">Live meetings</h2>
    <?php if (!$live): ?>
      <p class="muted">No meetings are live right now. Private meetings are never shown here.</p>
    <?php else: ?>
      <div class="admin-scroll">
      <table class="admin-table">
        <thead><tr><th scope="col">Meeting</th><th scope="col">Host</th><th scope="col">Started</th><th scope="col">In call</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>
        <?php foreach ($live as $m): $link = url('/' . $m['code']); ?>
          <tr>
            <td>
              <div><?= e($m['title'] !== '' ? $m['title'] : 'Untitled meeting') ?></div>
              <div class="muted small"><a href="<?= e($link) ?>" target="_blank" rel="noopener"><?= e($m['code']) ?></a></div>
            </td>
            <td><?= e($m['host_name']) ?><div class="muted small"><?= e($m['host_email']) ?></div></td>
            <td><?= e($fmt($m['created_at'])) ?></td>
            <td class="admin-live"><?= (int)$m['live_now'] ?></td>
            <td>
              <div class="admin-actions">
                <a class="btn btn-primary" href="<?= e($link . '?observe=1') ?>" target="_blank" rel="noopener">Observe</a>
                <button type="button" class="btn js-copy" data-copy="<?= e($link) ?>">Copy link</button>
                <a class="btn" href="<?= e(url('/analytics/' . $m['code'])) ?>" target="_blank" rel="noopener">Analytics</a>
              </div>
            </td>
          </tr>
        <?php endforeach; ?>
        </tbody>
      </table>
      </div>
    <?php endif; ?>
  </section>

  <section class="card" aria-labelledby="log-h">
    <h2 id="log-h">Observer access log</h2>
    <?php if (!$observers): ?>
      <p class="muted">Nobody has observed a meeting yet.</p>
    <?php else: ?>
      <div class="admin-scroll">
      <table class="admin-table">
        <thead><tr><th scope="col">Admin</th><th scope="col">Meeting</th><th scope="col">Joined (UTC)</th><th scope="col">Left (UTC)</th><th scope="col">Device</th></tr></thead>
        <tbody>
        <?php foreach ($observers as $o): ?>
          <tr>
            <td><?= e($o['admin_name'] ?? 'Unknown') ?><div class="muted small"><?= e($o['admin_email'] ?? '') ?></div></td>
            <td><?= e($o['title'] !== '' ? $o['title'] : $o['code']) ?><div class="muted small"><?= e($o['code']) ?></div></td>
            <td><?= e($fmt($o['admitted_at'] ?? $o['joined_at'])) ?></td>
            <td><?= $o['left_at'] !== null || $o['ended_at'] !== null ? e($fmt($o['left_at'] ?? $o['last_seen'])) : '<span class="muted">in call</span>' ?></td>
            <td class="muted small"><?= e((string)$o['device']) ?></td>
          </tr>
        <?php endforeach; ?>
        </tbody>
      </table>
      </div>
    <?php endif; ?>
  </section>
</div>
<?php
$script = <<<'JS'
<script>
document.querySelectorAll('.js-copy').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var text = btn.getAttribute('data-copy');
    var done = function () { var t = btn.textContent; btn.textContent = 'Copied!'; setTimeout(function () { btn.textContent = t; }, 1500); };
    var fallback = function () {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) {} ta.remove();
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  });
});
</script>
JS;
layout_end(['scripts' => $script]);
