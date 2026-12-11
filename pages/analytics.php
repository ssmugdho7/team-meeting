<?php
declare(strict_types=1);

// GET /analytics — overview of the meetings the signed-in user hosted (attendance, durations).
require_once APP_ROOT . '/api/_common.php';

$user = require_login();
$uid = (int)$user['id'];
$rooms = q('SELECT id, code, title, created_at, ended_at FROM meet_rooms
    WHERE host_user_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 500', [$uid])->fetchAll();
$ids = array_map(fn($r) => (int)$r['id'], $rooms);
$segs = an_segments($ids);

$meetings = [];
$guests = [];
$totalSec = 0;
foreach ($rooms as $r) {
    $rid = (int)$r['id'];
    $st = an_meeting_stats($segs[$rid] ?? []);
    foreach ($st['people'] as $p) {
        if ($p['user_id'] !== $uid) {
            $guests[$p['key']] = true;
        }
    }
    $totalSec += $st['duration'];
    $meetings[] = ['room' => $r, 'st' => $st, 'when' => $st['start'] ?? an_ts($r['created_at'])];
}
$held = array_values(array_filter($meetings, fn($m) => $m['st']['start'] !== null));
$avgPeople = $held ? array_sum(array_map(fn($m) => count($m['st']['people']), $held)) / count($held) : 0;

// Chart data (bucketed per local day in the browser).
$chart = array_map(fn($m) => ['t' => $m['when'], 'd' => $m['st']['duration'], 'n' => count($m['st']['people'])], $held);

$kpi = function (string $label, string $value, string $sub = '') {
    echo '<div class="an-kpi"><div class="an-kpi-label">' . e($label) . '</div><div class="an-kpi-value">' . e($value) . '</div>'
        . ($sub !== '' ? '<div class="an-kpi-sub">' . e($sub) . '</div>' : '') . '</div>';
};

layout_start('Analytics', [
    'head' => '<link rel="stylesheet" href="' . e(asset('/assets/analytics.css')) . '">',
    'body_class' => 'an-body',
]);
?>
<div class="an-page" id="an-overview">
  <header class="an-head">
    <div>
      <h1>Analytics</h1>
      <p class="muted small">Meetings you hosted · attendance and engagement</p>
    </div>
  </header>

  <section class="an-kpis" aria-label="Summary">
    <?php
    $kpi('Meetings hosted', number_format(count($held)), count($meetings) > count($held) ? count($meetings) . ' created' : '');
    $kpi('Total meeting time', an_dur($totalSec));
    $kpi('Unique attendees', number_format(count($guests)), 'people other than you');
    $kpi('Avg attendees', $held ? number_format($avgPeople, 1) : '–', 'per meeting, incl. you');
    ?>
  </section>

  <?php if (!$held): ?>
    <section class="an-panel an-empty">
      <h2>No meetings yet</h2>
      <p class="muted">Start a meeting and share the link. Once people join, you'll see who came, for how long, and how they took part.</p>
      <p><a class="btn btn-primary" href="<?= e(url('/')) ?>">Start a meeting</a></p>
    </section>
  <?php else: ?>
  <section class="an-panel an-chart-panel">
    <div class="an-panel-head">
      <h2>Meetings per day</h2><span class="muted small">Last 30 days · your local time</span>
    </div>
    <div class="an-chart" id="an-days" role="img" aria-label="Bar chart of meetings per day over the last 30 days"></div>
  </section>

  <section class="an-panel an-table-panel">
    <div class="an-panel-head">
      <h2>Meetings</h2><span class="muted small"><?= count($held) ?> held · select a column to sort</span>
    </div>
    <div class="an-scroll">
      <table class="an-table" data-sortable>
        <thead><tr>
          <th scope="col" data-type="text">Meeting</th>
          <th scope="col" data-type="num" aria-sort="descending">Date</th>
          <th scope="col" data-type="num" class="num">Duration</th>
          <th scope="col" data-type="num" class="num">Attendees</th>
          <th scope="col" data-type="num" class="num">Peak</th>
          <th scope="col" data-type="num" class="num">Avg min</th>
        </tr></thead>
        <tbody>
        <?php foreach ($held as $m): $r = $m['room']; $st = $m['st']; ?>
          <tr>
            <td data-v="<?= e(mb_strtolower($r['title'] !== '' ? $r['title'] : $r['code'])) ?>">
              <a href="<?= e(url('/analytics/' . $r['code'])) ?>" class="an-meeting-link"><?= e($r['title'] !== '' ? $r['title'] : 'Untitled meeting') ?></a>
              <span class="muted small an-code"><?= e($r['code']) ?></span><?= $st['live'] ? ' <span class="an-live">Live</span>' : '' ?>
            </td>
            <td data-v="<?= (int)$m['when'] ?>"><time data-ts="<?= (int)$m['when'] ?>" data-fmt="datetime"><?= e(gmdate('M j, Y H:i', (int)$m['when'])) ?> UTC</time></td>
            <td class="num" data-v="<?= $st['duration'] ?>"><?= e(an_dur($st['duration'])) ?></td>
            <td class="num" data-v="<?= count($st['people']) ?>"><?= count($st['people']) ?></td>
            <td class="num" data-v="<?= $st['peak'] ?>"><?= $st['peak'] ?></td>
            <td class="num" data-v="<?= $st['avg'] ?>"><?= number_format($st['avg'] / 60, 1) ?></td>
          </tr>
        <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  </section>
  <?php endif; ?>
</div>
<script type="application/json" id="an-data"><?= json_encode(['meetings' => $chart, 'now' => time()], JSON_HEX_TAG | JSON_HEX_AMP) ?></script>
<?php
layout_end(['scripts' => '<script src="' . e(asset('/assets/analytics.js')) . '" defer></script>']);
