<?php
declare(strict_types=1);

// GET /analytics/{code}[.csv] (or ?format=csv) — per-meeting attendance analytics. Host or super admin only; others 404.
require_once APP_ROOT . '/api/_common.php';

$user = require_login();
$code = (string)($params['code'] ?? '');
$room = q('SELECT id, code, title, host_user_id, created_at, ended_at FROM meet_rooms WHERE code = ? AND deleted_at IS NULL', [$code])->fetch();
if (!$room || ((int)$room['host_user_id'] !== (int)$user['id'] && empty($user['is_super_admin']))) {
    abort(404, 'Page not found.');
}
$rid = (int)$room['id'];
$st = an_meeting_stats(an_segments([$rid])[$rid] ?? []);
$title = $room['title'] !== '' ? $room['title'] : 'Untitled meeting';
$min = fn(int $sec): string => number_format($sec / 60, 1, '.', '');
$iso = fn(int $ts): string => gmdate('Y-m-d\TH:i:s\Z', $ts);

// One row per person — the table and the CSV are built from the same array so they always match.
$rows = array_map(fn($p) => [
    'name' => $p['name'],
    'role' => $p['role'] === 'host' ? 'Host' : ($p['user_id'] !== null ? 'Member' : 'Guest'),
    'device' => implode(', ', $p['devices']) ?: '–',
    'joined' => $p['first'],
    'left' => $p['live'] ? null : $p['last'],
    'minutes' => $min($p['attended']),
    'pct' => (int)$p['pct'],
    'sessions' => count($p['segs']),
    'mic' => $min($p['mic']),
    'cam' => $min($p['cam']),
    'screen' => $min($p['screen']),
    'chat' => $p['chat'],
    'reaction' => $p['reaction'],
    'hand' => $p['hand'],
    'caption' => $p['caption'],
], $st['people']);

if (!empty($params['csv']) || ($_GET['format'] ?? '') === 'csv') {
    $cell = function ($v): string {
        $v = (string)$v;
        if ($v !== '' && strpbrk($v[0], "=+-@\t\r") !== false && !is_numeric($v)) {
            $v = "'" . $v; // spreadsheet formula injection guard
        }
        return '"' . str_replace('"', '""', $v) . '"';
    };
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="meeting-' . $room['code'] . '-participants.csv"');
    header('Cache-Control: no-store');
    $out = [['Name', 'Role', 'Device', 'Joined (UTC)', 'Left (UTC)', 'Minutes attended', '% of meeting', 'Sessions',
        'Mic-on min', 'Cam-on min', 'Screen-share min', 'Chats', 'Reactions', 'Hand raises', 'Caption lines']];
    foreach ($rows as $r) {
        $out[] = [$r['name'], $r['role'], $r['device'], $iso($r['joined']), $r['left'] === null ? 'in meeting' : $iso($r['left']),
            $r['minutes'], $r['pct'], $r['sessions'], $r['mic'], $r['cam'], $r['screen'], $r['chat'], $r['reaction'], $r['hand'], $r['caption']];
    }
    echo "\xEF\xBB\xBF" . implode("\r\n", array_map(fn($l) => implode(',', array_map($cell, $l)), $out)) . "\r\n";
    exit;
}

$guestsN = count(array_filter($st['people'], fn($p) => $p['role'] !== 'host'));
$kpi = function (string $label, string $value, string $sub = '', string $extra = '') {
    echo '<div class="an-kpi"><div class="an-kpi-label">' . e($label) . '</div><div class="an-kpi-value">' . e($value) . '</div>'
        . ($sub !== '' ? '<div class="an-kpi-sub">' . e($sub) . '</div>' : '') . $extra . '</div>';
};
$data = [
    'start' => $st['start'], 'end' => $st['end'], 'live' => $st['live'], 'series' => $st['series'],
    'people' => array_map(fn($p) => ['name' => $p['name'], 'host' => $p['role'] === 'host', 'segs' => $p['segs'],
        'live' => $p['live'], 'attended' => $p['attended']], $st['people']),
];

