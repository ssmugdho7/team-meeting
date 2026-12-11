<?php
declare(strict_types=1);

/** GET /{code} — green room (pre-join) + in-call client. All interactivity lives in assets/room.js. */

$code = (string)($params['code'] ?? '');
$room = meeting_by_code($code);

if (!$room) {
    http_response_code(404);
    layout_start('Meeting not found');
    ?>
    <div class="card narrow center">
      <h1>Check your meeting code</h1>
      <p class="muted">We couldn't find a meeting with the code <strong><?= e($code) ?></strong>. Make sure you entered the correct link or code.</p>
      <p><a class="btn btn-primary" href="<?= e(url('/')) ?>">Return to home screen</a></p>
    </div>
    <?php
    layout_end();
    return;
}

if (!empty($room['ended_at'])) {
    layout_start('Meeting ended');
    ?>
    <div class="card narrow center">
      <h1>This meeting has ended</h1>
      <p class="muted"><?= $room['title'] !== '' ? e($room['title']) . ' · ' : '' ?>Hosted by <?= e($room['host_name']) ?></p>
      <p><a class="btn btn-primary" href="<?= e(url('/')) ?>">Return to home screen</a></p>
    </div>
    <?php
    layout_end();
    return;
}

$user = current_user();
$canObserve = $user !== null && !empty($user['is_super_admin']) && empty($room['is_private']);
$observe = $canObserve && ($_GET['observe'] ?? '') === '1';
$title = $room['title'] !== '' ? $room['title'] : 'Meeting ' . $room['code'];
// Team roster for SmartNotes' name matching: config 'team_members' = [['name' => 'Alex', 'aliases' => ['alex', 'alexa']], ...].
// Only well-formed entries reach the page; the JSON below is HEX-encoded, so names cannot break out of the script tag.
$roster = [];
foreach ((array)(config('team_members') ?? []) as $member) {
    if (!is_array($member) || !is_string($member['name'] ?? null) || trim($member['name']) === '') continue;
    $aliases = [];
    foreach ((array)($member['aliases'] ?? []) as $alias) {
        if (is_string($alias) && trim($alias) !== '') $aliases[] = mb_substr(trim($alias), 0, 60);
    }
    $roster[] = ['name' => mb_substr(trim($member['name']), 0, 60), 'aliases' => $aliases];
}
$cfg = [
    'code' => $room['code'],
    'title' => $title,
    'host_name' => $room['host_name'],
    'can_observe' => $canObserve,
    'observer' => $observe,
    'is_host' => !$observe && $user !== null && (int)$user['id'] === (int)$room['host_user_id'],
    'user' => $user ? ['id' => (int)$user['id'], 'name' => $user['name']] : null,
    'me_avatar' => $user && function_exists('avatar_url') ? avatar_url((int)$user['id'], (int)($user['avatar_version'] ?? 0)) : null,
    'max' => (int)(config('max_participants') ?: 8),
    'knock' => (bool)$room['knock'],
    'base' => rtrim((string)config('base_url'), '/'),
    'home' => url('/'),
    'login' => url('/login?next=' . rawurlencode('/' . $room['code'])),
    'link' => url('/' . $room['code']),
    'app' => (string)config('app_name'),
    'team_members' => $roster,
];
$json = json_encode($cfg, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

layout_start($title, [
    'bare' => true,
    'body_class' => 'room-body',
    'head' => '<link rel="stylesheet" href="' . e(asset('/assets/room.css')) . '">',
]);
?>
<script type="application/json" id="room-config"><?= $json ?></script>
<div id="app" class="room" data-view="green">

  <!-- ============ GREEN ROOM ============ -->
  <section id="green" class="green" aria-label="Join meeting">
    <header class="green-top">
      <a class="brand" href="<?= e(url('/')) ?>"><span class="brand-mark" aria-hidden="true"></span><?= e((string)config('app_name')) ?></a>
      <div class="green-user">
        <?php if ($user): ?>
          <span class="muted small hide-sm"><?= e($user['name']) ?></span>
          <div class="pop-wrap gr-photo-wrap">
            <button type="button" class="avatar-sm av-btn" id="gr-avatar" aria-haspopup="true" aria-expanded="false" aria-label="Profile photo" title="Change profile photo"><span class="av-c"><b class="av-l"><?= e(mb_strtoupper(mb_substr($user['name'], 0, 1))) ?></b><img alt="" hidden></span></button>
            <div class="gr-pop hidden" id="gr-photo-pop" role="menu" aria-label="Profile photo">
              <button type="button" role="menuitem" class="photo-change">Change profile photo</button>
              <button type="button" role="menuitem" class="photo-remove hidden">Remove profile photo</button>
            </div>
          </div>
        <?php else: ?>
          <a class="btn btn-ghost" href="<?= e($cfg['login']) ?>">Sign in</a>
        <?php endif; ?>
      </div>
    </header>

    <div class="green-main">
      <div class="preview-col">
        <div class="preview" id="preview">
          <video id="preview-video" class="mirror" autoplay playsinline muted></video>
          <div class="preview-off" id="preview-off"><div class="avatar"><span class="av-c"><b class="av-l"></b><img alt="" hidden></span><span class="po-text">Camera is off</span></div></div>
          <div class="preview-name" id="preview-name"></div>
          <div class="preview-hint hidden" id="preview-hint" role="status"></div>
          <div class="preview-controls">
            <button type="button" class="round-btn" id="gr-mic" aria-pressed="true" aria-label="Turn off microphone" title="Turn off microphone (Ctrl+D)"></button>
            <button type="button" class="round-btn" id="gr-cam" aria-pressed="true" aria-label="Turn off camera" title="Turn off camera (Ctrl+E)"></button>
          </div>
          <div class="level" id="gr-level" aria-hidden="true"><i></i><i></i><i></i></div>
        </div>
        <div class="devices" id="devices">
          <label class="device"><span class="sr-only">Microphone</span><span class="device-ico" data-icon="mic"></span><select id="sel-mic" aria-label="Microphone"></select></label>
          <label class="device" id="spk-wrap"><span class="sr-only">Speaker</span><span class="device-ico" data-icon="speaker"></span><select id="sel-spk" aria-label="Speaker"></select></label>
          <label class="device"><span class="sr-only">Camera</span><span class="device-ico" data-icon="cam"></span><select id="sel-cam" aria-label="Camera"></select></label>
        </div>
      </div>

      <div class="join-col">
        <div class="join-box" id="join-box">
          <h1 id="join-heading"><?= $observe ? 'Join as observer?' : 'Ready to join?' ?></h1>
          <p class="join-title" id="join-title"><?= e($title) ?></p>
          <p class="join-count muted" id="join-count" aria-live="polite">&nbsp;</p>
          <?php if ($observe): ?>
            <p class="observer-explainer">Everyone will see <strong>Admin observing</strong>; your name and profile photo stay hidden. Your camera, microphone and screen sharing stay off.</p>
          <?php elseif ($canObserve): ?>
            <p><a href="<?= e(url('/' . $room['code'] . '?observe=1')) ?>">Join as observer</a></p>
          <?php endif; ?>
          <form id="join-form" class="join-form" autocomplete="off" novalidate>
            <?php if (!$user): ?>
              <label for="join-name" class="sr-only">Your name</label>
              <input type="text" id="join-name" maxlength="60" placeholder="What's your name?" required>
            <?php endif; ?>
            <div class="join-actions">
              <button type="submit" class="btn btn-primary btn-lg" id="join-btn"><?= $observe ? 'Join as observer' : 'Join now' ?></button>
              <button type="button" class="btn btn-outline" id="copy-link-btn">Copy link</button>
            </div>
            <p class="field-error" id="join-error" role="alert"></p>
          </form>
        </div>

        <div class="wait-box hidden" id="wait-box" aria-live="polite">
          <div class="spinner" aria-hidden="true"></div>
          <h1 id="wait-heading">Asking to join…</h1>
          <p class="muted" id="wait-text">You'll join the call when someone lets you in</p>
          <button type="button" class="btn btn-outline" id="wait-cancel">Cancel</button>
        </div>
      </div>
    </div>
  </section>

  <!-- ============ IN CALL ============ -->
  <section id="call" class="call hidden" aria-label="Meeting">
    <div class="banner hidden" id="banner" role="status"><span class="spinner-sm" aria-hidden="true"></span><span id="banner-text">Reconnecting…</span></div>
    <div class="observer-notice hidden" id="observer-notice" role="status" aria-live="polite"></div>
    <div class="call-body">
      <div class="stage-wrap" id="stage-wrap">
        <div class="stage hidden" id="stage"></div>
        <div class="grid" id="grid"></div>
      </div>
      <aside class="panel hidden" id="panel" aria-labelledby="panel-title">
        <div class="panel-resize" id="panel-resize" role="separator" tabindex="0" aria-label="Resize panel (drag or arrow keys; double-click to reset)" title="Drag to resize · double-click to reset"></div>
        <div class="panel-head">
          <h2 id="panel-title">Panel</h2>
          <button type="button" class="icon-btn" id="panel-close" aria-label="Close panel"></button>
        </div>
        <div class="panel-body" id="panel-people" hidden></div>
        <div class="panel-body chat" id="panel-chat" hidden>
          <p class="chat-note">Messages can only be seen by people in the call.</p>
          <ol class="chat-list" id="chat-list" aria-live="polite"></ol>
          <div class="chat-to-row" id="chat-to-row">
            <label for="chat-to">To:</label>
            <select id="chat-to" aria-describedby="chat-to-note"><option value="">Everyone</option></select>
          </div>
          <p class="chat-to-note" id="chat-to-note" role="status" hidden></p>
          <form class="chat-form" id="chat-form" autocomplete="off">
            <label for="chat-input" class="sr-only" id="chat-input-label">Send a message to everyone</label>
            <input type="text" id="chat-input" maxlength="2000" placeholder="Send a message">
            <button type="submit" class="icon-btn" id="chat-send" aria-label="Send message"></button>
          </form>
        </div>
        <div class="panel-body" id="panel-info" hidden></div>
        <div class="panel-body ai" id="panel-ai" hidden>
          <p class="ai-consent" id="ai-consent">A Notetaker is transcribing this call. Everyone in the call can see the transcript and the AI notes.</p>
          <div class="ai-off" id="ai-off">
            <p class="ai-off-text">Transcribes everyone's speech into notes and an AI summary. Everyone in the call will see it's on.</p>
            <button type="button" class="ai-off-btn" id="ai-enable">Turn on notetaker</button>
          </div>
          <div class="ai-body" id="ai-body">
          <section class="ai-card" aria-labelledby="ai-sum-h">
            <div class="ai-card-head">
              <h3 id="ai-sum-h">AI summary</h3>
              <span class="ai-updated" id="ai-updated" role="status" aria-live="polite"></span>
              <button type="button" class="nt-btn" id="ai-refresh">Refresh</button>
              <button type="button" class="nt-btn" id="ai-toggle">Turn off</button>
            </div>
            <p class="ai-badge hidden" id="ai-basic">Basic notes — AI summary unavailable</p>
            <div class="ai-tools">
              <button type="button" class="nt-btn" id="ai-copy">Copy notes</button>
              <button type="button" class="nt-btn" id="ai-to-notes">Add action items to my Notes</button>
            </div>
            <div class="ai-sum" id="ai-sum"><p class="ai-empty" id="ai-empty">Loading…</p></div>
          </section>
          <section class="ai-tx-sec" aria-labelledby="ai-tx-h">
            <div class="ai-tx-head">
              <h3 id="ai-tx-h">Transcript</h3>
              <label for="ai-search" class="sr-only">Search transcript</label>
              <input type="search" id="ai-search" class="ai-search" placeholder="Search transcript" autocomplete="off" spellcheck="false">
            </div>
            <div class="ai-tx-wrap">
              <div class="ai-tx" id="ai-tx" role="log" aria-label="Transcript"></div>
              <button type="button" class="ai-jump hidden" id="ai-jump">Jump to live ↓</button>
            </div>
            <p class="ai-tx-empty" id="ai-tx-empty">No speech captured yet. Turn on captions (CC) to transcribe your own voice.</p>
          </section>
          </div>
        </div>
        <div class="panel-body notes" id="panel-notes" hidden>
          <p class="notes-note" id="notes-note">Only you can see these notes.</p>
          <div class="notes-auto" id="notes-auto" data-state="idle">
            <span class="na-dot" aria-hidden="true"></span>
            <span class="na-auto-text" id="notes-auto-text">Auto-capturing tasks from speech</span>
            <button type="button" class="switch" id="notes-auto-sw" role="switch" aria-checked="true" aria-labelledby="notes-auto-text"></button>
          </div>
          <?php if (!$user): ?><p class="notes-hint" id="notes-hint">Sign in to keep notes after the call. For now, notes are saved on this device only.</p><?php endif; ?>
          <div class="notes-tools" role="toolbar" aria-label="Note helpers" aria-controls="notes-input">
            <button type="button" class="nt-btn" id="nt-time" title="Insert the elapsed meeting time">Timestamp</button>
            <button type="button" class="nt-btn nt-tag" data-tag="Action" title="New line starting with Action:">Action</button>
            <button type="button" class="nt-btn nt-tag" data-tag="Decision" title="New line starting with Decision:">Decision</button>
            <button type="button" class="nt-btn nt-tag" data-tag="Question" title="New line starting with Question:">Question</button>
            <span class="nt-cap-wrap" id="nt-cap-wrap" title="No captions received yet. Turn on captions (CC) to use this."><button type="button" class="nt-btn" id="nt-cap" disabled aria-describedby="nt-cap-why">Add last caption</button></span>
            <span class="sr-only" id="nt-cap-why">No captions received yet</span>
            <button type="button" class="nt-btn" id="nt-calc" aria-expanded="false" aria-controls="notes-calc" title="Calculator. Tip: type a sum ending in = in your notes, e.g. 12*3=">Calculator</button>
          </div>
          <div class="notes-calc" id="notes-calc" hidden>
            <label for="calc-in" class="sr-only">Calculation</label>
            <div class="calc-row"><input id="calc-in" class="calc-in" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="e.g. (120+80)*15%"><output id="calc-out" class="calc-out" for="calc-in" aria-live="polite"></output></div>
            <div class="calc-keys" id="calc-keys"><button type="button">7</button><button type="button">8</button><button type="button">9</button><button type="button" data-k="/">÷</button><button type="button" data-k="C" class="calc-fn">C</button><button type="button">4</button><button type="button">5</button><button type="button">6</button><button type="button" data-k="*">×</button><button type="button" data-k="back" class="calc-fn" aria-label="Backspace">⌫</button><button type="button">1</button><button type="button">2</button><button type="button">3</button><button type="button" data-k="-">−</button><button type="button">(</button><button type="button">0</button><button type="button">.</button><button type="button">%</button><button type="button">+</button><button type="button">)</button></div>
            <button type="button" class="nt-btn calc-insert" id="calc-insert" disabled>Insert into notes</button>
          </div>
          <label for="notes-input" class="sr-only">Your private notes</label>
          <textarea id="notes-input" class="notes-input" spellcheck="true" autocomplete="off" placeholder="Type your notes… Start a line with &quot;- &quot; for a list."></textarea>
          <p class="notes-status" id="notes-status" role="status" aria-live="polite" data-state=""></p>
          <section class="notes-actions" aria-labelledby="notes-actions-h">
            <h3 id="notes-actions-h">Action items <span class="notes-count" id="notes-count">0</span></h3>
            <div class="notes-filter" id="notes-filter" role="group" aria-label="Filter action items by person"></div>
            <ul class="notes-action-list" id="notes-action-list"></ul>
          </section>
        </div>
      </aside>
    </div>
    <div class="reactions-layer" id="reactions-layer" aria-hidden="true"></div>
    <button type="button" class="nt-indicator hidden" id="ai-indicator" title="A Notetaker is transcribing this call. Open AI notes"><span class="nt-ind-dot" aria-hidden="true"></span><span class="nt-ind-text">Notetaker on · transcribing</span></button>
    <div class="captions" id="captions" role="region" aria-label="Live captions"></div>
    <div class="cc-hint hidden" id="cc-hint" role="status"></div>
    <div class="cc-health hidden" id="cc-health" role="status" aria-live="polite"><span class="cc-health-text" id="cc-health-text"></span><button type="button" class="cc-health-x" id="cc-health-x" aria-label="Dismiss subtitle warning">×</button></div>

    <footer class="toolbar" id="toolbar">
      <div class="tb-left"><span id="clock"></span><span class="tb-sep" aria-hidden="true">|</span><span id="tb-code"><?= e($room['code']) ?></span><span class="tb-sep tb-dur-sep" aria-hidden="true">|</span><span id="meet-dur" class="meet-dur" title="Meeting duration" aria-label="Meeting duration">0:00:00</span></div>
      <div class="tb-center">
        <div class="pop-wrap dev-wrap">
          <button type="button" class="tb-btn" id="tb-mic" aria-pressed="true"></button>
          <button type="button" class="tb-caret dev-caret" id="tb-mic-dev" aria-haspopup="true" aria-expanded="false" aria-controls="mic-pop" aria-label="Audio settings" title="Audio settings"></button>
          <div class="popover dev-pop hidden" id="mic-pop" role="menu" aria-label="Audio settings"></div>
        </div>
        <div class="pop-wrap dev-wrap">
          <button type="button" class="tb-btn" id="tb-cam" aria-pressed="true"></button>
          <button type="button" class="tb-caret dev-caret" id="tb-cam-dev" aria-haspopup="true" aria-expanded="false" aria-controls="cam-pop" aria-label="Video settings" title="Video settings"></button>
          <div class="popover dev-pop hidden" id="cam-pop" role="menu" aria-label="Video settings"></div>
        </div>
        <div class="pop-wrap cc-wrap">
          <button type="button" class="tb-btn tb-cc" id="tb-cc" aria-pressed="false" aria-label="Turn on captions"></button>
          <button type="button" class="tb-caret" id="tb-cc-lang" aria-haspopup="true" aria-expanded="false" aria-label="Caption language" title="Caption language"></button>
          <div class="popover cc-pop hidden" id="cc-pop" role="menu" aria-label="Caption language"></div>
        </div>
        <button type="button" class="tb-btn tb-present" id="tb-screen" aria-pressed="false"></button>
        <button type="button" class="tb-btn" id="tb-hand" aria-pressed="false"></button>
        <div class="pop-wrap">
          <button type="button" class="tb-btn" id="tb-react" aria-haspopup="true" aria-expanded="false" aria-label="Send a reaction" title="Send a reaction"></button>
          <div class="popover react-pop hidden" id="react-pop" role="menu" aria-label="Reactions"></div>
        </div>
        <div class="pop-wrap">
          <button type="button" class="tb-btn" id="tb-more" aria-haspopup="true" aria-expanded="false" aria-label="More options" title="More options"></button>
          <div class="popover more-pop hidden" id="more-pop" role="menu" aria-label="More options">
            <button type="button" role="menuitem" id="more-layout" aria-haspopup="true"><span>Change layout</span></button>
            <button type="button" role="menuitem" id="more-cc-lang"><span>Caption language</span></button>
            <?php if ($user): ?>
              <button type="button" role="menuitem" id="more-photo" class="photo-change"><span>Change profile photo</span></button>
              <button type="button" role="menuitem" id="more-photo-rm" class="photo-remove hidden"><span>Remove profile photo</span></button>
            <?php endif; ?>
            <button type="button" role="menuitem" id="more-hand" class="only-sm"><span>Raise hand</span></button>
          </div>
          <div class="popover layout-pop hidden" id="layout-pop" role="menu" aria-label="Change layout"></div>
        </div>
        <div class="pop-wrap">
          <button type="button" class="tb-btn tb-leave" id="tb-leave" aria-label="Leave call" title="Leave call"></button>
          <div class="popover leave-pop hidden" id="leave-pop" role="menu">
            <button type="button" role="menuitem" id="leave-only">Just leave the call</button>
            <button type="button" role="menuitem" id="leave-end" class="danger">End the call for everyone</button>
          </div>
          <dialog class="end-dialog" id="end-dialog" aria-labelledby="end-title" aria-describedby="end-text">
            <form method="dialog">
              <h2 id="end-title">End the meeting for everyone?</h2>
              <p id="end-text">Everyone will be removed and this meeting link will stop working for good. Nobody can join with it again.</p>
              <div class="end-actions">
                <button value="leave" id="end-leave">Just end the call for me</button>
                <button value="no" id="end-no" autofocus>No</button>
                <button value="yes" id="end-yes" class="danger">Yes, end for everyone</button>
              </div>
            </form>
          </dialog>
        </div>
      </div>
      <div class="tb-right">
        <button type="button" class="tb-icon tb-info" id="tb-info" aria-pressed="false" aria-label="Meeting details" title="Meeting details"></button>
        <button type="button" class="tb-icon" id="tb-people" aria-pressed="false" aria-label="Show everyone" title="Show everyone"><span class="tb-count" id="people-count">1</span></button>
        <button type="button" class="tb-icon" id="tb-ai" aria-pressed="false" aria-label="AI notes" title="AI notes and live transcript"></button>
        <button type="button" class="tb-icon" id="tb-notes" aria-pressed="false" aria-label="Notes (N)" title="Private notes (N)" aria-keyshortcuts="N"></button>
        <button type="button" class="tb-icon" id="tb-chat" aria-pressed="false" aria-label="Chat with everyone" title="Chat with everyone"><span class="tb-badge hidden" id="chat-badge">0</span></button>
      </div>
    </footer>
  </section>

  <!-- toasts live outside #call so they stay visible after leaving -->
  <div class="toasts" id="toasts" aria-live="polite"></div>
  <?php if ($user): ?><input type="file" id="avatar-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden tabindex="-1" aria-hidden="true"><?php endif; ?>

  <!-- ============ STATUS (left / ended / removed / denied) ============ -->
  <section id="status" class="status hidden" aria-live="polite">
    <div class="status-box">
      <div class="status-ico" id="status-ico" aria-hidden="true"></div>
      <h1 id="status-title">You left the meeting</h1>
      <p class="muted" id="status-text"></p>
      <div class="row status-actions">
        <button type="button" class="btn btn-outline" id="status-rejoin">Rejoin</button>
        <a class="btn btn-primary" href="<?= e(url('/')) ?>">Return to home screen</a>
      </div>
    </div>
  </section>
</div>
<?php
layout_end(['scripts' => '<script src="' . e(asset('/assets/annotate.js')) . '"></script>'
    . '<script src="' . e(asset('/assets/smartnotes.js')) . '"></script>'
    . '<script src="' . e(asset('/assets/room.js')) . '"></script>']);
