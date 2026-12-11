<?php
declare(strict_types=1);

// GET /notes/{code}[?download=1] — the signed-in user's own private notes for one meeting (after the call).
// Same access rule as api/notes.php: the user must be (or have been) a participant of that room. Others get 404.
$user = require_login();
$code = (string)($params['code'] ?? '');
$room = valid_meeting_code($code)
    ? q('SELECT id, code, title, created_at FROM meet_rooms WHERE code = ? AND deleted_at IS NULL', [$code])->fetch()
    : false;
$uid = (int)$user['id'];
if (!$room || !q('SELECT 1 FROM meet_participants WHERE room_id = ? AND user_id = ? LIMIT 1', [(int)$room['id'], $uid])->fetchColumn()) {
    abort(404, 'Page not found.');
}
$note = q('SELECT body, updated_at FROM meet_notes WHERE room_id = ? AND user_id = ?', [(int)$room['id'], $uid])->fetch() ?: null;
$body = $note ? (string)$note['body'] : '';
$title = $room['title'] !== '' ? $room['title'] : 'Meeting ' . $room['code'];

if (($_GET['download'] ?? '') === '1') {
    $md = '# ' . str_replace(["\r", "\n"], ' ', $title) . "\n\n"
        . '_Meeting ' . $room['code'] . ' · ' . gmdate('M j, Y H:i', strtotime($room['created_at'] . ' UTC')) . " UTC_\n\n"
        . str_replace("\r\n", "\n", $body) . "\n";
    header('Content-Type: text/markdown; charset=utf-8');
    header('Content-Disposition: attachment; filename="notes-' . $room['code'] . '.md"');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: private, no-store');
    echo $md;
    exit;
}

// Action items, extracted the same way as in the call (lines starting with "Action:").
$actions = [];
foreach (preg_split('/\r\n|\n|\r/', $body) as $line) {
    if (preg_match('/^\s*(?:[-*]\s+)?action:\s*(.+)$/i', $line, $m)) {
        $actions[] = trim($m[1]);
    }
}

header('Cache-Control: private, no-store');
csrf_token();
$css = <<<'CSS'
<style>
.notes-page { width: 100%; max-width: 1100px; margin: 0 auto; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 14px; }
.np-head { flex: none; display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.np-title { min-width: 0; }
.np-title h1 { margin: 2px 0; font-size: clamp(22px, 3vw, 28px); overflow-wrap: anywhere; }
.np-title p { margin: 0; }
.np-actions { display: flex; gap: 8px; }
.np-grid { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 14px; }
.np-grid > :only-child { grid-column: 1 / -1; }
.np-body-card, .np-side { min-height: 0; overflow: auto; }
.np-body { white-space: pre-wrap; overflow-wrap: anywhere; font: 15px/1.6 var(--font); }
.np-side h2 { margin: 0 0 8px; font-size: 16px; display: flex; align-items: center; gap: 8px; }
.np-side .count { font-size: 12px; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--primary-soft); color: var(--primary); display: inline-grid; place-items: center; }
.np-action-list { margin: 0; padding-left: 20px; display: grid; gap: 6px; overflow-wrap: anywhere; }
@media (max-width: 760px) { .np-grid { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; } .np-side { max-height: 30vh; } }
</style>
CSS;
$aiCfg = json_encode(['code' => $room['code'], 'title' => $title], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

layout_start('Notes · ' . $title, ['head' => $css . '<link rel="stylesheet" href="' . e(asset('/assets/notes.css')) . '">']);
?>
<div class="notes-page">
  <header class="np-head">
    <div class="np-title">
      <p class="muted small"><a href="<?= e(url('/')) ?>">Home</a> · Meeting notes</p>
      <h1><?= e($title) ?></h1>
      <p class="muted small"><code><?= e($room['code']) ?></code><?php if ($note): ?> · Your notes last saved <time datetime="<?= e(str_replace(' ', 'T', $note['updated_at']) . 'Z') ?>"><?= e(gmdate('M j, Y H:i', strtotime($note['updated_at'] . ' UTC'))) ?> UTC</time><?php endif; ?></p>
    </div>
  </header>

  <!-- AI summary, transcript and talk time (filled by assets/notes.js from the meeting's AI notes API) -->
  <section class="card np-ai" id="np-ai" aria-labelledby="np-ai-h" aria-busy="true">
    <div class="np-ai-head">
      <h2 id="np-ai-h">AI summary</h2>
      <span class="np-ai-status" id="np-ai-status" role="status" aria-live="polite">Loading…</span>
      <div class="np-actions">
        <button type="button" class="btn" id="np-ai-copy" disabled>Copy summary</button>
        <button type="button" class="btn btn-primary" id="np-ai-download" disabled>Download summary .md</button>
      </div>
    </div>
    <p class="np-ai-badge hidden" id="np-ai-basic">Basic notes — AI summary unavailable</p>
    <div class="np-ai-body" id="np-ai-body"></div>
  </section>

  <div class="np-row">
    <section class="card np-tx" aria-labelledby="np-tx-h">
      <div class="np-tx-head">
        <h2 id="np-tx-h">Transcript</h2>
        <label for="np-tx-search" class="sr-only">Search transcript</label>
        <input type="search" id="np-tx-search" class="np-search" placeholder="Search transcript" autocomplete="off" spellcheck="false">
      </div>
      <div class="np-tx-list" id="np-tx" role="log" aria-label="Transcript"></div>
      <p class="np-muted" id="np-tx-empty" hidden></p>
    </section>
    <section class="card np-talk" aria-labelledby="np-talk-h">
      <h2 id="np-talk-h">Talk time</h2>
      <div id="np-talk"><p class="np-muted">Loading…</p></div>
    </section>
  </div>

  <h2 class="np-sec-h" id="np-priv-h">Your private notes</h2>
  <?php if ($body !== ''): ?>
    <div class="np-actions np-priv-actions">
      <button type="button" class="btn" id="np-copy">Copy notes</button>
      <a class="btn" id="np-download" href="<?= e(url('/notes/' . $room['code'] . '?download=1')) ?>" download>Download notes .md</a>
    </div>
  <?php endif; ?>
  <?php if ($body === ''): ?>
    <div class="card np-empty"><p class="muted">You didn't save any notes in this meeting.</p></div>
  <?php else: ?>
  <div class="np-grid">
    <section class="card np-body-card" aria-label="Notes">
      <div class="np-body" id="np-body"><?= str_replace(["\r\n", "\r", "\n"], '<br>', e($body)) /* escaped text; <br> line breaks (pre-wrap keeps indentation) */ ?></div>
    </section>
    <?php if ($actions): ?>
    <aside class="card np-side" aria-labelledby="np-actions-h">
      <h2 id="np-actions-h">Action items <span class="count"><?= count($actions) ?></span></h2>
      <ul class="np-action-list">
        <?php foreach ($actions as $a): ?><li><?= e($a) ?></li><?php endforeach; ?>
      </ul>
    </aside>
    <?php endif; ?>
  </div>
  <?php endif; ?>
  <script type="application/json" id="np-text"><?= json_encode($body, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
  <script type="application/json" id="np-ai-cfg"><?= $aiCfg ?></script>
</div>
<?php
layout_end(['scripts' => '<script src="' . e(asset('/assets/notes.js')) . '"></script>']);