layout_start('Analytics · ' . $title, [
    'head' => '<link rel="stylesheet" href="' . e(asset('/assets/analytics.css')) . '">',
    'body_class' => 'an-body',
]);
?>
<div class="an-page" id="an-meeting">
  <header class="an-head">
    <div class="an-head-main">
      <a href="<?= e(url('/analytics')) ?>" class="an-back small">← All meetings</a>
      <h1><?= e($title) ?> <?= $st['live'] ? '<span class="an-live">Live</span>' : '' ?></h1>
      <p class="muted small"><span class="an-code"><?= e($room['code']) ?></span>
        <?php if ($st['start'] !== null): ?> · <time data-ts="<?= $st['start'] ?>" data-fmt="datetime"><?= e(gmdate('M j, Y H:i', $st['start'])) ?> UTC</time>
        – <time data-ts="<?= $st['end'] ?>" data-fmt="time"><?= e(gmdate('H:i', $st['end'])) ?></time><?php endif; ?></p>
    </div>
    <?php if ($rows): ?>
      <a class="btn an-csv" href="<?= e(url('/analytics/' . $room['code'] . '.csv')) ?>" download>Export CSV</a>
    <?php endif; ?>
  </header>

  <section class="an-kpis" aria-label="Summary">
    <?php
    $kpi('Duration', an_dur($st['duration']), 'first in → last out');
    $kpi('Attendees', (string)count($st['people']), $guestsN . ' besides the host');
    $kpi('Peak concurrent', (string)$st['peak']);
    $kpi('Avg attendance', $rows ? an_dur($st['avg']) : '–', 'median ' . ($rows ? an_dur($st['median']) : '–'));
    $kpi('Chat messages', (string)$st['chat']);
    $kpi('Reactions', (string)$st['reaction']);
    $kpi('Hand raises', (string)$st['hand']);
    if ($st['caption'] > 0) {
        $kpi('Caption lines', (string)$st['caption']);
    }
    ?>
  </section>

  <?php if (!$rows): ?>
    <section class="an-panel an-empty">
      <h2>Nobody has joined yet</h2>
      <p class="muted">Share the meeting link <a href="<?= e(url('/' . $room['code'])) ?>"><?= e(url('/' . $room['code'])) ?></a>. Attendance shows up here as soon as people join.</p>
    </section>
  <?php else: ?>
  <div class="an-charts">
    <section class="an-panel an-chart-panel an-timeline-panel">
      <div class="an-panel-head"><h2>Attendance timeline</h2><span class="muted small">each bar = time in the call · gaps = left &amp; rejoined</span></div>
      <div class="an-chart an-chart-scroll" id="an-timeline" role="img" aria-label="Attendance timeline per participant; values in the participants table"></div>
    </section>
    <section class="an-panel an-chart-panel">
      <div class="an-panel-head"><h2>People in the call</h2><span class="muted small">peak <?= $st['peak'] ?></span></div>
      <div class="an-chart" id="an-concurrent" role="img" aria-label="Area chart of concurrent participants over time; peak <?= $st['peak'] ?>"></div>
    </section>
  </div>

  <section class="an-panel an-table-panel">
    <div class="an-panel-head"><h2>Participants</h2><span class="muted small"><?= count($rows) ?> people · <?= $st['sessions'] ?> sessions · select a column to sort</span></div>
    <div class="an-scroll">
      <table class="an-table" data-sortable id="an-participants">
        <thead><tr>
          <th scope="col" data-type="text">Name</th>
          <th scope="col" data-type="text">Role</th>
          <th scope="col" data-type="text">Device</th>
          <th scope="col" data-type="num" aria-sort="ascending">Joined</th>
          <th scope="col" data-type="num">Left</th>
          <th scope="col" data-type="num" class="num">Minutes</th>
          <th scope="col" data-type="num" class="num">% of meeting</th>
          <th scope="col" data-type="num" class="num">Sessions</th>
          <th scope="col" data-type="num" class="num">Mic min</th>
          <th scope="col" data-type="num" class="num">Cam min</th>
          <th scope="col" data-type="num" class="num">Screen min</th>
          <th scope="col" data-type="num" class="num">Chats</th>
          <th scope="col" data-type="num" class="num">Reactions</th>
          <th scope="col" data-type="num" class="num">Hands</th>
          <th scope="col" data-type="num" class="num">Captions</th>
        </tr></thead>
        <tbody>
        <?php foreach ($rows as $r): ?>
          <tr>
            <td data-v="<?= e(mb_strtolower($r['name'])) ?>" class="an-name"><?= e($r['name']) ?></td>
            <td data-v="<?= e($r['role']) ?>"><span class="an-role an-role-<?= e(strtolower($r['role'])) ?>"><?= e($r['role']) ?></span></td>
            <td data-v="<?= e($r['device']) ?>" class="an-device"><?= e($r['device']) ?></td>
            <td data-v="<?= $r['joined'] ?>"><time data-ts="<?= $r['joined'] ?>" data-fmt="time"><?= e(gmdate('H:i:s', $r['joined'])) ?></time></td>
            <td data-v="<?= $r['left'] ?? PHP_INT_MAX ?>"><?php if ($r['left'] === null): ?><span class="an-live">In call</span><?php else: ?><time data-ts="<?= $r['left'] ?>" data-fmt="time"><?= e(gmdate('H:i:s', $r['left'])) ?></time><?php endif; ?></td>
            <td class="num" data-v="<?= e($r['minutes']) ?>"><?= e($r['minutes']) ?></td>
            <td class="num" data-v="<?= $r['pct'] ?>"><span class="an-pct"><span class="an-pct-bar" style="width:<?= $r['pct'] ?>%"></span></span><?= $r['pct'] ?>%</td>
            <td class="num" data-v="<?= $r['sessions'] ?>"><?= $r['sessions'] ?></td>
            <td class="num" data-v="<?= e($r['mic']) ?>"><?= e($r['mic']) ?></td>
            <td class="num" data-v="<?= e($r['cam']) ?>"><?= e($r['cam']) ?></td>
            <td class="num" data-v="<?= e($r['screen']) ?>"><?= e($r['screen']) ?></td>
            <td class="num" data-v="<?= $r['chat'] ?>"><?= $r['chat'] ?></td>
            <td class="num" data-v="<?= $r['reaction'] ?>"><?= $r['reaction'] ?></td>
            <td class="num" data-v="<?= $r['hand'] ?>"><?= $r['hand'] ?></td>
            <td class="num" data-v="<?= $r['caption'] ?>"><?= $r['caption'] ?></td>
          </tr>
        <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  </section>
  <?php endif; ?>
</div>
<script type="application/json" id="an-data"><?= json_encode($data, JSON_HEX_TAG | JSON_HEX_AMP) ?></script>
<?php
layout_end(['scripts' => '<script src="' . e(asset('/assets/analytics.js')) . '" defer></script>']);
