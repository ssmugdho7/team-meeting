/* SmartMeet in-call client: green room, HTTP-poll signalling, full-mesh WebRTC.
 *
 * Screen vs camera on the receiving side: every RTCPeerConnection carries exactly three transceivers
 * (audio, camera video, screen video). The older participant (smaller pid) creates them and sends, with every
 * offer, a `roles` map {mid: 'audio'|'camera'|'screen'}. Mids are shared by both ends of an m-line, so both
 * sides look up `roles[transceiver.mid]` in ontrack (and the answerer uses it to attach its own tracks to the
 * right senders). Whether a screen is live is taken from the sender's `state.screen` flag.
 * Each offer also carries `gen` (a per-RTCPeerConnection id); a fresh `gen` makes the other side rebuild its pc.
 */
(function () {
  'use strict';

  var CFG = JSON.parse(document.getElementById('room-config').textContent);
  // Observer intent is server-gated and fixed before any media initialization.
  var OBSERVER = CFG.can_observe === true && CFG.observer === true;
  if (OBSERVER) CFG.is_host = false;
  var BASE = CFG.base || '';
  var API = BASE + '/api/meetings/' + CFG.code;
  var CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || '';
  var LINK = location.origin + (CFG.link && CFG.link.charAt(0) === '/' ? CFG.link : '/' + CFG.code);
  if (/^https?:/.test(CFG.link || '')) LINK = CFG.link;
  var REACTIONS = ['👍', '❤️', '😂', '😮', '👏', '🎉'];
  var LAYOUTS = [
    ['auto', 'Auto', 'Lets SmartMeet choose the layout'],
    ['tiled', 'Tiled', 'Everyone, including shared screens, in an equal grid'],
    ['spotlight', 'Spotlight', 'Only the active speaker or shared screen, full size'],
    ['sidebar', 'Sidebar', 'Active speaker or shared screen large, others on the side']
  ];
  var COLORS = ['#1a73e8', '#e8710a', '#188038', '#a142f4', '#d93025', '#12858a', '#c5221f', '#5f6368', '#9334e6', '#b06000'];

  var $ = function (id) { return document.getElementById(id); };
  var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // ---------------------------------------------------------------- icons
  var P = {
    mic: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z',
    micOff: 'M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28zm-4.02.17c0-.06.02-.11.02-.17V5c0-1.66-1.34-3-3-3S9 3.34 9 5v.18l5.98 5.99zM4.27 3L3 4.27l6.01 6.01V11c0 1.66 1.33 3 2.99 3 .22 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52-2.76 0-5.3-2.1-5.3-5.1H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c.91-.13 1.77-.45 2.54-.9L19.73 21 21 19.73 4.27 3z',
    cam: 'M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z',
    camOff: 'M21 6.5l-4 4V7c0-.55-.45-1-1-1H9.82L21 17.18V6.5zM3.27 2L2 3.27 4.73 6H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.21 0 .39-.08.54-.18L19.73 21 21 19.73 3.27 2z',
    present: 'M21 3H3c-1.11 0-2 .89-2 2v14c0 1.11.89 2 2 2h18c1.11 0 2-.89 2-2V5c0-1.11-.89-2-2-2zm0 16.02H3V4.98h18v14.04zM10 12H8l4-4 4 4h-2v4h-4v-4z',
    stopPresent: 'M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H3V5h18v14zM9.41 15.95L12 13.36l2.59 2.59L16 14.54l-2.59-2.59L16 9.36l-1.41-1.41L12 10.54 9.41 7.95 8 9.36l2.59 2.59L8 14.54z',
    hand: 'M11 3.5a1.5 1.5 0 0 1 3 0V11h1V5a1.5 1.5 0 0 1 3 0v7h1V8a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7h-1.3a7 7 0 0 1-5.5-2.7l-4.6-6a1.5 1.5 0 0 1 2.3-1.9L8 14.2V6a1.5 1.5 0 0 1 3 0z',
    mood: 'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z',
    end: 'M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.956.956 0 0 1-.29-.7c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z',
    info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
    people: 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
    chat: 'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z',
    close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    send: 'M2.01 21L23 12 2.01 3 2 10l15 2-15 2z',
    pin: 'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z',
    speaker: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
    remove: 'M14 8c0-2.21-1.79-4-4-4S6 5.79 6 8s1.79 4 4 4 4-1.79 4-4zm3 2v2h6v-2h-6zM2 18v2h16v-2c0-2.66-5.33-4-8-4s-8 1.34-8 4z',
    copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
    cc: 'M19 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1z',
    more: 'M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    stop: 'M6 6h12v12H6z',
    caret: 'M12 8l-6 6 1.41 1.41L12 10.83l4.59 4.58L18 14z',
    lang: 'M12.87 15.07l-2.54-2.51.03-.03A17.52 17.52 0 0 0 14.07 6H17V4h-7V2H8v2H1v2h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.09 5.02L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z',
    layout: 'M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z',
    photo: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
    notes: 'M3 10h11v2H3v-2zm0-2h11V6H3v2zm0 8h7v-2H3v2zm15.01-3.13l.71-.71a.996.996 0 0 1 1.41 0l.71.71c.39.39.39 1.02 0 1.41l-.71.71-2.12-2.12zm-.71.71l-5.3 5.3V21h2.12l5.3-5.3-2.12-2.12z',
    ai: 'M19 9l1.25-2.75L23 5l-2.75-1.25L19 1l-1.25 2.75L15 5l2.75 1.25L19 9zm-7.5.5L9 4 6.5 9.5 1 12l5.5 2.5L9 20l2.5-5.5L17 12l-5.5-2.5zM19 15l-1.25 2.75L15 19l2.75 1.25L19 23l1.25-2.75L23 19l-2.75-1.25L19 15z',
    lock: 'M18 8h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-6 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm3.1-9H8.9V6a3.1 3.1 0 0 1 6.2 0v2z',
    block: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9A7.902 7.902 0 0 1 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1A7.902 7.902 0 0 1 20 12c0 4.42-3.58 8-8 8z'
  };
  function icon(name) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + P[name] + '"/></svg>'; }
  function setIcon(btn, name) {
    var old = btn.querySelector('svg.ic');
    if (old && old.getAttribute('data-n') === name) return;
    var tmp = document.createElement('span'); tmp.innerHTML = icon(name);
    var svg = tmp.firstChild; svg.setAttribute('data-n', name);
    if (old) btn.replaceChild(svg, old); else btn.insertBefore(svg, btn.firstChild);
  }

  // ---------------------------------------------------------------- helpers
  function b64e(obj) {
    var bytes = new TextEncoder().encode(JSON.stringify(obj)), s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64d(str) {
    if (!str) return {};
    try {
      var bin = atob(str), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(bytes)) || {};
    } catch (e) { return {}; }
  }
  function initial(name) { var s = (name || '?').trim(); return (Array.from(s)[0] || '?').toUpperCase(); }
  function color(name) { var h = 0, s = String(name || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return COLORS[Math.abs(h) % COLORS.length]; }
  // Profile photos: URLs come from the server (poll / upload response); only http(s) is accepted and they are never
  // put into innerHTML — <img src> plus a quoted, escaped CSS url() for the blurred background.
  function safeAvatar(u) {
    if (typeof u !== 'string' || !u) return null;
    try { var x = new URL(u, location.href); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch (e) { return null; }
  }
  /** box holds .av-l (letter) and an <img>; it gets --av and .has-photo once the photo loaded. */
  function paintAvatar(box, name, url) {
    if (!box) return;
    box.style.setProperty('--av', color(name));
    var l = box.querySelector('.av-l'); if (l) { var ch = initial(name); if (l.textContent !== ch) l.textContent = ch; }
    url = safeAvatar(url);
    if (box._url === url) return;
    box._url = url;
    var img = box.querySelector('img');
    var clear = function () { box.classList.remove('has-photo'); if (img) { img.hidden = true; img.removeAttribute('src'); } };
    if (!url || !img) { clear(); return; }
    img.onload = function () { if (box._url !== url) return; img.hidden = false; box.classList.add('has-photo'); };
    img.onerror = function () { if (box._url === url) clear(); };
    img.src = url;
  }
  function avatarOf(pid) { return pid === S.me ? S.avatar : safeAvatar((S.participants[pid] || {}).avatar); }
  function fmtTime(iso) { var d = iso ? new Date(iso) : new Date(); if (isNaN(d)) d = new Date(); return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(function () { return fallbackCopy(text); });
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    var t = el('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (e) {} t.remove();
  }
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  var MOD = isMac ? '⌘' : 'Ctrl';

  // ---------------------------------------------------------------- state
  var S = {
    view: 'green', me: null, token: null, role: null, status: null, since: 0, ice: [],
    name: CFG.user ? CFG.user.name : '',
    mic: !OBSERVER, cam: !OBSERVER, hand: false, screen: false,
    audioTrack: null, videoTrack: null, screenTrack: null,
    devices: { mic: '', cam: '', spk: '' },
    participants: {},  // pid -> {pid,name,role,status,state,is_me}
    peers: {},         // pid -> peer
    knock: !!CFG.knock, pinned: null, panel: null, unread: 0, chatTo: null, chatToKey: '',
    fails: 0, polling: false, pollTimer: null, negotiateUntil: 0, firstPoll: true,
    knockToasted: {}, sendChain: Promise.resolve(), ended: false,
    avatar: CFG.me_avatar || null, avatarAt: 0, layout: loadLayout(), speaker: null, speakerAt: 0
  };
  function loadLayout() { var v = ''; try { v = localStorage.getItem('smartmeet-layout') || ''; } catch (e) {} return LAYOUTS.some(function (l) { return l[0] === v; }) ? v : 'auto'; }
  var audioCtx = null;
  function actx() {
    if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; } }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    return audioCtx;
  }

  var lastChime = 0;
  function chime() {
    var now = Date.now(); if (now - lastChime < 700) return; lastChime = now;
    var c = actx(); if (!c) return;
    var t = c.currentTime + 0.02, out = c.createGain();
    out.gain.value = 0.16; out.connect(c.destination);
    [[659.25, 0], [880, 0.14], [1318.5, 0.28]].forEach(function (n) {
      var o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = n[0];
      g.gain.setValueAtTime(0.0001, t + n[1]);
      g.gain.exponentialRampToValueAtTime(1, t + n[1] + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + n[1] + 0.9);
      o.connect(g); g.connect(out); o.start(t + n[1]); o.stop(t + n[1] + 0.95);
    });
  }

  // ---------------------------------------------------------------- media
  var AUDIO_C = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  function audioConstraints() { var c = Object.assign({}, AUDIO_C); if (S.devices.mic) c.deviceId = { exact: S.devices.mic }; return c; }
  function videoConstraints() { var c = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }; if (S.devices.cam) c.deviceId = { exact: S.devices.cam }; return c; }
  function md() { return navigator.mediaDevices; }

  async function acquireInitial() {
    if (OBSERVER) return null;
    var hint = null, stream = null;
    if (!md() || !md().getUserMedia) { hint = 'Your browser does not support camera access. You can still join.'; S.mic = S.cam = false; return hint; }
    try { stream = await md().getUserMedia({ audio: audioConstraints(), video: videoConstraints() }); }
    catch (e) {
      var denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      if (!denied) {
        try { stream = await md().getUserMedia({ audio: audioConstraints() }); S.cam = false; hint = 'No camera found. You can join with your microphone only.'; }
        catch (e2) { try { stream = await md().getUserMedia({ video: videoConstraints() }); S.mic = false; hint = 'No microphone found. Others will not hear you.'; } catch (e3) { stream = null; } }
      }
      if (!stream) {
        S.mic = false; S.cam = false;
        hint = denied ? 'Camera and microphone are blocked. Allow access in your browser\'s address bar, or join with them off.'
          : 'No camera or microphone found. You can still join and use chat.';
      }
    }
    if (stream) {
      S.audioTrack = stream.getAudioTracks()[0] || null;
      S.videoTrack = stream.getVideoTracks()[0] || null;
      if (!S.audioTrack) S.mic = false;
      else S.audioTrack.addEventListener('ended', onAudioTrackEnded);
      if (!S.videoTrack) S.cam = false;
    }
    return hint;
  }

  async function getAudioTrack() {
    if (OBSERVER) return null;
    var s = await md().getUserMedia({ audio: audioConstraints() });
    var track = s.getAudioTracks()[0];
    if (track) track.addEventListener('ended', onAudioTrackEnded);
    return track;
  }
  async function getVideoTrack() {
    if (OBSERVER) return null;
    var s = await md().getUserMedia({ video: videoConstraints() });
    return s.getVideoTracks()[0];
  }

  function onAudioTrackEnded() {
    if (S.audioTrack && S.audioTrack.readyState === 'ended') {
      S.audioTrack = null; S.mic = false; replaceAll('audio', null);
      afterLocalChange(); hintOrToast('Microphone disconnected. Your voice is not being captured. Connect a microphone and turn it on.');
    }
  }

  function onVideoTrackEnded() { if (S.cam) { S.cam = false; S.videoTrack = null; afterLocalChange(); } }

  async function setMic(on, why) {
    if (OBSERVER) return;
    if (on && S.audioTrack && isTestMic()) { showFakeMic(); return; }
    if (on && (!S.audioTrack || S.audioTrack.readyState === 'ended')) {
      try { S.audioTrack = await getAudioTrack(); replaceAll('audio', S.audioTrack); }
      catch (e) { hintOrToast('Can\'t use your microphone. Check browser permissions.'); return; }
    }
    S.mic = !!on && !!S.audioTrack;
    if (S.audioTrack) S.audioTrack.enabled = S.mic;
    if (S.mic) watchSynthMic(S.audioTrack);
    afterLocalChange();
    if (why) toast(why);
  }

  async function setCam(on) {
    if (OBSERVER) return;
    if (on) {
      if (!S.videoTrack || S.videoTrack.readyState === 'ended') {
        try { S.videoTrack = await getVideoTrack(); }
        catch (e) { hintOrToast('Can\'t use your camera. Check browser permissions.'); return; }
        S.videoTrack.addEventListener('ended', onVideoTrackEnded);
      }
      S.cam = true;
      replaceAll('camera', S.videoTrack);
    } else {
      S.cam = false;
      if (S.videoTrack) { S.videoTrack.stop(); S.videoTrack = null; }
      replaceAll('camera', null);
    }
    afterLocalChange();
  }

  async function switchDevice(kind, id, automatic) {
    if (OBSERVER && kind !== 'spk') return;
    var previous = S.devices[kind];
    S.devices[kind] = id;
    if (kind === 'spk') { applySink(); return; }
    try {
      if (kind === 'mic' && S.audioTrack) {
        var na = await getAudioTrack(); na.enabled = S.mic;
        S.audioTrack.stop(); S.audioTrack = na; replaceAll('audio', na);
      } else if (kind === 'cam' && S.cam) {
        var nv = await getVideoTrack(); nv.addEventListener('ended', onVideoTrackEnded);
        if (S.videoTrack) S.videoTrack.stop();
        S.videoTrack = nv; replaceAll('camera', nv);
      }
    } catch (e) { S.devices[kind] = previous; hintOrToast('Could not switch device.'); }
    if (kind === 'mic') { updateMicWarning(); if (!automatic) fillDevices(); }
    afterLocalChange();
  }

  function applySink() {
    var id = S.devices.spk;
    document.querySelectorAll('audio.remote-audio').forEach(function (a) { if (a.setSinkId && id) a.setSinkId(id).catch(function () {}); });
  }

  async function fillDevices() {
    if (OBSERVER) return;
    if (!md() || !md().enumerateDevices) return;
    var list = [];
    try { list = await md().enumerateDevices(); } catch (e) { return; }
    // Recover an automatically chosen virtual/default input when a real mic is connected.
    // An explicit choice is kept until the user changes it.
    if (!S.devices.mic && S.audioTrack && (VIRTUAL_MIC.test(S.audioTrack.label || '') || isTestMic())) {
      var physical = list.find(function (d) { return d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label && !VIRTUAL_MIC.test(d.label) && !/\bfake\b/i.test(d.label); });
      if (physical) await switchDevice('mic', physical.deviceId, true);
    }
    var groups = { mic: 'audioinput', cam: 'videoinput', spk: 'audiooutput' };
    var cur = { mic: S.audioTrack && S.audioTrack.getSettings ? S.audioTrack.getSettings().deviceId : '', cam: S.videoTrack && S.videoTrack.getSettings ? S.videoTrack.getSettings().deviceId : '', spk: S.devices.spk };
    Object.keys(groups).forEach(function (k) {
      var sel = $('sel-' + k); if (!sel) return;
      var items = list.filter(function (d) { return d.kind === groups[k]; });
      sel.innerHTML = '';
      if (!items.length) { var o = el('option', null, k === 'spk' ? 'System default' : 'Not found'); o.value = ''; sel.appendChild(o); sel.disabled = k !== 'spk'; }
      items.forEach(function (d, i) {
        var o = el('option', null, d.label || ({ mic: 'Microphone ', cam: 'Camera ', spk: 'Speaker ' })[k] + (i + 1));
        o.value = d.deviceId; if (d.deviceId === (S.devices[k] || cur[k])) o.selected = true; sel.appendChild(o);
      });
      if (items.length) sel.disabled = false;
    });
    var spkOk = 'setSinkId' in HTMLMediaElement.prototype;
    $('spk-wrap').classList.toggle('hidden', !spkOk);
    updateMicWarning();
    if (isTestMic()) quarantineTestMic(S.audioTrack); else watchSynthMic(S.audioTrack);
  }
  // Embedded / automated browsers hand out Chrome's synthetic "Fake …" microphone (a beep every 0.5 s), not the user's voice.
  var FAKE_MIC_MSG = 'The selected input is sending a repeating test signal (beeps) instead of your voice. It has been muted to keep beeps out of the call. Select a headset or microphone. If you are using an automated test browser, reopen the meeting in regular Chrome.';
  var micChecks = new WeakMap();
  var synthMic = null; // track detected as a synthetic beep source
  var VIRTUAL_MIC = /teams audio|zoomaudio|zoom audio|blackhole|soundflower|loopback|vb-?cable|virtual|krisp|aggregate/i;
  function isTestMic() { return !!(S.audioTrack && (/\bfake\b/i.test(S.audioTrack.label || '') || synthMic === S.audioTrack)); }
  function fakeMicMsg() {
    var l = (S.audioTrack && S.audioTrack.label) || '';
    return VIRTUAL_MIC.test(l) && !isTestMic()
      ? '"' + l + '" is a virtual audio input. It only carries audio routed to it. To be heard, connect and select a headset or microphone.'
      : FAKE_MIC_MSG;
  }
  function showFakeMic() {
    if (S.view === 'call') { toast(fakeMicMsg()); return; }
    var h = $('preview-hint'); clearTimeout(h._t); h.dataset.micWarning = '1'; h.textContent = fakeMicMsg(); h.classList.remove('hidden');
  }
  function updateMicWarning() {
    var h = $('preview-hint');
    if (h.dataset.micWarning) { clearTimeout(h._t); h.classList.add('hidden'); delete h.dataset.micWarning; }
    if (S.audioTrack && (isTestMic() || VIRTUAL_MIC.test(S.audioTrack.label || ''))) showFakeMic();
  }
  function quarantineTestMic(track) {
    if (track !== S.audioTrack || !isTestMic()) return;
    S.mic = false;
    track.enabled = false;
    replaceAll('audio', null);
    afterLocalChange();
    showFakeMic();
  }
  // Match six short, regularly spaced test pulses with digital silence between.
  // Do not treat silence or ordinary speech activity as a synthetic microphone.
  function watchSynthMic(track) {
    if (!track || track.readyState !== 'live' || !track.enabled) return Promise.resolve();
    if (micChecks.has(track)) return micChecks.get(track);
    var ctx = actx(); if (!ctx || synthMic === track) return Promise.resolve();
    var resolveCheck;
    var checked = new Promise(function (resolve) { resolveCheck = resolve; });
    micChecks.set(track, checked);
    var src, an;
    try { src = ctx.createMediaStreamSource(new MediaStream([track])); an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an); } catch (e) { resolveCheck(); return checked; }
    var buf = new Float32Array(an.fftSize), on = false, starts = [], widths = [], t0 = performance.now();
    var iv = setInterval(function () {
      var done = function () { clearInterval(iv); try { src.disconnect(); } catch (e) {} if (synthMic !== track && (!track.enabled || ctx.state !== 'running')) micChecks.delete(track); resolveCheck(); };
      if (track.readyState !== 'live' || performance.now() - t0 > 3500) return done();
      an.getFloatTimeDomainData(buf);
      var sum = 0; for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      var lvl = Math.sqrt(sum / buf.length);
      if (!on && lvl > 0.02) { on = true; starts.push(performance.now()); }
      else if (on && lvl < 0.0001) { on = false; widths.push(performance.now() - starts[starts.length - 1]); }
      if (starts.length < 6 || widths.length < 6) return;
      var gaps = starts.slice(-6).map(function (v, k, a) { return k ? v - a[k - 1] : 500; });
      if (gaps.every(function (g) { return Math.abs(g - 500) < 40; }) && widths.slice(-6).every(function (w) { return w >= 70 && w <= 150; })) { synthMic = track; done(); if (track === S.audioTrack) quarantineTestMic(track); }
    }, 10);
    return checked;
  }

  // ---------------------------------------------------------------- level meter (green room) + active speaker
  var meters = {}; // key -> {an, buf, src}
  function attachMeter(key, track) {
    detachMeter(key);
    var ctx = actx(); if (!ctx || !track) return;
    try {
      var src = ctx.createMediaStreamSource(new MediaStream([track]));
      var an = ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.3;
      src.connect(an);
      meters[key] = { an: an, src: src, buf: new Uint8Array(an.fftSize), track: track, level: 0, hold: 0 };
    } catch (e) {}
  }
  function detachMeter(key) { var m = meters[key]; if (m) { try { m.src.disconnect(); } catch (e) {} delete meters[key]; } }
  function levelOf(key) {
    var m = meters[key]; if (!m) return 0;
    m.an.getByteTimeDomainData(m.buf);
    var sum = 0; for (var i = 0; i < m.buf.length; i++) { var v = (m.buf[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / m.buf.length);
  }

  setInterval(function () {
    if (S.view === 'green') {
      if (meters.local && meters.local.track !== S.audioTrack) attachMeter('local', S.audioTrack);
      if (!meters.local && S.audioTrack) attachMeter('local', S.audioTrack);
      var lv = S.mic ? levelOf('local') : 0, box = $('gr-level');
      box.classList.toggle('on', S.mic && !!S.audioTrack);
      var bars = box.querySelectorAll('i'), k = [0.6, 1, 0.6];
      bars.forEach(function (b, i) { b.style.height = Math.max(4, Math.min(16, 4 + lv * 120 * k[i])) + 'px'; });
      return;
    }
    if (S.view !== 'call') return;
    Object.keys(meters).forEach(function (key) {
      var m = meters[key], lv = levelOf(key);
      if (key === 'local' && !S.mic) lv = 0;
      if (lv > 0.035) m.hold = 4; else if (m.hold > 0) m.hold--;
      var tile = tileFor(key === 'local' ? S.me : +key, 'cam');
      if (tile) tile.classList.toggle('speaking', m.hold > 0);
      m.lv = lv;
    });
    if (S.layout === 'spotlight' || S.layout === 'sidebar') {
      var loud = null, best = 0;
      Object.keys(meters).forEach(function (key) { var m = meters[key]; if (key !== 'local' && m.hold > 0 && m.lv > best) { best = m.lv; loud = key + ':cam'; } });
      if (loud && loud !== S.speaker && Date.now() - S.speakerAt > 1500) { S.speaker = loud; S.speakerAt = Date.now(); if (!S.pinned) renderCall(); }
    }
  }, 120);

  // ---------------------------------------------------------------- HTTP
  function authHeaders() { return { 'X-Meet-Pid': String(S.me), 'X-Meet-Token': S.token }; }
  async function api(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'Accept': 'application/json' }, opts.headers || {});
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    var r = await fetch(API + path, { method: opts.method || 'GET', headers: headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin', cache: 'no-store', keepalive: !!opts.keepalive });
    var j = null; try { j = await r.json(); } catch (e) {}
    return { status: r.status, ok: r.ok, json: j || {} };
  }
  function send(type, data, to) {
    var body = { to: to == null ? null : to, type: type, data: data === undefined ? '' : b64e(data) };
    var p = S.sendChain.then(function () {
      return api('/signal', { method: 'POST', headers: authHeaders(), body: body }).then(function (r) {
        if (r.status === 429) return sleep(400).then(function () { return api('/signal', { method: 'POST', headers: authHeaders(), body: body }); });
        return r;
      });
    }).catch(function () { return { ok: false, status: 0, json: {} }; });
    S.sendChain = p;
    return p;
  }
  function sendState() { if (S.status === 'joined') send('state', { mic: S.mic, cam: S.cam, hand: S.hand, screen: S.screen }); }

  // ---------------------------------------------------------------- green room
  var preview = $('preview-video');
  function renderGreen() {
    var micBtn = $('gr-mic'), camBtn = $('gr-cam');
    setIcon(micBtn, S.mic ? 'mic' : 'micOff'); setIcon(camBtn, S.cam ? 'cam' : 'camOff');
    micBtn.classList.toggle('off', !S.mic); camBtn.classList.toggle('off', !S.cam);
    micBtn.setAttribute('aria-pressed', String(S.mic)); camBtn.setAttribute('aria-pressed', String(S.cam));
    micBtn.setAttribute('aria-label', S.mic ? 'Turn off microphone' : 'Turn on microphone');
    camBtn.setAttribute('aria-label', S.cam ? 'Turn off camera' : 'Turn on camera');
    micBtn.title = micBtn.getAttribute('aria-label') + ' (' + MOD + '+D)';
    camBtn.title = camBtn.getAttribute('aria-label') + ' (' + MOD + '+E)';
    $('preview').classList.toggle('cam-off', !S.cam || !S.videoTrack);
    var want = S.videoTrack && S.cam ? S.videoTrack : null;
    if (want && (!preview.srcObject || preview.srcObject.getVideoTracks()[0] !== want)) { preview.srcObject = new MediaStream([want]); preview.play().catch(function () {}); }
    if (!want && preview.srcObject) preview.srcObject = null;
    var nameIn = $('join-name');
    $('preview-name').textContent = CFG.user ? CFG.user.name : (nameIn && nameIn.value.trim()) || '';
    renderMyAvatar();
  }
  function renderMyAvatar() {
    var nameIn = $('join-name'), nm = CFG.user ? CFG.user.name : (nameIn && nameIn.value.trim()) || S.name || '?';
    paintAvatar($('preview-off'), nm, S.avatar);
    paintAvatar($('gr-avatar'), nm, S.avatar);
    document.querySelectorAll('.photo-remove').forEach(function (b) { b.classList.toggle('hidden', !S.avatar); });
  }
  function hintOrToast(msg) {
    if (S.view === 'call') toast(msg);
    else { var h = $('preview-hint'); h.textContent = msg; h.classList.remove('hidden'); clearTimeout(h._t); h._t = setTimeout(function () { h.classList.add('hidden'); }, 7000); }
  }
  async function refreshInfo() {
    if (S.view !== 'green' || S.status) return;
    try {
      var r = await fetch(API, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (r.status === 404) return;
      var j = await r.json();
      if (j.ended) { showStatus('ended'); return; }
      S.knock = !!j.knock;
      var n = j.participants | 0;
      $('join-count').textContent = n === 0 ? 'No one else is here' : n === 1 ? '1 person is in this call' : n + ' people are in this call';
      if (n >= j.max) $('join-count').textContent = 'This call is full (' + j.max + ' people)';
      $('join-btn').textContent = OBSERVER ? 'Join as observer' : (S.knock && !CFG.is_host) ? 'Ask to join' : 'Join now';
    } catch (e) {}
  }

  async function doJoin(ev) {
    if (ev) ev.preventDefault();
    var err = $('join-error'); err.textContent = '';
    var nameIn = $('join-name');
    var name = CFG.user ? CFG.user.name : (nameIn ? nameIn.value.trim() : '');
    if (!CFG.user && !name) { err.textContent = 'Please enter your name.'; nameIn.focus(); return; }
    var btn = $('join-btn'); btn.disabled = true;
    actx();
    try {
      var r = await api('/join', { method: 'POST', headers: { 'X-CSRF-Token': CSRF }, body: OBSERVER ? { name: name, observer: true } : { name: name } });
      if (!r.ok) {
        var j = r.json;
        if (j.error === 'ended') { showStatus('ended'); return; }
        err.textContent = j.error === 'full' ? 'This call is full. Try again later.' : (j.message || (r.status === 419 || r.status === 403 ? 'Your session expired. Reload the page and try again.' : 'Could not join. Please try again.'));
        return;
      }
      var d = r.json;
      try { localStorage.setItem('smartmeet-name', name); } catch (e) {}
      S.me = d.pid; S.token = d.token; S.role = d.role; S.status = d.status; S.since = d.since || 0; S.ice = d.ice_servers || [];
      if (OBSERVER && d.role !== 'observer') {
        leaveBeacon(); S.me = null; S.token = null; S.status = null;
        err.textContent = 'Observer access was not confirmed. Reload the page and try again.';
        return;
      }
      S.name = d.name || name;
      (d.chat || []).forEach(function (m) { addChat(m, true); });
      if (d.notetaker) applyNotetaker(d.notetaker);
      window.addEventListener('pagehide', leaveBeacon);
      if (d.status === 'joined') enterCall();
      else { showWaiting(); }
      schedulePoll(0);
    } catch (e) {
      err.textContent = 'Network error. Check your connection and try again.';
    } finally { btn.disabled = false; }
  }
  function showWaiting() {
    $('join-box').classList.add('hidden');
    var w = $('wait-box'); w.classList.remove('hidden', 'denied');
    $('wait-heading').textContent = 'Asking to join…';
    $('wait-text').textContent = 'You\'ll join the call when someone lets you in';
    $('wait-cancel').textContent = 'Cancel';
  }
  function showDenied() {
    var w = $('wait-box'); w.classList.remove('hidden'); w.classList.add('denied');
    $('join-box').classList.add('hidden');
    $('wait-heading').textContent = 'You can\'t join this call';
    $('wait-text').textContent = 'Someone in the call denied your request to join.';
    $('wait-cancel').textContent = 'Return to home screen';
    stopPolling(); S.status = 'denied';
  }

  // ---------------------------------------------------------------- polling
  function stopPolling() { S.polling = false; clearTimeout(S.pollTimer); }
  function schedulePoll(ms) { clearTimeout(S.pollTimer); S.polling = true; S.pollTimer = setTimeout(poll, ms); }
  function negotiating() {
    if (Date.now() < S.negotiateUntil) return true;
    for (var k in S.peers) { var pc = S.peers[k].pc; if (pc && (pc.signalingState !== 'stable' || pc.iceConnectionState === 'checking' || pc.iceConnectionState === 'new')) return true; }
    return false;
  }
  async function poll() {
    if (!S.polling) return;
    flushIce();
    var r;
    var sentAt = Date.now();
    try { r = await api('/poll?since=' + S.since, { headers: authHeaders() }); }
    catch (e) { r = null; }
    if (!S.polling) return;
    S.pollRtt = Date.now() - sentAt;
    if (!r || r.status >= 500 || r.status === 0) {
      S.fails++;
      if (S.fails >= 2) banner('Reconnecting…');
      schedulePoll(Math.min(8000, 1000 * Math.pow(2, Math.min(S.fails - 1, 3))));
      return;
    }
    if (r.status === 401 || r.status === 404) { teardown(); showStatus(r.status === 404 ? 'ended' : 'dropped'); return; }
    if (S.fails >= 2) { banner(null); if (S.view === 'call') toast('Reconnected'); }
    S.fails = 0;
    try { await handlePoll(r.json); } catch (e) { if (window.console) console.error(e); }
    if (S.polling) schedulePoll(negotiating() ? 500 : 1000);
  }
  window.addEventListener('online', function () { if (S.polling) schedulePoll(0); });

  async function handlePoll(j) {
    if (j.room && j.room.ended) { onEnded(); return; }
    var me = j.me || {};
    if (me.status === 'removed') { onRemoved(); return; }
    if (me.status === 'denied') { showDenied(); return; }
    if (me.status === 'left') { teardown(); showStatus('dropped'); return; }
    if (S.status === 'waiting' && me.status === 'joined') { S.status = 'joined'; enterCall(); }
    if (me.avatar !== undefined && Date.now() - S.avatarAt > 5000 && safeAvatar(me.avatar) !== S.avatar) setMyAvatar(me.avatar);
    if (j.room) setKnock(!!j.room.knock);
    if (j.notetaker) applyNotetaker(j.notetaker);   // every poll converges, so late joiners and missed signals catch up
    if (j.room && j.room.started_at) { S.startedAt = Date.parse(j.room.started_at); if (j.now && S.pollRtt != null) S.skew = Date.parse(j.now) - (Date.now() - S.pollRtt / 2); }
    if (me.status === 'joined') syncParticipants(j.participants || []);
    var sigs = j.signals || [];
    for (var i = 0; i < sigs.length; i++) {
      try { await handleSignal(sigs[i]); } catch (e) { if (window.console) console.warn('signal', sigs[i].type, e); }
      if (!S.polling) return;
    }
    if (typeof j.since === 'number') S.since = Math.max(S.since, j.since);
    S.firstPoll = false;
  }

  function syncParticipants(list) {
    var seen = {}, prev = S.participants, next = {};
    list.forEach(function (p) { next[p.pid] = p; seen[p.pid] = true; });
    // joins / leaves
    Object.keys(next).forEach(function (pid) {
      var p = next[pid], o = prev[pid];
      if (p.is_me) return;
      if (p.status === 'joined' && (!o || o.status !== 'joined')) {
        if (!S.firstPoll && S.view === 'call') { toast(p.name + ' joined'); chime(); }
        if (S.me < p.pid) ensurePeer(p.pid, true); // older side offers
      }
      if (p.status === 'waiting' && CFG.is_host && !S.knockToasted[p.pid]) knockToast(p.pid, p.name);
    });
    Object.keys(prev).forEach(function (pid) {
      var o = prev[pid];
      if (!next[pid] || next[pid].status !== 'joined') {
        if (o.status === 'joined' && !o.is_me && S.view === 'call' && !o._removed) toast(o.name + ' left');
        dropPeer(+pid);
      }
    });
    S.participants = next;
    syncChatTo();
    // remote screen state change → unpin vanished screens
    renderCall();
  }

  async function handleSignal(s) {
    var d = b64d(s.data), from = s.from;
    switch (s.type) {
      case 'offer': case 'answer': S.negotiateUntil = Date.now() + 5000; return onDescription(from, s.type, d);
      case 'ice': S.negotiateUntil = Date.now() + 3000; return onIce(from, d);
      case 'hello': if (S.me < from) ensurePeer(from, true); return;
      case 'chat': addChat(s, false); return;
      case 'reaction': floatReaction(d.emoji, s.name || nameOf(from)); return;
      case 'knock': if (CFG.is_host) knockToast(d.pid, d.name); return;
      case 'admitted': if (S.status === 'waiting') { S.status = 'joined'; enterCall(); } return;
      case 'denied': showDenied(); return;
      case 'removed': onRemoved(); return;
      case 'mute': if (s.to === S.me && S.mic) setMic(false, (s.name || 'The host') + ' muted you'); return;
      case 'lock': setKnock(!!d.knock); return;
      case 'end': onEnded(); return;
      case 'notetaker': applyNotetaker({ on: d.on, by: d.by || s.name || nameOf(from) }); return;
      case 'caption': onServerCaption(d, from, s.name || nameOf(from)); return;
      case 'remove': if (d.pid && S.participants[d.pid]) { S.participants[d.pid]._removed = true; toast(nameOf(d.pid) + ' was removed from the call'); } return;
      case 'admit': case 'deny': delete S.knockToasted[d.pid]; removeKnockToast(d.pid); return;
    }
  }
  function nameOf(pid) { var p = S.participants[pid]; return p ? p.name : 'Someone'; }

  // ---------------------------------------------------------------- screen annotation (assets/annotate.js)
  var ANN = null;
  function initAnnotate() {
    if (!window.SmartMeetAnnotate) return;
    try {
      ANN = window.SmartMeetAnnotate.init({
        S: S, color: color, toast: toast, nameOf: nameOf,
        previewShown: function () { return !!S.screenPreview; },
        showPreview: function () { if (!S.screenTrack) return; S.screenPreview = true; renderCall(); }
      });
    } catch (e) { ANN = null; if (window.console) console.warn('annotate', e); }
  }

  // ---------------------------------------------------------------- WebRTC
  function ensurePeer(pid, initiator) {
    var p = S.peers[pid];
    if (p) return p;
    p = { pid: pid, polite: S.me > pid, pc: null, tx: {}, roles: {}, gen: null, makingOffer: false, ignoreOffer: false,
      pendingIce: [], outIce: [], chain: Promise.resolve(), streams: { camera: null, screen: null, audio: null }, audioEl: null, restartAt: 0, createdAt: Date.now() };
    S.peers[pid] = p;
    buildPc(p, initiator);
    return p;
  }

  function buildPc(p, initiator) {
    var pc = new RTCPeerConnection({ iceServers: S.ice, iceTransportPolicy: p.relayOnly ? 'relay' : 'all', bundlePolicy: 'max-bundle' });
    if (p.dc) { try { p.dc.close(); } catch (e) {} p.dc = null; }
    p.pc = pc; p.tx = {}; p.pendingIce = []; p.outIce = [];
    p.streams = { camera: null, screen: null, audio: null };
    pc.onicecandidate = function (e) { if (e.candidate && p.pc === pc) { p.outIce.push(e.candidate.toJSON ? e.candidate.toJSON() : e.candidate); } };
    pc.ontrack = function (e) { if (p.pc === pc) onTrack(p, e); };
    pc.onnegotiationneeded = function () { if (p.pc === pc) negotiate(p); };
    pc.ondatachannel = function (e) { if (p.pc === pc && e.channel && e.channel.label === 'captions') bindCaptionChannel(p, e.channel); };
    pc.onconnectionstatechange = function () {
      if (p.pc !== pc) return;
      var st = pc.connectionState;
      if (st === 'connected') { clearTimeout(p.discT); p.restartCount = 0; applyBitrates(); renderCall(); }
      if (st === 'failed') restartIce(p);
      if (st === 'disconnected') { clearTimeout(p.discT); p.discT = setTimeout(function () { if (p.pc === pc && pc.connectionState === 'disconnected') restartIce(p); }, 4000); }
      renderCall();
    };
    if (initiator) {
      p.gen = Math.random().toString(36).slice(2, 10);
      var opts = function (kind) { return { direction: OBSERVER ? 'recvonly' : 'sendrecv', streams: [] }; };
      p.tx.audio = pc.addTransceiver(!OBSERVER && S.audioTrack || 'audio', opts('a'));
      p.tx.camera = pc.addTransceiver(!OBSERVER && S.cam && S.videoTrack ? S.videoTrack : 'video', opts('v'));
      p.tx.screen = pc.addTransceiver(!OBSERVER && S.screenTrack || 'video', opts('s'));
      if (S.screenTrack) applyScreenParams(p);
      // Live captions travel peer-to-peer; the offering side creates the channel before its first offer.
      try { bindCaptionChannel(p, pc.createDataChannel('captions', { ordered: true })); } catch (e) {}
    }
  }

  var iceRefreshAt = Date.now(), iceRefreshPending = null;
  function refreshIceServers() {
    if (iceRefreshPending) return iceRefreshPending;
    iceRefreshPending = api('/ice', { headers: authHeaders() }).then(function (r) {
      if (!r.ok || !Array.isArray(r.json.ice_servers)) throw new Error('Relay credential refresh failed');
      S.ice = r.json.ice_servers; iceRefreshAt = Date.now();
      Object.keys(S.peers).forEach(function (pid) {
        var peer = S.peers[pid];
        if (peer.pc && peer.pc.signalingState !== 'closed') peer.pc.setConfiguration({ iceServers: S.ice, iceTransportPolicy: peer.relayOnly ? 'relay' : 'all', bundlePolicy: 'max-bundle' });
      });
    }).catch(function (e) { if (window.console) console.warn(e.message); }).finally(function () { iceRefreshPending = null; });
    return iceRefreshPending;
  }
  setInterval(function () {
    if (S.view === 'call' && Date.now() - iceRefreshAt >= 12 * 60 * 60 * 1000) refreshIceServers();
  }, 60000);

  function restartIce(p) {
    if (!p.pc || Date.now() - p.restartAt < 5000) return;
    p.restartAt = Date.now();
    if (!p.pc.remoteDescription) return;
    // A failed direct route must try the relay before rebuilding the same failed path.
    if (!p.relayOnly && S.ice.some(function (s) {
      return (Array.isArray(s.urls) ? s.urls : [s.urls]).some(function (u) { return /^turns?:/.test(u || ''); });
    })) {
      p.relayOnly = true;
      p.pc.setConfiguration({ iceServers: S.ice, iceTransportPolicy: 'relay', bundlePolicy: 'max-bundle' });
    }
    p.restartCount = (p.restartCount || 0) + 1;
    if (!p.polite && p.restartCount > 2) { rebuildPeer(p); return; }
    try { p.pc.restartIce(); } catch (e) {}
  }
  function rebuildPeer(p) {
    try { p.pc.close(); } catch (e) {}
    p.restartCount = 0; p.restartAt = Date.now(); p.makingOffer = false; p.ignoreOffer = false;
    buildPc(p, true);
    renderCall();
  }

  async function negotiate(p) {
    var pc = p.pc;
    if (!p.gen) return; // answerer that has not seen an offer yet
    try {
      p.makingOffer = true;
      await pc.setLocalDescription();
      if (p.pc !== pc) return;
      updateRoles(p);
      S.negotiateUntil = Date.now() + 5000;
      send('offer', { sdp: pc.localDescription.sdp, type: pc.localDescription.type, roles: p.roles, gen: p.gen }, p.pid);
      schedulePoll(400);
    } catch (e) { if (window.console) console.warn('negotiate', e); }
    finally { p.makingOffer = false; }
  }
  function updateRoles(p) {
    ['audio', 'camera', 'screen'].forEach(function (r) { var t = p.tx[r]; if (t && t.mid != null) p.roles[t.mid] = r; });
  }

  function onDescription(from, type, d) {
    var p = S.peers[from];
    if (!p) { if (type !== 'offer') return; p = ensurePeer(from, false); }
    p.chain = p.chain.then(function () { return applyDescription(p, type, d); }).catch(function (e) { if (window.console) console.warn('desc', e); });
    return p.chain;
  }
  async function applyDescription(p, type, d) {
    if (type === 'offer' && d.gen && p.gen && d.gen !== p.gen) {
      // the other side rebuilt its connection
      try { p.pc.close(); } catch (e) {}
      buildPc(p, false);
    }
    if (type === 'answer' && d.gen && p.gen && d.gen !== p.gen) return;
    if (type === 'offer' && d.gen) p.gen = d.gen;
    if (d.roles) Object.keys(d.roles).forEach(function (m) { p.roles[m] = d.roles[m]; });
    var pc = p.pc;
    var collision = type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
    p.ignoreOffer = !p.polite && collision;
    if (p.ignoreOffer) return;
    await pc.setRemoteDescription({ type: type, sdp: d.sdp });
    if (type === 'offer') {
      bindTransceivers(p);
      await pc.setLocalDescription();
      updateRoles(p);
      send('answer', { sdp: pc.localDescription.sdp, type: 'answer', gen: p.gen, roles: p.roles }, p.pid);
      schedulePoll(400);
    }
    var q = p.pendingIce; p.pendingIce = [];
    for (var i = 0; i < q.length; i++) { try { await pc.addIceCandidate(q[i]); } catch (e) {} }
  }
  function bindTransceivers(p) {
    p.pc.getTransceivers().forEach(function (t, i) {
      var role = p.roles[t.mid] || (['audio', 'camera', 'screen'])[i];
      if (!role || p.tx[role] === t) return;
      p.tx[role] = t;
      var direction = OBSERVER ? 'recvonly' : 'sendrecv';
      if (t.direction !== direction && t.direction !== 'stopped') { try { t.direction = direction; } catch (e) {} }
      var track = OBSERVER ? null : role === 'audio' ? S.audioTrack : role === 'camera' ? (S.cam ? S.videoTrack : null) : S.screenTrack;
      t.sender.replaceTrack(track || null).catch(function () {});
      if (role === 'screen' && track) applyScreenParams(p);
    });
    applyBitrates();
  }
  function onIce(from, d) {
    var p = S.peers[from]; if (!p) return;
    if (d.gen && p.gen && d.gen !== p.gen) return;
    var list = d.candidates || (d.candidate ? [d.candidate] : []);
    p.chain = p.chain.then(async function () {
      for (var i = 0; i < list.length; i++) {
        if (!p.pc.remoteDescription) { p.pendingIce.push(list[i]); continue; }
        try { await p.pc.addIceCandidate(list[i]); } catch (e) { if (!p.ignoreOffer && window.console) console.warn('ice', e); }
      }
    });
    return p.chain;
  }
  function flushIce() {
    Object.keys(S.peers).forEach(function (pid) {
      var p = S.peers[pid];
      if (p.outIce.length && p.gen) { var c = p.outIce; p.outIce = []; send('ice', { candidates: c, gen: p.gen }, p.pid); }
    });
  }
  setInterval(function () { if (S.view === 'call') flushIce(); }, 250);

  function onTrack(p, e) {
    var t = e.transceiver, role = p.roles[t && t.mid];
    if (!role) { var idx = p.pc.getTransceivers().indexOf(t); role = (['audio', 'camera', 'screen'])[idx] || e.track.kind; }
    var track = e.track;
    if (role === 'audio') {
      p.streams.audio = new MediaStream([track]);
      if (!p.audioEl) { p.audioEl = el('audio', 'remote-audio'); p.audioEl.autoplay = true; p.audioEl.setAttribute('playsinline', ''); $('audio-sink').appendChild(p.audioEl); }
      p.audioEl.srcObject = p.streams.audio; playRemoteAudio(p);
      if (S.devices.spk && p.audioEl.setSinkId) p.audioEl.setSinkId(S.devices.spk).catch(function () {});
      attachMeter(String(p.pid), track);
    } else {
      p.streams[role === 'screen' ? 'screen' : 'camera'] = new MediaStream([track]);
      track.onunmute = track.onmute = function () { renderCall(); };
    }
    renderCall();
  }

  var audioUnlockToast = null;
  function playRemoteAudio(p) {
    if (!p.audioEl) return;
    p.audioEl.play().catch(function (e) {
      if (e.name !== 'NotAllowedError' || (audioUnlockToast && audioUnlockToast.isConnected)) return;
      audioUnlockToast = toast('Your browser paused incoming audio.', [{ label: 'Enable audio', primary: true, fn: resumeRemoteAudio }], { ms: -1 });
    });
  }
  function resumeRemoteAudio() {
    actx();
    Object.keys(S.peers).forEach(function (pid) { var p = S.peers[pid]; if (p.audioEl && p.audioEl.paused) playRemoteAudio(p); });
  }
  document.addEventListener('pointerdown', resumeRemoteAudio);
  document.addEventListener('keydown', resumeRemoteAudio);

  function dropPeer(pid) {
    var p = S.peers[pid]; if (!p) return;
    clearTimeout(p.discT);
    try { p.pc.close(); } catch (e) {}
    if (p.dc) { try { p.dc.close(); } catch (e) {} p.dc = null; }
    if (p.audioEl) { p.audioEl.srcObject = null; p.audioEl.remove(); }
    detachMeter(String(pid));
    delete S.peers[pid];
    if (ANN) ANN.onPeerGone(pid);
    if (S.pinned && S.pinned.indexOf(pid + ':') === 0) S.pinned = null;
  }

  function replaceAll(role, track) {
    if (S.role === 'observer') track = null;
    Object.keys(S.peers).forEach(function (pid) {
      var t = S.peers[pid].tx[role];
      if (t && t.sender) t.sender.replaceTrack(track || null).catch(function () {});
    });
    if (role === 'audio' && S.view === 'call') attachMeter('local', track);
    if (role === 'audio') watchSynthMic(track);
    if (role === 'camera') applyBitrates();
  }

  function capsFor(n) {
    if (n <= 2) return { maxBitrate: 1500000, scale: 1 };
    if (n <= 4) return { maxBitrate: 700000, scale: 1.5 };
    return { maxBitrate: 350000, scale: 2 };
  }
  function setEnc(sender, maxBitrate, scale) {
    if (!sender || !sender.getParameters) return;
    var prm = sender.getParameters();
    if (!prm.encodings || !prm.encodings.length) return;
    var e0 = prm.encodings[0];
    if (e0.maxBitrate === maxBitrate && e0.scaleResolutionDownBy === scale) return;
    e0.maxBitrate = maxBitrate; e0.scaleResolutionDownBy = scale;
    sender.setParameters(prm).catch(function () {});
  }
  function applyBitrates() {
    var n = joinedCount(), c = capsFor(n);
    Object.keys(S.peers).forEach(function (pid) {
      var p = S.peers[pid];
      if (p.tx.camera) setEnc(p.tx.camera.sender, c.maxBitrate, c.scale);
      if (p.tx.screen && S.screenTrack) applyScreenParams(p);
    });
  }
  function applyScreenParams(p) { if (p.tx.screen) setEnc(p.tx.screen.sender, 1500000, 1); }
  function joinedCount() { var n = 0; Object.keys(S.participants).forEach(function (k) { if (S.participants[k].status === 'joined') n++; }); return Math.max(n, 1); }

  // ---------------------------------------------------------------- screen share
  async function toggleScreen() {
    if (OBSERVER) return;
    if (S.screenTrack) { stopScreen(); return; }
    if (!md() || !md().getDisplayMedia) { toast('Screen sharing is not supported in this browser.'); return; }
    try {
      var s = await md().getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false, selfBrowserSurface: 'exclude' });
      var t = s.getVideoTracks()[0]; if (!t) return;
      S.screenSurface = (t.getSettings && t.getSettings().displaySurface) || ''; S.screenPreview = false;
      if (S.screenSurface === 'monitor') toast('You\'re sharing your entire screen. Share a window or tab for a cleaner view.', null, { ms: 8000 });
      try { t.contentHint = 'detail'; } catch (e) {}
      S.screenTrack = t; S.screen = true;
      t.addEventListener('ended', stopScreen);
      replaceAll('screen', t);
      Object.keys(S.peers).forEach(function (k) { applyScreenParams(S.peers[k]); });
      S.pinned = null;
      afterLocalChange();
    } catch (e) { if (e && e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Could not start presenting.'); }
  }
  function stopScreen() {
    if (!S.screenTrack) return;
    var t = S.screenTrack; S.screenTrack = null; S.screen = false; S.screenPreview = false;
    t.removeEventListener('ended', stopScreen);
    try { t.stop(); } catch (e) {}
    replaceAll('screen', null);
    if (S.pinned === S.me + ':screen') S.pinned = null;
    afterLocalChange();
  }

  function afterLocalChange() {
    if (S.view === 'green') renderGreen();
    else if (S.view === 'call') { renderToolbar(); renderCall(); sendState(); ccSync(); }
  }

  // ---------------------------------------------------------------- in-call UI
  function enterCall() {
    setTimeout(function () { if (!isTestMic()) watchSynthMic(S.audioTrack); }, 0);
    if (S.view === 'call') return;
    S.view = 'call';
    chime();
    preview.srcObject = null;
    detachMeter('local');
    $('green').classList.add('hidden');
    $('call').classList.remove('hidden');
    document.title = CFG.title + ' · ' + (CFG.app || 'SmartMeet');
    if (S.audioTrack) { S.audioTrack.enabled = S.mic; attachMeter('local', S.audioTrack); }
    S.participants[S.me] = { pid: S.me, name: S.name, role: S.role, status: 'joined', state: { mic: S.mic, cam: S.cam, hand: false, screen: false }, is_me: true };
    renderToolbar(); renderCall();
    notesLoadServer();
    aiStart();
    send('hello', {});
    sendState();
    ccSync();
    if (CFG.is_host) toast('You\'re the host. Share the link to invite others.', [{ label: 'Copy link', fn: function () { copyText(LINK).then(function () { toast('Link copied'); }); } }], { ms: 8000 });
  }

  function tileFor(pid, kind) { return document.querySelector('.tile[data-key="' + pid + ':' + kind + '"]'); }

  function makeTile(key, pid, kind) {
    var t = el('div', 'tile'); t.dataset.key = key; t.dataset.pid = pid;
    if (kind === 'screen') t.classList.add('screen');
    if (kind === 'screen' && pid === S.me) {
      var card = el('div', 'present-card');
      card.innerHTML = icon('present') + '<p class="pc-title"></p><div class="pc-actions"><button type="button" class="pc-stop">' + icon('stop') + 'Stop presenting</button><button type="button" class="pc-preview"></button></div>';
      card.querySelector('.pc-stop').addEventListener('click', stopScreen);
      card.querySelector('.pc-preview').addEventListener('click', function () { S.screenPreview = !S.screenPreview; renderCall(); });
      t.appendChild(card);
    }
    var v = el('video'); v.autoplay = true; v.muted = true; v.setAttribute('playsinline', ''); t.appendChild(v);
    var av = el('div', 'avatar');
    var avc = el('span', 'av-c'); avc.appendChild(el('b', 'av-l')); var avi = el('img'); avi.alt = ''; avi.hidden = true; avc.appendChild(avi);
    av.appendChild(avc); t.appendChild(av);
    t.appendChild(el('div', 'tile-name'));
    var observerLabel = el('div', 'observer-tile-label', 'Admin observing'); observerLabel.hidden = true; t.appendChild(observerLabel);
    t.appendChild(el('div', 'tile-badges'));
    var pin = el('button', 'tile-pin'); pin.type = 'button'; pin.innerHTML = icon('pin');
    pin.addEventListener('click', function () { S.pinned = S.pinned === key ? null : key; renderCall(); });
    t.appendChild(pin);
    return t;
  }

  function renderObserverNotice() {
    var names = Object.keys(S.participants).map(function (k) { return S.participants[k]; })
      .filter(function (p) { return p.status === 'joined' && p.role === 'observer'; })
      .map(function (p) { return p.name; });
    var notice = $('observer-notice');
    notice.textContent = names.length ? 'Admin observing' : '';
    notice.classList.toggle('hidden', !names.length);
  }

  function renderCall() {
    if (S.view !== 'call') return;
    renderObserverNotice();
    var grid = $('grid'), stage = $('stage'), wrap = $('stage-wrap');
    var want = []; // {key,pid,kind,name,stream,state,me}
    var pids = Object.keys(S.participants).map(Number).filter(function (pid) { return S.participants[pid].status === 'joined'; }).sort(function (a, b) { return a - b; });
    // me first
    pids.sort(function (a, b) { return (a === S.me ? -1 : 0) - (b === S.me ? -1 : 0) || a - b; });
    pids.forEach(function (pid) {
      var p = S.participants[pid], isMe = pid === S.me, st = isMe ? { mic: S.mic, cam: S.cam, hand: S.hand, screen: S.screen } : (p.state || {});
      var peer = S.peers[pid];
      var camStream = isMe ? (S.cam && S.videoTrack ? S.videoTrack : null) : (peer && peer.streams.camera);
      want.push({ key: pid + ':cam', pid: pid, kind: 'cam', name: isMe ? S.name + ' (You)' : p.name, src: camStream, state: st, me: isMe, host: p.role === 'host', observer: p.role === 'observer',
        live: isMe ? !!camStream : !!(camStream && st.cam), connecting: !isMe && (!peer || !peer.pc || peer.pc.connectionState !== 'connected') });
      var scr = isMe ? S.screenTrack : (peer && peer.streams.screen && st.screen ? peer.streams.screen : null);
      if (scr) want.push({ key: pid + ':screen', pid: pid, kind: 'screen', name: isMe ? 'You are presenting' : p.name + ' is presenting', src: scr, state: st, me: isMe, live: true });
    });
    // stage: pinned tile, else latest screen
    var keys = want.map(function (w) { return w.key; });
    if (S.pinned && keys.indexOf(S.pinned) < 0) S.pinned = null;
    var screens = want.filter(function (w) { return w.kind === 'screen'; });
    var stageKey = S.pinned || (screens.length ? screens[screens.length - 1].key : null);
    var mode = S.layout;
    if (mode === 'tiled' && !S.pinned) stageKey = null;                    // an explicit pin still wins
    else if ((mode === 'spotlight' || mode === 'sidebar') && !stageKey) stageKey = focusKey(want);
    if (want.length === 1 && stageKey && stageKey.slice(-4) === ':cam' && mode !== 'spotlight') stageKey = null;
    var existing = {};
    document.querySelectorAll('#stage-wrap .tile').forEach(function (t) { existing[t.dataset.key] = t; });
    want.forEach(function (w) {
      var t = existing[w.key] || makeTile(w.key, w.pid, w.kind);
      delete existing[w.key];
      updateTile(t, w);
      var parent = w.key === stageKey ? stage : grid;
      if (t.parentNode !== parent) parent.appendChild(t);
    });
    Object.keys(existing).forEach(function (k) { existing[k].remove(); });
    // order grid children as in want
    want.forEach(function (w) { var t = document.querySelector('.tile[data-key="' + w.key + '"]'); if (t && t.parentNode === grid) grid.appendChild(t); });
    stage.classList.toggle('hidden', !stageKey);
    wrap.classList.toggle('has-stage', !!stageKey);
    wrap.classList.toggle('spotlight', !!stageKey && mode === 'spotlight');
    wrap.dataset.layout = mode;
    document.querySelectorAll('#stage-wrap video').forEach(function (v) { if (v.srcObject && v.paused) v.play().catch(function () {}); });
    layoutGrid();
    if (ANN) ANN.sync();
    $('people-count').textContent = String(pids.length);
    if (S.panel === 'people') renderPeople();
    if (S.panel === 'info') renderInfo();
  }

  /** most relevant camera tile for Spotlight / Sidebar: last active remote speaker, else first remote, else me */
  function focusKey(want) {
    var cams = want.filter(function (w) { return w.kind === 'cam'; });
    if (S.speaker && cams.some(function (w) { return w.key === S.speaker; })) return S.speaker;
    var other = cams.filter(function (w) { return !w.me; })[0];
    return other ? other.key : (want[0] ? want[0].key : null);
  }

  function updateTile(t, w) {
    var v = t.querySelector('video');
    var track = w.src && w.src.getVideoTracks ? w.src.getVideoTracks()[0] : w.src;
    var cur = v.srcObject && v.srcObject.getVideoTracks()[0];
    if (track && cur !== track) { v.srcObject = new MediaStream([track]); v.play().catch(function () {}); }
    if (!track && v.srcObject) v.srcObject = null;
    t.classList.toggle('has-video', !!(track && w.live));
    t.classList.toggle('me', !!w.me);
    t.classList.toggle('pinned', S.pinned === w.key);
    var card = t.querySelector('.present-card');
    if (card) {
      t.classList.add('presenting'); t.classList.toggle('preview', !!S.screenPreview);
      card.querySelector('.pc-title').textContent = 'You\'re presenting ' + ({ monitor: 'your entire screen', window: 'a window', browser: 'a tab' }[S.screenSurface] || 'your screen');
      var pb = card.querySelector('.pc-preview'); pb.textContent = S.screenPreview ? 'Hide preview' : 'Show preview';
    }
    paintAvatar(t, w.me ? S.name : (S.participants[w.pid] || {}).name, avatarOf(w.pid));
    t.querySelector('.tile-name').textContent = w.name;
    t.querySelector('.observer-tile-label').hidden = !w.observer;
    var pin = t.querySelector('.tile-pin');
    var pinLabel = (S.pinned === w.key ? 'Unpin ' : 'Pin ') + w.name;
    if (pin.getAttribute('aria-label') !== pinLabel) { pin.setAttribute('aria-label', pinLabel); pin.title = pinLabel; }
    pin.setAttribute('aria-pressed', String(S.pinned === w.key));
    var badges = t.querySelector('.tile-badges'), html = '';
    if (w.kind === 'cam') {
      if (w.state.hand) html += '<span class="b-hand" title="Hand raised" aria-label="Hand raised" data-badge="hand">' + icon('hand') + '</span>';
      if (!w.state.mic) html += '<span class="b-mute" title="Microphone off" aria-label="Microphone off" data-badge="muted">' + icon('micOff') + '</span>';
    }
    if (badges._html !== html) { badges.innerHTML = html; badges._html = html; }
    t.setAttribute('aria-label', w.name + (w.observer ? ', Admin observing' : '') + (w.kind === 'cam' && !w.state.mic ? ', muted' : '') + (w.state.hand && w.kind === 'cam' ? ', hand raised' : ''));
    t.setAttribute('role', 'group');
  }

  function layoutGrid() {
    var grid = $('grid'), wrap = $('stage-wrap');
    if (wrap.classList.contains('has-stage')) { grid.style.removeProperty('--tw'); grid.style.removeProperty('--th'); grid.style.removeProperty('--cols'); return; }
    var n = grid.children.length || 1, gap = window.innerWidth < 640 ? 6 : 10;
    var W = wrap.clientWidth, H = wrap.clientHeight;
    if (!W || !H) return;
    var ratio = W / H < 0.9 ? 3 / 4 : 16 / 9;
    var best = { w: 0, cols: 1 };
    for (var cols = 1; cols <= n; cols++) {
      var rows = Math.ceil(n / cols);
      var w = Math.min((W - gap * (cols - 1)) / cols, ((H - gap * (rows - 1)) / rows) * ratio);
      if (w > best.w) best = { w: w, cols: cols };
    }
    grid.style.setProperty('--cols', best.cols);
    grid.style.setProperty('--tw', Math.floor(best.w) + 'px');
    grid.style.setProperty('--th', Math.floor(best.w / ratio) + 'px');
  }
  window.addEventListener('resize', function () { if (S.view === 'call') layoutGrid(); });

  function renderToolbar() {
    var mic = $('tb-mic'), cam = $('tb-cam'), scr = $('tb-screen'), hand = $('tb-hand');
    setIcon(mic, S.mic ? 'mic' : 'micOff'); mic.classList.toggle('off', !S.mic); mic.setAttribute('aria-pressed', String(S.mic));
    mic.setAttribute('aria-label', S.mic ? 'Turn off microphone' : 'Turn on microphone'); mic.title = mic.getAttribute('aria-label') + ' (' + MOD + '+D)';
    setIcon(cam, S.cam ? 'cam' : 'camOff'); cam.classList.toggle('off', !S.cam); cam.setAttribute('aria-pressed', String(S.cam));
    cam.setAttribute('aria-label', S.cam ? 'Turn off camera' : 'Turn on camera'); cam.title = cam.getAttribute('aria-label') + ' (' + MOD + '+E)';
    setIcon(scr, S.screen ? 'stopPresent' : 'present'); scr.classList.toggle('active', S.screen); scr.setAttribute('aria-pressed', String(S.screen));
    scr.setAttribute('aria-label', S.screen ? 'Stop presenting' : 'Present now'); scr.title = scr.getAttribute('aria-label');
    setIcon(hand, 'hand'); hand.classList.toggle('active', S.hand); hand.setAttribute('aria-pressed', String(S.hand));
    hand.setAttribute('aria-label', S.hand ? 'Lower hand' : 'Raise hand'); hand.title = hand.getAttribute('aria-label');
    var mh = $('more-hand'); if (mh && mh.lastChild) mh.lastChild.textContent = S.hand ? 'Lower hand' : 'Raise hand';
    ['people', 'chat', 'info', 'notes', 'ai'].forEach(function (k) { $('tb-' + k).setAttribute('aria-pressed', String(S.panel === k)); });
    renderCcButton();
    var badge = $('chat-badge'); badge.textContent = S.unread > 9 ? '9+' : String(S.unread); badge.classList.toggle('hidden', !S.unread || S.panel === 'chat');
  }

  // ---------------------------------------------------------------- panels
  function openPanel(name) {
    var was = S.panel;
    S.panel = S.panel === name ? null : name;
    var panel = $('panel');
    panel.classList.toggle('hidden', !S.panel);
    panel.classList.toggle('panel-notes-open', S.panel === 'notes');
    panel.classList.toggle('panel-ai-open', S.panel === 'ai');
    ['people', 'chat', 'info', 'notes', 'ai'].forEach(function (k) { $('panel-' + k).hidden = S.panel !== k; });
    $('panel-title').textContent = { people: 'People', chat: 'In-call messages', info: 'Meeting details', notes: 'Notes', ai: 'AI notes' }[S.panel] || '';
    if (was === 'notes' && S.panel !== 'notes') notesFlush(false);
    if (S.panel === 'notes') { notesCaptionButton(); notesRenderActions(); setTimeout(function () { var t = notesEl(); if (t) t.focus(); }, 30); }
    if (S.panel === 'chat') { S.unread = 0; var l = $('chat-list'); l.scrollTop = l.scrollHeight; setTimeout(function () { $('chat-input').focus(); }, 30); }
    if (S.panel === 'people') renderPeople();
    if (S.panel === 'info') renderInfo();
    if (S.panel === 'ai') aiOpened();
    renderToolbar();
    requestAnimationFrame(layoutGrid);
  }

  function renderPeople() {
    var box = $('panel-people'), frag = document.createDocumentFragment();
    var all = Object.keys(S.participants).map(function (k) { return S.participants[k]; });
    var waiting = all.filter(function (p) { return p.status === 'waiting'; });
    var joined = all.filter(function (p) { return p.status === 'joined'; }).sort(function (a, b) { return (b.is_me ? 1 : 0) - (a.is_me ? 1 : 0) || a.pid - b.pid; });
    if (CFG.is_host) {
      var row = el('div', 'toggle-row');
      var lab = el('span', null, 'Require approval to join'); lab.id = 'lock-label';
      var sw = el('button', 'switch'); sw.type = 'button'; sw.id = 'lock-switch'; sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', String(S.knock)); sw.setAttribute('aria-labelledby', 'lock-label');
      sw.addEventListener('click', function () { var v = !S.knock; setKnock(v); send('lock', { knock: v }).then(function (r) { if (!r.ok) { setKnock(!v); toast('Could not change the setting'); } }); });
      row.appendChild(lab); row.appendChild(sw); frag.appendChild(row);
    }
    if (waiting.length) {
      frag.appendChild(el('div', 'people-section', 'Waiting to join (' + waiting.length + ')'));
      var wl = el('ul', 'people-list');
      waiting.forEach(function (p) {
        var li = personRow(p, 'Asking to join');
        var acts = li.querySelector('.pact');
        acts.appendChild(miniBtn('Deny', false, function () { hostCmd('deny', p.pid); }));
        acts.appendChild(miniBtn('Admit', true, function () { hostCmd('admit', p.pid); }));
        wl.appendChild(li);
      });
      frag.appendChild(wl);
    }
    frag.appendChild(el('div', 'people-section', 'In the call (' + joined.length + ')'));
    var ul = el('ul', 'people-list');
    joined.forEach(function (p) {
      var st = p.is_me ? { mic: S.mic, hand: S.hand, screen: S.screen } : (p.state || {});
      var li = personRow(p, p.role === 'observer' ? 'Admin observing' : p.role === 'host' ? 'Meeting host' : (st.screen ? 'Presenting' : ''));
      var acts = li.querySelector('.pact');
      if (st.hand) { var h = el('span'); h.innerHTML = icon('hand'); h.title = 'Hand raised'; h.style.color = 'var(--call-hand)'; acts.appendChild(h); }
      if (!p.is_me) {
        var pm = el('button', 'icon-btn pm-btn'); pm.type = 'button'; pm.innerHTML = icon('chat');
        pm.setAttribute('aria-label', 'Send private message to ' + p.name); pm.title = 'Send private message';
        pm.addEventListener('click', function () { openChatWith(p.pid); });
        acts.appendChild(pm);
      }
      if (CFG.is_host && !p.is_me) {
        var mb = el('button', 'icon-btn'); mb.type = 'button'; mb.innerHTML = icon(st.mic ? 'mic' : 'micOff');
        mb.setAttribute('aria-label', st.mic ? 'Mute ' + p.name : p.name + ' is muted'); mb.title = mb.getAttribute('aria-label'); mb.disabled = !st.mic;
        mb.addEventListener('click', function () { hostCmd('mute', p.pid); });
        acts.appendChild(mb);
        if (p.role !== 'host') {
          var rb = el('button', 'icon-btn'); rb.type = 'button'; rb.innerHTML = icon('remove');
          rb.setAttribute('aria-label', 'Remove ' + p.name + ' from the call'); rb.title = rb.getAttribute('aria-label');
          rb.addEventListener('click', function () { if (confirm('Remove ' + p.name + ' from the call?')) hostCmd('remove', p.pid); });
          acts.appendChild(rb);
        }
      } else {
        var mi = el('span'); mi.innerHTML = icon(st.mic ? 'mic' : 'micOff'); mi.title = st.mic ? 'Microphone on' : 'Microphone off'; acts.appendChild(mi);
      }
      ul.appendChild(li);
    });
    frag.appendChild(ul);
    // keep focus where possible
    var focusedId = document.activeElement && document.activeElement.id;
    box.innerHTML = ''; box.appendChild(frag);
    if (focusedId && $(focusedId) && box.contains($(focusedId))) $(focusedId).focus();
  }
  function personRow(p, sub) {
    var li = el('li', 'person'); li.dataset.pid = p.pid;
    var av = el('span', 'pav'); av.appendChild(el('b', 'av-l')); var pi = el('img'); pi.alt = ''; pi.hidden = true; av.appendChild(pi);
    av.setAttribute('aria-hidden', 'true'); paintAvatar(av, p.name, p.is_me ? S.avatar : safeAvatar(p.avatar));
    var nm = el('span', 'pname', p.name + (p.is_me ? ' (You)' : ''));
    if (sub) nm.appendChild(el('small', null, sub));
    li.appendChild(av); li.appendChild(nm); li.appendChild(el('span', 'pact'));
    return li;
  }
  function miniBtn(label, primary, fn) { var b = el('button', 'mini-btn' + (primary ? ' primary' : ''), label); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function hostCmd(type, pid) {
    if (OBSERVER) return;
    var who = nameOf(pid);
    send(type, { pid: pid }).then(function (r) {
      if (!r.ok) { toast(r.json && r.json.error === 'full' ? 'The call is full' : 'That didn\'t work. Try again.'); return; }
      if (type === 'admit' || type === 'deny') { removeKnockToast(pid); delete S.knockToasted[pid]; if (S.participants[pid]) S.participants[pid].status = type === 'admit' ? 'joined' : 'denied'; if (type === 'deny') delete S.participants[pid]; }
      if (type === 'mute') { toast(who + ' was muted'); if (S.participants[pid]) S.participants[pid].state.mic = false; }
      if (type === 'remove') { if (S.participants[pid]) S.participants[pid]._removed = true; toast(who + ' was removed'); }
      renderCall();
      schedulePoll(150);
    });
  }
  function setKnock(v) {
    S.knock = v;
    var sw = $('lock-switch'); if (sw) sw.setAttribute('aria-checked', String(v));
  }

  function renderInfo() {
    var box = $('panel-info');
    if (box._built) { return; }
    box._built = true;
    var b = el('div', 'info-block');
    b.appendChild(el('h3', null, 'Joining info'));
    var l = el('div', 'info-link', LINK); b.appendChild(l);
    var cb = el('button', 'btn copy-btn'); cb.type = 'button'; cb.innerHTML = icon('copy') + '<span>Copy joining info</span>';
    cb.addEventListener('click', function () { copyText(LINK).then(function () { toast('Link copied to clipboard'); }); });
    b.appendChild(cb);
    b.appendChild(el('h3', null, 'Title')); b.appendChild(el('p', null, CFG.title));
    b.appendChild(el('h3', null, 'Host')); b.appendChild(el('p', null, CFG.host_name));
    b.appendChild(el('h3', null, 'Meeting code')); b.appendChild(el('p', null, CFG.code));
    b.appendChild(el('h3', null, 'Keyboard shortcuts')); b.appendChild(el('p', null, MOD + '+D microphone · ' + MOD + '+E camera'));
    box.appendChild(b);
  }

  // ---------------------------------------------------------------- chat
  var chatIds = {};
  // Private (direct) messages: a chat signal with `to` set. The server only delivers it to that participant; the
  // sender echoes it locally. History from join never includes them.
  function chatPeers() {
    return Object.keys(S.participants).map(function (k) { return S.participants[k]; })
      .filter(function (p) { return p.status === 'joined' && !p.is_me && p.pid !== S.me && !p._removed; })
      .sort(function (a, b) { return a.pid - b.pid; });
  }
  /** Rebuild the To: picker when the set of people changes; fall back to Everyone when the recipient left. */
  function syncChatTo() {
    var sel = $('chat-to'); if (!sel) return;
    var peers = chatPeers();
    var key = peers.map(function (p) { return p.pid + ':' + p.name; }).join('|');
    if (key !== S.chatToKey) {
      S.chatToKey = key;
      while (sel.options.length > 1) sel.remove(1);
      peers.forEach(function (p) { var o = el('option', null, p.name); o.value = String(p.pid); sel.appendChild(o); });
    }
    if (S.chatTo != null && !peers.some(function (p) { return p.pid === S.chatTo; })) {
      var gone = S.chatToName || 'That person';
      setChatTo(null);
      chatNote(gone + ' left the call. Messages now go to everyone.');
    } else {
      sel.value = S.chatTo == null ? '' : String(S.chatTo);
    }
  }
  function setChatTo(pid) {
    var p = pid == null ? null : S.participants[pid];
    S.chatTo = p ? p.pid : null; S.chatToName = p ? p.name : '';
    var sel = $('chat-to'), inp = $('chat-input'), form = $('chat-form');
    if (sel) sel.value = S.chatTo == null ? '' : String(S.chatTo);
    var priv = S.chatTo != null;
    form.classList.toggle('private', priv); $('chat-to-row').classList.toggle('private', priv);
    inp.placeholder = priv ? 'Message ' + S.chatToName + ' privately' : 'Send a message';
    $('chat-input-label').textContent = priv ? 'Send a private message to ' + S.chatToName : 'Send a message to everyone';
    if (priv) chatNote('');
  }
  function chatNote(text) {
    var n = $('chat-to-note'); if (!n) return;
    clearTimeout(n._t);
    n.textContent = text; n.hidden = !text;
    if (text) n._t = setTimeout(function () { n.hidden = true; n.textContent = ''; }, 6000);
  }
  function openChatWith(pid) {
    if (!S.participants[pid] || S.participants[pid].status !== 'joined') { toast(nameOf(pid) + ' is no longer in the call'); return; }
    syncChatTo(); setChatTo(pid);
    if (S.panel !== 'chat') openPanel('chat');
    setTimeout(function () { $('chat-input').focus(); }, 40);
  }
  function addChat(s, history) {
    if (s.id && chatIds[s.id]) return;
    if (s.id) chatIds[s.id] = true;
    var d = typeof s.text === 'string' ? s : b64d(s.data);
    if (!d.text || typeof d.text !== 'string') return;
    var mine = s.from === S.me || s.mine;
    var priv = s.to != null;
    if (priv && !mine && s.to !== S.me) return; // never show someone else's private message
    var fromName = s.name || nameOf(s.from);
    var li = el('li', priv ? 'priv' + (mine ? ' out' : ' in') : null);
    var meta = el('div', 'chat-meta', mine ? 'You' : fromName);
    var tm = el('time', null, fmtTime(s.at)); if (s.at) tm.setAttribute('datetime', s.at); meta.appendChild(tm);
    li.appendChild(meta);
    if (priv) {
      var pl = el('div', 'chat-priv'); var lk = el('span', 'lk'); lk.innerHTML = icon('lock'); pl.appendChild(lk);
      pl.appendChild(el('span', 'pl-t', mine ? 'Privately to ' + (s.toName || nameOf(s.to)) : 'Privately from ' + fromName));
      if (!mine) {
        var rb = el('button', 'chat-reply', 'Reply'); rb.type = 'button';
        rb.setAttribute('aria-label', 'Reply privately to ' + fromName);
        rb.addEventListener('click', function () { openChatWith(s.from); });
        pl.appendChild(rb);
      }
      li.appendChild(pl);
    }
    li.appendChild(el('div', 'chat-text', d.text));
    var list = $('chat-list'), atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.appendChild(li);
    if (atBottom || mine) list.scrollTop = list.scrollHeight;
    if (!history && !mine && S.panel !== 'chat') {
      S.unread++; renderToolbar();
      if (priv) toast(fromName + ' sent you a private message', [{ label: 'Open', fn: function () { openChatWith(s.from); } }]);
      else toast(fromName + ': ' + (d.text.length > 80 ? d.text.slice(0, 80) + '…' : d.text), [{ label: 'Reply', fn: function () { if (S.panel !== 'chat') openPanel('chat'); } }]);
    }
  }
  function sendChat(e) {
    e.preventDefault();
    var inp = $('chat-input'), text = inp.value.trim();
    if (!text) return;
    var to = S.chatTo, toName = S.chatToName;
    inp.value = '';
    send('chat', { text: text }, to).then(function (r) {
      if (r.ok) addChat({ id: r.json.id, from: S.me, mine: true, to: to, toName: toName, text: text, at: new Date().toISOString() }, true);
      else if (to != null && r.json && r.json.error === 'bad_target') {
        inp.value = text; if (S.chatTo === to) setChatTo(null);
        chatNote(toName + ' is no longer in the call. Message not sent.');
      } else { toast('Message not sent'); inp.value = text; }
    });
  }
  function onChatToChange() {
    var v = $('chat-to').value;
    setChatTo(v === '' ? null : +v);
  }

  // ---------------------------------------------------------------- reactions
  function floatReaction(emoji, name) {
    if (REACTIONS.indexOf(emoji) < 0) return;
    var layer = $('reactions-layer'), f = el('div', 'float-react');
    f.appendChild(el('span', 'fe', emoji)); f.appendChild(el('span', 'fn', name || ''));
    f.style.left = (8 + Math.random() * 30) + '%';
    layer.appendChild(f);
    setTimeout(function () { f.remove(); }, 4000);
  }
  function sendReaction(emoji) {
    floatReaction(emoji, 'You');
    send('reaction', { emoji: emoji });
    closePops();
  }

  // ---------------------------------------------------------------- toasts / banner / status
  function toast(text, actions, opts) {
    var box = $('toasts'); if (!box) return null;
    var t = el('div', 'toast'); t.setAttribute('role', 'status');
    t.appendChild(el('span', 't-text', text));
    (actions || []).forEach(function (a) {
      var b = el('button', a.primary ? 't-primary' : '', a.label); b.type = 'button';
      b.addEventListener('click', function () { a.fn(); t.remove(); });
      t.appendChild(b);
    });
    var x = el('button', 't-close'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); x.innerHTML = icon('close');
    x.style.padding = '4px'; x.style.color = '#5f6368';
    x.addEventListener('click', function () { t.remove(); }); t.appendChild(x);
    box.appendChild(t);
    while (box.children.length > 4) box.firstChild.remove();
    var ms = (opts && opts.ms) || (actions && actions.length ? 12000 : 4500);
    if (ms > 0) setTimeout(function () { t.remove(); }, ms);
    return t;
  }
  var knockToasts = {};
  function knockToast(pid, name) {
    if (!pid || S.knockToasted[pid]) return;
    var p = S.participants[pid];
    if (p && p.status === 'joined') return;
    S.knockToasted[pid] = true;
    var t = toast((name || 'Someone') + ' wants to join this call', [
      { label: 'View', fn: function () { if (S.panel !== 'people') openPanel('people'); } },
      { label: 'Admit', primary: true, fn: function () { hostCmd('admit', pid); } }
    ], { ms: 30000 });
    if (t) { t.classList.add('knock-toast'); t.dataset.pid = pid; knockToasts[pid] = t; }
  }
  function removeKnockToast(pid) { var t = knockToasts[pid]; if (t) { t.remove(); delete knockToasts[pid]; } }

  function banner(text) {
    var b = $('banner'); if (!b) return;
    if (!text) { b.classList.add('hidden'); return; }
    $('banner-text').textContent = text; b.classList.remove('hidden');
  }

  function showStatus(kind) {
    S.view = 'status';
    stopPolling();
    $('green').classList.add('hidden'); $('call').classList.add('hidden');
    var box = $('status'); box.classList.remove('hidden'); box.dataset.kind = kind;
    var map = {
      left: ['You left the meeting', '', 'end', true],
      ended: ['This meeting has ended', 'The host ended the meeting for everyone.', 'end', false],
      removed: ['You\'ve been removed from the meeting', 'The host removed you from this call.', 'block', false],
      dropped: ['You were disconnected', 'Your connection to the meeting was lost.', 'end', true]
    }[kind] || ['Meeting', '', 'info', true];
    $('status-title').textContent = map[0];
    $('status-text').textContent = map[1];
    $('status-ico').innerHTML = icon(map[2]);
    $('status-rejoin').classList.toggle('hidden', !map[3]);
    document.title = map[0] + ' · ' + (CFG.app || 'SmartMeet');
  }

  function onEnded() { if (S.ended) return; S.ended = true; teardown(); showStatus('ended'); }
  function onRemoved() { teardown(); showStatus('removed'); }

  function teardown() {
    notesFlush(true);
    aiStop();
    ccStopRecognizer();
    fbStopAll();
    stopPolling();
    window.removeEventListener('pagehide', leaveBeacon);
    Object.keys(S.peers).forEach(function (pid) { dropPeer(+pid); });
    [S.audioTrack, S.videoTrack, S.screenTrack].forEach(function (t) { if (t) try { t.stop(); } catch (e) {} });
    S.audioTrack = S.videoTrack = S.screenTrack = null;
    Object.keys(meters).forEach(detachMeter);
    if (audioCtx) { try { audioCtx.close(); } catch (e) {} audioCtx = null; }
    if (preview) preview.srcObject = null;
    document.querySelectorAll('#stage-wrap video').forEach(function (v) { v.srcObject = null; });
  }

  function leaveBeacon() {
    if (!S.me || !S.token) return;
    try { fetch(API + '/leave', { method: 'POST', keepalive: true, headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()), body: JSON.stringify({ pid: S.me, token: S.token }) }); } catch (e) {}
  }
  function leave() {
    aiFinalBeacon();                       // before leaveBeacon: the server only accepts notes from a live participant
    leaveBeacon();
    S.status = 'left';
    teardown();
    showStatus('left');
  }
  function endForAll() {
    if (OBSERVER) return;
    aiFinalBeacon();
    send('end', {}).then(function () { leaveBeacon(); teardown(); S.ended = true; showStatus('ended'); $('status-text').textContent = 'You ended the meeting for everyone.'; });
  }

  // ---------------------------------------------------------------- live captions
  // Each participant transcribes their OWN mic (Web Speech API, on-device first when the browser offers it).
  // Interim + final lines go to every peer over the per-peer `captions` RTCDataChannel (no poll latency);
  // final lines are also POSTed as a `caption` signal so the server can store them for the notetaker transcript.
  // Receivers dedupe by id: the server copy is shown only if the data-channel copy never arrived.
  var LANGS = [
    ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['en-IN', 'English (India)'], ['bn-BD', 'বাংলা'], ['bn-IN', 'বাংলা (ভারত)'],
    ['hi-IN', 'हिन्दी'], ['ur-PK', 'اردو'], ['ar-SA', 'العربية'], ['es-ES', 'Español'], ['es-MX', 'Español (México)'],
    ['fr-FR', 'Français'], ['de-DE', 'Deutsch'], ['it-IT', 'Italiano'], ['pt-BR', 'Português (Brasil)'], ['ru-RU', 'Русский'],
    ['tr-TR', 'Türkçe'], ['id-ID', 'Bahasa Indonesia'], ['ms-MY', 'Bahasa Melayu'], ['ta-IN', 'தமிழ்'], ['zh-CN', '中文 (简体)'],
    ['ja-JP', '日本語'], ['ko-KR', '한국어']
  ];
  function defaultLang() {
    var saved = ''; try { saved = localStorage.getItem('smartmeet-cc-lang') || ''; } catch (e) {}
    if (saved) return saved;
    var nav = navigator.language || 'en-US', i;
    for (i = 0; i < LANGS.length; i++) if (/^en-/i.test(nav) && LANGS[i][0].toLowerCase() === nav.toLowerCase()) return LANGS[i][0];
    return 'en-US';
  }
  function langName(code) { for (var i = 0; i < LANGS.length; i++) if (LANGS[i][0] === code) return LANGS[i][1]; return code; }
  function SRClass() { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  var CC = { on: true, lang: defaultLang(), rec: null, sess: 0, utt: {}, done: {}, seq: 0, seen: new Map(), lines: {}, order: [],
    fails: 0, restartT: null, nextDelay: 250, local: null, trackOk: true, blocked: false, installing: false, hintT: null,
    lastErr: null, lastErrAt: 0, lastResultAt: 0, lastSpeechAt: 0, onset: 0, ownAt: {}, health: null, sentKey: null, beatAt: 0, hintDismissed: null };
  // Spoken-task capture (Notes): the recognizer also runs with CC off while this is on; see autoCap*.
  var SN = window.SmartNotes || null;
  if (SN && SN.setRoster) SN.setRoster(CFG.team_members); // team roster from config (room.php)
  var AUTO = { key: 'smartmeet-autotasks', on: true, ids: new Map(), recent: [], pending: [], composing: false,
    toastAt: 0, toastMore: 0, toastT: null, filter: 'all' };
  try { AUTO.on = localStorage.getItem(AUTO.key) !== '0'; } catch (e) {}
  function autoCapOn() { return !!SN && AUTO.on; }

  try { CC.on = localStorage.getItem('smartmeet-cc-on') !== '0'; } catch (e) {}
  function ccToggle() {
    CC.on = !CC.on;
    try { localStorage.setItem('smartmeet-cc-on', CC.on ? '1' : '0'); } catch (e) {}
    if (CC.on) {
      CC.blocked = false; CC.fails = 0;
      if (OBSERVER) ccHint('Showing captions from other participants. Your microphone stays off.');
      else if (!SRClass()) ccHint('Your browser can\'t transcribe — others\' captions still show');
      else if (!S.mic) ccHint('Captions are on. Turn on your microphone to caption yourself.');
    } else {
      if (!autoCapOn()) ccStopRecognizer();      // spoken-task capture keeps transcribing in the background
      Object.keys(CC.lines).forEach(function (id) { ccRemoveLine(id); });
      ccHint(null);
    }
    renderCcButton(); ccSync();
    $('captions').classList.toggle('hidden', !CC.on);
  }
  function ccWanted() { return !OBSERVER && (CC.on || autoCapOn()) && S.view === 'call' && S.mic && !!S.audioTrack && !!SRClass() && !CC.blocked; }
  function ccSync() {
    if (ccWanted()) { if (!CC.rec && !CC.restartT) ccStartRecognizer(); }
    else if (CC.rec || CC.restartT) ccStopRecognizer(true);
    autoCapRender();
  }
  function ccScheduleRestart(ms) {
    clearTimeout(CC.restartT); CC.restartT = null;
    if (!ccWanted()) return;
    CC.restartT = setTimeout(function () { CC.restartT = null; ccSync(); }, ms == null ? CC.nextDelay : ms);
    CC.nextDelay = 250;
  }
  function withTimeout(p, ms, fallback) { return Promise.race([p, sleep(ms).then(function () { return fallback; })]); }
  /** true → run this language on-device; also starts a language-pack download when one is available. */
  async function ccLocalReady(C, lang) {
    try {
      var opts = { langs: [lang], processLocally: true }, a = null;
      if (typeof C.available === 'function') a = await withTimeout(C.available(opts), 2000, 'unavailable');
      else if (typeof C.availableOnDevice === 'function') a = await withTimeout(C.availableOnDevice(lang), 2000, 'unavailable');
      else return true; // property exists but no availability API: try on-device, fall back on error
      if (a === 'available') return true;
      if ((a === 'downloadable' || a === 'downloading') && !CC.installing) {
        var inst = typeof C.install === 'function' ? function () { return C.install(opts); } : typeof C.installOnDevice === 'function' ? function () { return C.installOnDevice(lang); } : null;
        if (inst) {
          CC.installing = true;
          Promise.resolve().then(inst).then(function (ok) {
            CC.installing = false;
            if (ok && CC.rec && !CC.rec._local && CC.lang === lang) { CC.local = true; ccStopRecognizer(); ccSync(); }
          }, function () { CC.installing = false; });
        }
      }
    } catch (e) {}
    return false;
  }
  async function ccStartRecognizer() {
    if (OBSERVER) return;
    var C = SRClass(); if (!C || CC.rec) return;
    var r;
    try { r = new C(); } catch (e) { CC.blocked = true; if (CC.on) ccHint('Your browser can\'t transcribe — others\' captions still show'); autoCapRender(); return; }
    CC.rec = r; r._sess = ++CC.sess; CC.utt = {}; CC.done = {};
    r.lang = CC.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    if ('processLocally' in r && CC.local !== false) {
      var loc = CC.local === true ? true : await ccLocalReady(C, CC.lang);
      if (CC.rec !== r) return;
      if (loc) { try { r.processLocally = true; r._local = true; } catch (e) {} }
    }
    r.onresult = function (e) { if (CC.rec === r || r._stopping) ccOnResult(e, r._sess); };
    r.onerror = function (e) { if (CC.rec === r) ccOnError(r, e && e.error); };
    r.onend = function () {
      if (CC.rec !== r) return;
      CC.rec = null;
      ccScheduleRestart();
    };
    var started = false;
    if (S.audioTrack && CC.trackOk) { try { r.start(S.audioTrack); started = true; r._track = true; } catch (e) {} }
    if (!started) { try { r.start(); started = true; } catch (e2) {} }
    if (!started) { CC.rec = null; CC.fails++; ccScheduleRestart(Math.min(10000, 500 * Math.pow(2, CC.fails))); }
    autoCapRender();
  }
  function ccStopRecognizer(graceful) {
    clearTimeout(CC.restartT); CC.restartT = null;
    var r = CC.rec; CC.rec = null;
    if (!r) return;
    r._stopping = true;
    try { if (graceful) r.stop(); else r.abort(); } catch (e) {}
  }
  function ccOnError(r, err) {
    if (err === 'no-speech' || err === 'aborted') return;           // onend restarts
    CC.lastErr = err; CC.lastErrAt = Date.now();                   // reported to peers as our health (ccHealth)
    if ((err === 'language-not-supported' || err === 'service-not-allowed' || err === 'not-allowed') && r._local) {
      CC.local = false; CC.nextDelay = 100; return;                  // on-device not possible → default service
    }
    if (err === 'audio-capture' && r._track) { CC.trackOk = false; CC.nextDelay = 100; return; }
    if (err === 'not-allowed' || err === 'service-not-allowed') {
      CC.blocked = true; if (CC.on) ccHint('Speech recognition is blocked in this browser — others\' captions still show'); autoCapRender(); return;
    }
    if (err === 'language-not-supported') { CC.blocked = true; if (CC.on) ccHint('Captions aren\'t available in ' + langName(CC.lang) + '. Pick another language.'); autoCapRender(); return; }
    CC.fails++;                                                      // network, audio-capture, …: back off
    CC.nextDelay = Math.min(10000, 500 * Math.pow(2, Math.min(CC.fails, 5)));
  }
  function ccNewId() { return S.me + '-' + Date.now().toString(36) + '-' + (CC.seq++).toString(36); }
  function ccOnResult(e, sess) {
    for (var i = e.resultIndex; i < e.results.length; i++) {
      var res = e.results[i], key = sess + ':' + i;
      if (CC.done[key]) continue;
      var txt = String((res[0] && res[0].transcript) || '').replace(/\s+/g, ' ').trim();
      var u = CC.utt[key];
      if (!u) { if (!txt) continue; u = CC.utt[key] = { id: ccNewId(), t0: Date.now(), last: 0, timer: null, text: '' }; }
      if (res.isFinal) { CC.done[key] = 1; delete CC.utt[key]; ccEmitFinal(u, txt); }
      else if (txt && txt !== u.text) ccEmitInterim(u, txt);
    }
    CC.fails = 0; CC.lastErr = null; CC.lastResultAt = Date.now(); CC.ownAt[S.me] = CC.lastResultAt;
  }
  function ccEmitInterim(u, txt) {
    u.text = txt;
    showCaption({ id: u.id, name: 'You', text: txt, final: false });
    var now = Date.now(), gap = now - u.last;
    if (gap >= 150) { u.last = now; dcBroadcast(u.id, txt, false); }
    else if (!u.timer) u.timer = setTimeout(function () { u.timer = null; if (u.final) return; u.last = Date.now(); dcBroadcast(u.id, u.text, false); }, 150 - gap);
  }
  function ccEmitFinal(u, txt) {
    u.final = true; clearTimeout(u.timer);
    txt = (txt || u.text || '').slice(0, 500);
    if (!txt) { ccRemoveLine(u.id); return; }
    var now = Date.now();
    showCaption({ id: u.id, name: 'You', who: S.name, text: txt, final: true });
    dcBroadcast(u.id, txt, true);
    send('caption', { id: u.id, text: txt, final: true, lang: CC.lang, ts: u.t0, dur: Math.max(500, now - u.t0) });
  }
  function dcBroadcast(id, text, final) {
    dcSendAll(JSON.stringify({ id: id, name: S.name, text: text, final: !!final, ts: Date.now(), lang: CC.lang }));
  }
  function dcSendAll(msg) {
    Object.keys(S.peers).forEach(function (k) {
      var ch = S.peers[k].dc;
      if (ch && ch.readyState === 'open') { try { ch.send(msg); } catch (e) {} }
    });
  }
  function bindCaptionChannel(p, ch) {
    p.dc = ch;
    ch.onmessage = function (e) {
      if (typeof e.data !== 'string') return;
      // Screen annotations share this channel; they are tagged {"k":"ann",…} and never reach the caption parser.
      if (e.data.lastIndexOf('{"k":"ann"', 0) === 0) { if (ANN && p.dc === ch) ANN.onMessage(p.pid, e.data); return; }
      // Caption health + fallback capability ({"k":"cch",…}); the server rejects unknown participant state keys, so it travels here.
      if (e.data.lastIndexOf('{"k":"cch"', 0) === 0) { if (e.data.length < 300) onPeerHealth(p.pid, e.data); return; }
      if (e.data.length < 8000) onPeerCaption(p.pid, e.data);
    };
    ch.onopen = function () { CC.sentKey = null; if (ANN && p.dc === ch) ANN.onChannelOpen(p.pid); };
    if (ch.readyState === 'open') setTimeout(function () { if (ANN && p.dc === ch) ANN.onChannelOpen(p.pid); }, 0);
    ch.onclose = function () { if (p.dc === ch) p.dc = null; };
  }
  function ccMarkSeen(id) {
    CC.seen.set(id, 1);
    if (CC.seen.size > 1500) { var it = CC.seen.keys(); for (var i = 0; i < 500; i++) CC.seen.delete(it.next().value); }
  }
  function onPeerCaption(pid, raw) {
    var m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.id !== 'string' || m.id.length > 80 || typeof m.text !== 'string') return;
    var p = S.participants[pid];
    ccAccept(m, pid, p ? p.name : String(m.name || 'Someone').slice(0, 60));
  }
  function onServerCaption(d, from, name) {
    if (!d || typeof d.id !== 'string' || typeof d.text !== 'string' || from === S.me) return;
    ccAccept({ id: d.id, text: d.text, final: true, for: d.for }, from, name);
  }
  /** Shows or drops one caption line from `fromPid` (the speaker, or a listener transcribing `for`). Dedupes by id. */
  function ccAccept(m, fromPid, name) {
    var now = Date.now(), forPid = fbForOf(m);
    if (!forPid) CC.ownAt[fromPid] = now;          // the speaker's own recognizer is flowing
    if (CC.seen.has(m.id)) return;                 // a late interim after the final, or a duplicate
    if (forPid && now - (CC.ownAt[forPid] || 0) < OWN_WIN) { if (m.final) ccMarkSeen(m.id); return; } // own captions win
    if (m.final) ccMarkSeen(m.id);
    var fbName = forPid ? nameOf(forPid) : null;
    showCaption({ id: m.id, name: fbName || name, who: fbName || undefined, text: String(m.text).slice(0, 1000), final: !!m.final });
  }

  // ---------------------------------------------------------------- caption health + listener fallback
  // Every speaker reports how their own recognizer is doing ({"k":"cch","s":health,"c":canHelp} on the captions
  // channel). When a peer's voice is heard but not captioned (health failing, or no caption for ~6 s of speech),
  // ONE elected listener transcribes that peer's REMOTE audio track with its own SpeechRecognition and broadcasts
  // the lines with `for: <speaker pid>`. Election: lowest pid among joined, non-observer, capable peers, never the speaker.
  var CCH = {};                                    // pid -> {s, c, at}: peers' reported health and capability
  var CCH_FRESH = 15000, FB_MAX = 3, FB_SPEAK = 0.035, FB_GAP = 6000, OWN_WIN = 3000, SILENT_MS = 12000;
  var FB = { recs: {}, onset: {}, lastSp: {}, nextAt: {}, fails: {}, capable: null, probing: false };
  function fbForOf(m) { return typeof m.for === 'number' && m.for > 0 ? m.for : 0; }
  function onPeerHealth(pid, raw) {
    var m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.s !== 'string' || !/^(ok|off|muted|unsupported|blocked|error:[a-z-]{1,30})$/.test(m.s)) return;
    CCH[pid] = { s: m.s, c: m.c === 1 ? 1 : 0, at: Date.now() };
  }
  /** This browser's own recognizer health: ok | unsupported | blocked | muted | off | error:<code> (silent = no result while speaking). */
  function ccHealth() {
    if (OBSERVER) return 'off';
    if (!SRClass()) return 'unsupported';
    if (!S.mic || !S.audioTrack) return 'muted';
    if (!CC.on && !autoCapOn()) return 'off';
    if (CC.blocked) return 'blocked';
    var now = Date.now();
    if (CC.lastErr && now - CC.lastErrAt < 20000) return 'error:' + CC.lastErr;
    if (now - CC.lastSpeechAt < 1000 && now - Math.max(CC.onset, CC.lastResultAt) > SILENT_MS) return 'error:silent';
    return 'ok';
  }
  /** Whether this browser can act as a fallback listener: probed start(track) support, and captions are enabled here. */
  function fbCanHelp() { return !OBSERVER && FB.capable === true && (CC.on || autoCapOn()) && !!SRClass(); }
  function ccHealthTick() {
    if (OBSERVER || S.view !== 'call') return;
    var now = Date.now(), m = meters.local;
    if (S.mic && m && (m.lv || 0) > FB_SPEAK) { if (now - CC.lastSpeechAt > 1500) CC.onset = now; CC.lastSpeechAt = now; }
    var h = ccHealth(), cap = fbCanHelp() ? 1 : 0, key = h + '|' + cap;
    if (key !== CC.sentKey || now - CC.beatAt >= 5000) { CC.sentKey = key; CC.beatAt = now; dcSendAll(JSON.stringify({ k: 'cch', s: h, c: cap })); }
    CC.health = h;
    ccRenderHealth(h);
  }
  function ccHealthText(h) {
    var why = h === 'unsupported' ? 'browser' : h === 'blocked' || h === 'error:not-allowed' || h === 'error:service-not-allowed' ? 'blocked by browser'
      : h === 'error:silent' ? 'no speech recognized' : h === 'error:audio-capture' ? 'microphone'
      : h === 'error:language-not-supported' ? 'language' : h.replace(/^error:/, '');
    var fix = why === 'browser' ? 'Use Chrome or Edge on desktop for your subtitles.'
      : why === 'blocked by browser' ? 'Allow speech recognition for this site.'
      : why === 'no speech recognized' ? 'Check that your microphone is picking up your voice.'
      : why === 'microphone' ? 'Check that your microphone is selected and not used by another app.'
      : why === 'language' ? 'Pick another caption language.' : 'Check your internet connection.';
    return 'Your subtitles aren\'t working (' + why + '). ' + fix + ' Others will transcribe you automatically.';
  }
  /** Persistent (until dismissed) hint on the speaker's own screen while their mic is on and captioning is failing. */
  function ccRenderHealth(h) {
    var box = $('cc-health'); if (!box) return;
    var failing = h === 'blocked' || h === 'unsupported' || h.indexOf('error:') === 0;
    var wanted = !OBSERVER && S.view === 'call' && !!S.mic && (CC.on || autoCapOn());
    if (!wanted || !failing) { CC.hintDismissed = null; box.classList.add('hidden'); return; }
    if (CC.hintDismissed === h) { box.classList.add('hidden'); return; }
    $('cc-health-text').textContent = ccHealthText(h);
    box.classList.remove('hidden');
  }
  /** start(MediaStreamTrack) support: an immediate error means unsupported; a quiet 1.5 s means supported. */
  function fbProbe() {
    var C = SRClass(), ctx = actx();
    FB.probing = true;
    if (!C || !ctx || !ctx.createMediaStreamDestination) { FB.capable = false; return; }
    var r = null, t = null, settled = false;
    function settle(ok) { if (settled) return; settled = true; clearTimeout(t); FB.capable = ok; if (r) { try { r.abort(); } catch (e) {} } }
    try {
      var track = ctx.createMediaStreamDestination().stream.getAudioTracks()[0];
      r = new C(); r.lang = CC.lang; r.continuous = true; r.interimResults = true;
      r.onerror = function () { settle(false); };
      r.start(track);
      t = setTimeout(function () { settle(true); }, 1500);
    } catch (e) { settle(false); }
  }
  /** Peer's health as the speaker's own recognizer reports it; 'unknown' when no fresh report (older clients). */
  function fbHealth(X, now) { var h = CCH[X]; return h && now - h.at < CCH_FRESH ? h.s : 'unknown'; }
  /** Lowest pid among capable, joined, non-observer participants (never the speaker X); null when none. */
  function fbElected(X) {
    var now = Date.now(), best = null;
    Object.keys(S.participants).forEach(function (k) {
      var pid = +k, p = S.participants[k];
      if (pid === X || !p || p.status !== 'joined' || p.role === 'observer') return;
      var h = CCH[pid], pc = S.peers[pid], ok;
      if (pid === S.me) ok = fbCanHelp();
      else ok = !!h && h.c === 1 && now - h.at < CCH_FRESH && !!pc && !!pc.dc && pc.dc.readyState === 'open';
      if (ok && (best === null || pid < best)) best = pid;
    });
    return best;
  }
  /** Keep an active fallback for X: they are still a joined speaker with mic on, and their own captions are not flowing. */
  function fbKeep(X, now) {
    var sp = S.participants[X];
    if (!sp || sp.status !== 'joined' || sp.role === 'observer' || !sp.state || !sp.state.mic) return false;
    var h = fbHealth(X, now);
    if (h === 'off' || h === 'muted') return false;
    return !(h === 'ok' && now - (CC.ownAt[X] || 0) < OWN_WIN);
  }
  /** Start a fallback for X: speech heard now, and either X reports failing captioning or ~6 s of speech went uncaptioned. */
  function fbWant(X, now) {
    if (!fbKeep(X, now)) return false;
    if (!FB.lastSp[X] || now - FB.lastSp[X] > 1000) return false;
    var h = fbHealth(X, now);
    if (h !== 'ok' && h !== 'unknown') return true;
    return now - Math.max(FB.onset[X] || 0, CC.ownAt[X] || 0) >= FB_GAP;
  }
  function fbTick() {
    if (OBSERVER || S.view !== 'call' || !SRClass()) { fbStopAll(); return; }
    if (FB.capable === null && !FB.probing) fbProbe();
    var now = Date.now(), starts = [];
    Object.keys(S.participants).forEach(function (k) {
      var X = +k; if (X === S.me) return;
      var m = meters[k];
      if (m && (m.lv || 0) > FB_SPEAK) { if (now - (FB.lastSp[X] || 0) > 1500) FB.onset[X] = now; FB.lastSp[X] = now; }
      var p = S.peers[X], tr = p && p.streams && p.streams.audio ? p.streams.audio.getAudioTracks()[0] : null;
      var mine = fbElected(X) === S.me, e = FB.recs[X];
      if (e && (!mine || !fbKeep(X, now) || !tr || e.track !== tr)) { fbStop(X); e = null; }
      if (!e && mine && tr && tr.readyState === 'live' && now >= (FB.nextAt[X] || 0) && fbWant(X, now)) starts.push(X);
    });
    starts.forEach(function (X) { if (Object.keys(FB.recs).length < FB_MAX) fbStart(X); });
  }
  async function fbStart(X) {
    var C = SRClass(), p = S.peers[X];
    var tr = p && p.streams && p.streams.audio ? p.streams.audio.getAudioTracks()[0] : null;
    if (!C || !tr) return;
    var r; try { r = new C(); } catch (e) { FB.capable = false; return; }
    var e = { x: X, r: r, track: tr, sess: ++CC.sess, utt: {}, done: {}, seq: 0, stopped: false };
    FB.recs[X] = e;
    r.lang = CC.lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = function (ev) { if (!e.stopped) fbOnResult(e, ev); };
    r.onerror = function (ev) { if (!e.stopped) fbOnError(e, ev && ev.error); };
    r.onend = function () { if (e.stopped) return; e.stopped = true; if (FB.recs[X] === e) delete FB.recs[X]; };
    var go = function () {
      if (e.stopped) return;
      try { r.start(tr); } catch (err) { e.stopped = true; if (FB.recs[X] === e) delete FB.recs[X]; FB.capable = false; }
    };
    if ('processLocally' in r && CC.local !== false) {
      var loc = CC.local === true ? true : await ccLocalReady(C, CC.lang);
      if (loc && !e.stopped) { try { r.processLocally = true; } catch (x) {} }
    }
    go();
  }
  function fbStop(X) {
    var e = FB.recs[X]; if (!e) return;
    delete FB.recs[X]; e.stopped = true;
    try { e.r.abort(); } catch (x) {}
  }
  function fbStopAll() { Object.keys(FB.recs).forEach(function (k) { fbStop(+k); }); }
  function fbOnError(e, err) {
    var X = e.x;
    if (err === 'no-speech' || err === 'aborted') return;
    if (err === 'not-allowed' || err === 'service-not-allowed') { FB.capable = false; fbStop(X); return; }
    FB.fails[X] = (FB.fails[X] || 0) + 1;
    FB.nextAt[X] = Date.now() + Math.min(10000, 500 * Math.pow(2, Math.min(FB.fails[X], 5)));
    fbStop(X);
  }
  function fbOnResult(e, ev) {
    var X = e.x;
    for (var i = ev.resultIndex; i < ev.results.length; i++) {
      var res = ev.results[i], key = e.sess + ':' + i;
      if (e.done[key]) continue;
      var txt = String((res[0] && res[0].transcript) || '').replace(/\s+/g, ' ').trim();
      var u = e.utt[key];
      if (!u) { if (!txt) continue; u = e.utt[key] = { id: 'f' + S.me + '.' + X + '.' + (CC.seq++).toString(36), t0: Date.now(), last: 0, timer: null, text: '' }; }
      if (res.isFinal) { e.done[key] = 1; delete e.utt[key]; fbEmit(X, u, txt || u.text, true); }
      else if (txt && txt !== u.text) fbEmit(X, u, txt, false);
    }
    FB.fails[X] = 0;
  }
  function fbEmit(X, u, txt, final) {
    var now = Date.now();
    if (now - (CC.ownAt[X] || 0) < OWN_WIN) return;        // the speaker's own captions are flowing: they win
    if (final && !txt) { ccRemoveLine(u.id); return; }
    var name = nameOf(X);
    u.text = txt;
    showCaption({ id: u.id, name: name, who: name, text: txt, final: !!final });
    if (final) {
      u.final = true; clearTimeout(u.timer); ccMarkSeen(u.id);
      dcSendAll(JSON.stringify({ id: u.id, name: name, for: X, text: txt, final: true, ts: now, lang: CC.lang }));
      send('caption', { id: u.id, text: txt, final: true, lang: CC.lang, ts: u.t0, dur: Math.max(500, now - u.t0), for: X });
      return;
    }
    var gap = now - (u.last || 0);
    if (gap >= 150) { u.last = now; fbSendInterim(X, u); }
    else if (!u.timer) u.timer = setTimeout(function () { u.timer = null; if (u.final) return; u.last = Date.now(); fbSendInterim(X, u); }, 150 - gap);
  }
  function fbSendInterim(X, u) {
    dcSendAll(JSON.stringify({ id: u.id, name: nameOf(X), for: X, text: u.text, final: false, ts: Date.now(), lang: CC.lang }));
  }
  setInterval(function () { ccHealthTick(); fbTick(); }, 500);
  // overlay: ≤ 3 lines, newest at the bottom; each line fades after ~4 s without updates
  function showCaption(c) {
    notesOnCaption(c);
    aiOnCaption(c);
    if (!CC.on || S.view !== 'call') return;
    var box = $('captions'), line = CC.lines[c.id];
    if (!line) {
      line = el('div', 'cap-line');
      line.appendChild(el('span', 'cap-name')); line.appendChild(el('span', 'cap-text'));
      box.appendChild(line); CC.lines[c.id] = line; CC.order.push(c.id);
      while (CC.order.length > 3) ccRemoveLine(CC.order[0]);
    }
    line.dataset.final = String(!!c.final);
    line.firstChild.textContent = c.name;
    var t = c.text.length > 220 ? '…' + c.text.slice(-220).replace(/^\S*\s/, '') : c.text;
    line.lastChild.textContent = t;
    line._at = Date.now();
    line.classList.remove('fading');
  }
  function ccRemoveLine(id) {
    var line = CC.lines[id]; if (!line) return;
    delete CC.lines[id];
    var i = CC.order.indexOf(id); if (i >= 0) CC.order.splice(i, 1);
    line.remove();
  }
  setInterval(function () {
    var now = Date.now();
    Object.keys(CC.lines).forEach(function (id) {
      var line = CC.lines[id];
      if (now - line._at > 4000 && !line.classList.contains('fading')) {
        line.classList.add('fading');
        setTimeout(function () { if (CC.lines[id] === line && line.classList.contains('fading')) ccRemoveLine(id); }, 450);
      }
    });
  }, 250);
  function ccHint(text) {
    var h = $('cc-hint');
    clearTimeout(CC.hintT);
    if (!text) { h.classList.add('hidden'); return; }
    h.textContent = text; h.classList.remove('hidden');
    CC.hintT = setTimeout(function () { h.classList.add('hidden'); }, 7000);
  }
  function renderCcButton() {
    var b = $('tb-cc'); if (!b) return;
    setIcon(b, 'cc'); b.classList.toggle('active', CC.on); b.setAttribute('aria-pressed', String(CC.on));
    b.setAttribute('aria-label', CC.on ? 'Turn off captions' : 'Turn on captions'); b.title = b.getAttribute('aria-label') + ' (' + langName(CC.lang) + ')';
  }
  function buildLangMenu() {
    var pop = $('cc-pop'); pop.innerHTML = '';
    var head = el('div', 'cc-head', 'Caption language'); head.setAttribute('aria-hidden', 'true'); pop.appendChild(head);
    if (!SRClass()) pop.appendChild(el('p', 'cc-note', 'Your browser can\'t transcribe — others\' captions still show'));
    var list = el('div', 'cc-list');
    LANGS.forEach(function (l) {
      var b = el('button', 'cc-lang'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.lang = l[0];
      b.setAttribute('aria-checked', String(l[0] === CC.lang)); b.dataset.lang = l[0];
      b.appendChild(el('span', null, l[1])); b.appendChild(el('small', null, l[0]));
      b.addEventListener('click', function () { setCcLang(l[0]); closePops(); });
      list.appendChild(b);
    });
    pop.appendChild(list);
  }
  function setCcLang(code) {
    CC.lang = code; CC.local = null; CC.blocked = false;
    try { localStorage.setItem('smartmeet-cc-lang', code); } catch (e) {}
    document.querySelectorAll('#cc-pop .cc-lang').forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.lang === code)); });
    renderCcButton();
    if (CC.rec) { ccStopRecognizer(); }
    ccSync();
    if (S.view === 'call') toast('Captions: ' + langName(code));
  }

  // ---------------------------------------------------------------- popovers
  var POP_TRIGGER = { 'react-pop': 'tb-react', 'leave-pop': 'tb-leave', 'cc-pop': 'tb-cc-lang', 'more-pop': 'tb-more', 'layout-pop': 'tb-more',
    'mic-pop': 'tb-mic-dev', 'cam-pop': 'tb-cam-dev', 'gr-photo-pop': 'gr-avatar' };
  /** Arrow keys / Home / End move between the items of an open menu; Esc returns focus to the button that opened it. */
  function menuKeys(e) {
    var pop = e.target.closest && e.target.closest('.popover, .gr-pop'); if (!pop) return;
    if (e.key === 'Escape') { var trig = $(POP_TRIGGER[pop.id]); setTimeout(function () { if (trig && trig.offsetParent !== null) trig.focus(); }, 0); return; }
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) < 0) return;
    var items = Array.prototype.filter.call(pop.querySelectorAll('[role^="menuitem"]'), function (b) { return !b.disabled && b.offsetParent !== null; });
    if (!items.length) return;
    var i = items.indexOf(document.activeElement), n = items.length;
    i = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? (i + 1) % n : (i - 1 + n) % n;
    e.preventDefault(); items[i].focus();
  }

  // ---------------------------------------------------------------- in-call device menus (mic/speaker caret, camera caret)
  var spkOk = 'setSinkId' in HTMLMediaElement.prototype;
  function currentDevice(k, items) {
    var id = S.devices[k];
    if (!id && k === 'mic' && S.audioTrack && S.audioTrack.getSettings) id = S.audioTrack.getSettings().deviceId;
    if (!id && k === 'cam' && S.videoTrack && S.videoTrack.getSettings) id = S.videoTrack.getSettings().deviceId;
    if (!items.some(function (d) { return d.deviceId === id; })) {
      var def = items.filter(function (d) { return d.deviceId === 'default'; })[0];
      id = def ? def.deviceId : (items[0] ? items[0].deviceId : '');
    }
    return id;
  }
  async function renderDevPop(which) {
    var pop = $(which + '-pop'); if (!pop || !md() || !md().enumerateDevices) return;
    var list = []; try { list = await md().enumerateDevices(); } catch (e) {}
    var secs = which === 'mic' ? [['mic', 'audioinput', 'Microphone', 'mic']].concat(spkOk ? [['spk', 'audiooutput', 'Speakers', 'speaker']] : []) : [['cam', 'videoinput', 'Camera', 'cam']];
    var focused = pop.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    pop.innerHTML = '';
    secs.forEach(function (sec) {
      var k = sec[0], items = list.filter(function (d) { return d.kind === sec[1]; }), cur = currentDevice(k, items);
      var head = el('div', 'dev-head'); head.innerHTML = icon(sec[3]); head.appendChild(el('span', null, sec[2])); head.setAttribute('aria-hidden', 'true'); pop.appendChild(head);
      var g = el('div', 'dev-list'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', sec[2]);
      if (!items.length) { var none = el('button', 'dev-item', k === 'spk' ? 'System default' : 'No ' + sec[2].toLowerCase() + ' found'); none.type = 'button'; none.disabled = true; none.setAttribute('role', 'menuitemradio'); none.setAttribute('aria-checked', 'false'); g.appendChild(none); }
      items.forEach(function (d, i) {
        var b = el('button', 'dev-item'); b.type = 'button'; b.setAttribute('role', 'menuitemradio');
        var label = d.label || (sec[2] + ' ' + (i + 1)); b.appendChild(el('span', null, label)); b.title = label;
        b.dataset.kind = k; b.dataset.id = d.deviceId; b.dataset.key = k + ':' + d.deviceId;
        b.setAttribute('aria-checked', String(d.deviceId === cur));
        b.addEventListener('click', function () {
          var trig = $(POP_TRIGGER[pop.id]); closePops(); if (trig) trig.focus();
          if (d.deviceId === cur && (k !== 'mic' || S.audioTrack)) return;
          switchDevice(k, d.deviceId).then(function () { if (k !== 'mic') fillDevices(); });
        });
        g.appendChild(b);
      });
      pop.appendChild(g);
    });
    if (focused) { var f = pop.querySelector('[data-key="' + (window.CSS && CSS.escape ? CSS.escape(focused) : focused) + '"]'); if (f) f.focus(); }
  }
  function openDevPop(which, btn) {
    var pop = $(which + '-pop');
    if (!pop.classList.contains('hidden')) { closePops(); return; }
    renderDevPop(which).then(function () { if (pop.classList.contains('hidden')) togglePop(which + '-pop', btn); });
  }

  // ---------------------------------------------------------------- layout chooser
  function buildLayoutMenu() {
    var pop = $('layout-pop'); pop.innerHTML = '';
    var head = el('div', 'cc-head', 'Change layout'); head.setAttribute('aria-hidden', 'true'); pop.appendChild(head);
    LAYOUTS.forEach(function (l) {
      var b = el('button', 'lay-item'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.dataset.layout = l[0];
      b.setAttribute('aria-checked', String(S.layout === l[0]));
      var ic = el('span', 'lay-ic lay-' + l[0]); ic.setAttribute('aria-hidden', 'true'); for (var i = 0; i < 4; i++) ic.appendChild(el('i'));
      var tx = el('span', 'lay-tx'); tx.appendChild(el('strong', null, l[1])); tx.appendChild(el('small', null, l[2]));
      b.appendChild(ic); b.appendChild(tx);
      b.addEventListener('click', function () { setLayout(l[0]); closePops(); $('tb-more').focus(); });
      pop.appendChild(b);
    });
  }
  function setLayout(v) {
    S.layout = v;
    try { localStorage.setItem('smartmeet-layout', v); } catch (e) {}
    document.querySelectorAll('#layout-pop .lay-item').forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.layout === v)); });
    renderCall();
  }

  // ---------------------------------------------------------------- profile photo
  function setMyAvatar(url) {
    S.avatar = safeAvatar(url);
    if (S.participants[S.me]) S.participants[S.me].avatar = S.avatar;
    renderMyAvatar();
    if (S.view === 'call') renderCall();
  }
  async function photoApi(path, body) {
    var r = await fetch(BASE + path, { method: 'POST', body: body, headers: { 'X-CSRF-Token': CSRF, 'Accept': 'application/json' }, credentials: 'same-origin', cache: 'no-store' });
    var j = null; try { j = await r.json(); } catch (e) {}
    return { ok: r.ok && j && !j.error, status: r.status, json: j || {} };
  }
  async function uploadPhoto(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('Choose an image file (JPG, PNG, WebP or GIF).'); return; }
    var fd = new FormData(); fd.append('photo', file, file.name || 'photo');
    try {
      var r = await photoApi('/api/avatar', fd);
      if (!r.ok || !safeAvatar(r.json.avatar)) { toast(r.json.error || r.json.message || (r.status === 413 ? 'That photo is too large.' : r.status === 401 || r.status === 419 ? 'Your session expired. Sign in again to change your photo.' : 'Could not update your profile photo.')); return; }
      S.avatarAt = Date.now(); setMyAvatar(r.json.avatar); toast('Profile photo updated');
    } catch (e) { toast('Could not upload the photo. Check your connection.'); }
  }
  async function removePhoto() {
    try {
      var r = await photoApi('/api/avatar/remove', new FormData());
      if (!r.ok && r.status >= 300) { toast(r.json.error || 'Could not remove your profile photo.'); return; }
      S.avatarAt = Date.now(); setMyAvatar(null); toast('Profile photo removed');
    } catch (e) { toast('Could not remove the photo. Check your connection.'); }
  }
  function closePops() {
    Object.keys(POP_TRIGGER).forEach(function (id) { var n = $(id); if (n) n.classList.add('hidden'); });
    Object.keys(POP_TRIGGER).forEach(function (id) { var n = $(POP_TRIGGER[id]); if (n) n.setAttribute('aria-expanded', 'false'); });
  }
  function togglePop(id, btn) {
    var pop = $(id), open = pop.classList.contains('hidden');
    closePops();
    if (open) { pop.classList.remove('hidden'); btn.setAttribute('aria-expanded', 'true'); var f = pop.querySelector('[aria-checked="true"]') || pop.querySelector('button'); if (f) f.focus(); }
  }

  // ---------------------------------------------------------------- private notes (Notes panel)
  // Notes never travel over signal or the data channel: they live in a textarea, are mirrored to localStorage
  // (room + user) on every keystroke and, for signed-in users, saved to /api/meetings/{code}/notes (debounced).
  var NOTES_MAX = 204800;
  var NOTES = {
    key: 'smartmeet-notes:' + CFG.code + ':' + (CFG.user && CFG.user.id ? 'u' + CFG.user.id : 'guest'),
    server: !!CFG.user, timer: null, retry: null, retryMs: 5000, inflight: null, savedBody: null,
    edited: false, loaded: false, lastCap: null, joinedAt: 0, tooBig: false
  };
  function notesEl() { return $('notes-input'); }
  function notesLocalRead() {
    try { var j = JSON.parse(localStorage.getItem(NOTES.key) || 'null'); return j && typeof j.body === 'string' ? j : null; } catch (e) { return null; }
  }
  function notesLocalWrite(body, synced) {
    try { localStorage.setItem(NOTES.key, JSON.stringify({ body: body, synced: !!synced, t: Date.now() })); } catch (e) {}
  }
  function notesBytes(s) { return new TextEncoder().encode(s).length; }
  function notesStatus(state, text) {
    var n = $('notes-status'); if (!n) return;
    n.dataset.state = state; n.textContent = text;
  }
  function notesDirty() { var t = notesEl(); return !!t && NOTES.server && t.value !== NOTES.savedBody; }
  function notesSetValue(body) {
    var t = notesEl(); if (!t) return;
    t.value = body; notesRenderActions();
  }
  var NOTES_PEOPLE = (window.SmartNotes && window.SmartNotes.PEOPLE || []).map(function (p) { return String(p.name); });
  function notesEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  /** '@Name' anywhere in the item → that person; no roster mention → '' (unassigned). */
  function notesItemOwners(text) {
    return NOTES_PEOPLE.filter(function (n) { return new RegExp('(^|[^\\p{L}\\p{N}_])@' + notesEsc(n) + '(?![\\p{L}\\p{N}_])', 'iu').test(text); });
  }
  /** Lines starting with "Action:" (optionally bulleted) → list under the editor + badge, filtered by the chip row. */
  function notesRenderActions() {
    var t = notesEl(), list = $('notes-action-list'); if (!t || !list) return;
    var items = [], counts = { all: 0, none: 0 };
    NOTES_PEOPLE.forEach(function (n) { counts[n] = 0; });
    t.value.split(/\r\n|\r|\n/).forEach(function (line, i) {
      var m = /^\s*(?:[-*]\s+)?action:\s*(.+)$/i.exec(line);
      if (!m || !m[1].trim()) return;
      var own = notesItemOwners(m[1]);
      items.push([i, m[1].trim(), own]);
      counts.all++;
      if (!own.length) counts.none++; else own.forEach(function (n) { counts[n]++; });
    });
    var f = AUTO.filter;
    var shown = items.filter(function (x) { return f === 'all' || (f === 'none' ? !x[2].length : x[2].indexOf(f) >= 0); });
    var sig = f + '\u0001' + shown.map(function (x) { return x[1]; }).join('\n');
    if (list._sig !== sig) {
      list._sig = sig;
      var frag = document.createDocumentFragment();
      shown.forEach(function (x) {
        var li = el('li'), b = el('button', 'na-item', x[1]); b.type = 'button'; b.dataset.line = String(x[0]);
        b.title = 'Go to this line in your notes';
        li.appendChild(b); frag.appendChild(li);
      });
      list.replaceChildren(frag);
      if (!shown.length) list.appendChild(el('li', 'na-empty', !items.length ? 'Lines starting with "Action:" show up here.'
        : f === 'none' ? 'No unassigned action items.' : 'No action items for ' + f + ' yet.'));
    } else {
      list.querySelectorAll('.na-item').forEach(function (b, i) { b.dataset.line = String(shown[i][0]); });
    }
    document.querySelectorAll('#notes-filter .na-chip').forEach(function (c) {
      var k = c.dataset.f, n = counts[k] || 0;
      c.setAttribute('aria-pressed', String(k === f));
      if (c.lastChild && c.lastChild.className === 'na-chip-n') c.lastChild.textContent = String(n);
    });
    $('notes-count').textContent = String(items.length);
    $('notes-count').classList.toggle('zero', !items.length);
  }
  function notesBuildFilter() {
    var row = $('notes-filter'); if (!row) return;
    var defs = [['all', 'All']].concat(NOTES_PEOPLE.map(function (n) { return [n, n]; }), [['none', 'Unassigned']]);
    var frag = document.createDocumentFragment();
    defs.forEach(function (d) {
      var b = el('button', 'na-chip'); b.type = 'button'; b.dataset.f = d[0]; b.setAttribute('aria-pressed', String(d[0] === AUTO.filter));
      b.appendChild(el('span', 'na-chip-l', d[1])); b.appendChild(el('span', 'na-chip-n', '0'));
      b.title = d[0] === 'all' ? 'Show all action items' : d[0] === 'none' ? 'Show action items without an @name' : 'Show action items for @' + d[0];
      frag.appendChild(b);
    });
    row.replaceChildren(frag);
    row.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.na-chip'); if (!b) return;
      AUTO.filter = b.dataset.f; notesRenderActions();
    });
  }
  function notesGoToLine(n) {
    var t = notesEl(), lines = t.value.split('\n'), pos = 0;
    for (var i = 0; i < n && i < lines.length; i++) pos += lines[i].length + 1;
    t.focus(); t.setSelectionRange(pos, pos + (lines[n] || '').length);
  }
  /** Insert text at the caret (keeps the browser undo stack where supported) and run the normal input path. */
  function notesInsert(text) {
    var t = notesEl(); if (!t) return;
    t.focus();
    var ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) {}
    if (!ok) {
      t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end');
      t.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  /** Start a fresh line (unless the caret already sits at the start of an empty line), then insert text. */
  function notesInsertLine(text) {
    var t = notesEl(); t.focus();
    var v = t.value, end = t.selectionEnd, lineEnd = v.indexOf('\n', end); if (lineEnd < 0) lineEnd = v.length;
    var lineStart = v.lastIndexOf('\n', end - 1) + 1;
    var emptyLine = v.slice(lineStart, lineEnd).trim() === '';
    if (emptyLine) { t.setSelectionRange(lineStart, lineEnd); notesInsert(text); return; }
    t.setSelectionRange(lineEnd, lineEnd);
    notesInsert('\n' + text);
  }
  function notesElapsed() {
    var start = S.startedAt || NOTES.joinedAt || Date.now();
    var s = Math.max(0, Math.floor((Date.now() + (S.startedAt ? (S.skew || 0) : 0) - start) / 1000));
    return '[' + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') + ']';
  }
  function notesCaptionButton() {
    var b = $('nt-cap'), w = $('nt-cap-wrap'); if (!b) return;
    var c = NOTES.lastCap;
    b.disabled = !c;
    if (c) {
      b.removeAttribute('aria-describedby');
      w.title = 'Insert: ' + c.name + ': ' + (c.text.length > 80 ? c.text.slice(0, 80) + '…' : c.text);
    } else {
      b.setAttribute('aria-describedby', 'nt-cap-why');
      w.title = 'No captions received yet. Turn on captions (CC) to use this.';
    }
  }
  function notesOnCaption(c) {
    if (!c || !c.final || !c.text) return;
    NOTES.lastCap = { name: String(c.name || 'Someone'), text: String(c.text).replace(/\s+/g, ' ').trim() };
    if (S.panel === 'notes') notesCaptionButton();
    autoCapOnCaption(c);
  }

  // ---------------------------------------------------------------- spoken tasks → Notes
  // Every FINAL caption (own mic or a peer's) runs through SmartNotes.detect*; hits become "Action:" lines appended
  // to the end of the private notes. Peers' text is untrusted: capped, only ever written via value/textContent.
  function autoCapNorm(r) { return (r.assignee || '') + '|' + String(r.task).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
  function autoCapSeen(id, norm) {
    var now = Date.now(), k = id + '\n' + norm;
    AUTO.recent = AUTO.recent.filter(function (x) { return now - x.t < 60000; });
    if (AUTO.ids.has(k) || AUTO.recent.some(function (x) { return x.n === norm; })) return true;
    AUTO.ids.set(k, now); AUTO.recent.push({ n: norm, t: now });
    if (AUTO.ids.size > 600) { var it = AUTO.ids.keys(); for (var i = 0; i < 200; i++) AUTO.ids.delete(it.next().value); }
    return false;
  }
  function autoCapOnCaption(c) {
    if (!autoCapOn() || !c || !c.final || typeof c.text !== 'string') return;
    var text = c.text.slice(0, 500), found;
    try { found = SN.detectAll ? SN.detectAll(text, c.who || c.name) : [SN.detect(text, c.who || c.name)]; } catch (e) { return; }
    var who = String(c.who || c.name || 'Someone').replace(/[\s\u2028\u2029]+/g, ' ').replace(/[()\[\]]/g, '').trim().slice(0, 60) || 'Someone';
    var id = String(c.id || '').slice(0, 80);
    (found || []).forEach(function (r) {
      if (!r || !r.task || autoCapSeen(id, autoCapNorm(r))) return;
      var task = String(r.task).replace(/[\s\u2028\u2029]+/g, ' ').trim().slice(0, 240);
      AUTO.pending.push({ line: 'Action: ' + (r.assignee ? '@' + r.assignee + ' — ' : '') + task + ' ' + notesElapsed() + ' (said by ' + who + ')', task: task, who: r.assignee });
    });
    autoCapFlush();
  }
  /** Append queued lines at the END of the notes without touching the caret, selection or scroll position. */
  function autoCapFlush() {
    var t = notesEl();
    if (!t || !AUTO.pending.length || AUTO.composing) return;
    if (NOTES.server && !NOTES.loaded) return;            // wait for the server copy, or it would be overwritten
    var items = AUTO.pending; AUTO.pending = [];
    var focused = document.activeElement === t, ss = t.selectionStart, se = t.selectionEnd, dir = t.selectionDirection;
    var st = t.scrollTop, body = t.closest('.panel-body'), bst = body ? body.scrollTop : 0;
    var v = t.value, add = items.map(function (x) { return x.line; }).join('\n');
    var sep = !v ? '' : /\n$/.test(v) ? '' : '\n';
    t.setRangeText(sep + add, v.length, v.length, 'preserve');
    if (focused) { try { t.setSelectionRange(ss, se, dir || 'none'); } catch (e) {} }
    t.scrollTop = st; if (body) body.scrollTop = bst;
    notesOnInput();                                       // dirty → debounced autosave + localStorage mirror + action list
    if (S.panel !== 'notes') autoCapToast(items);
  }
  function autoCapToast(items) {
    var now = Date.now();
    if (now - AUTO.toastAt >= 4000) {
      AUTO.toastAt = now;
      var x = items[0], more = items.length - 1;
      var txt = x.task.length > 70 ? x.task.slice(0, 70) + '…' : x.task;
      toast('Added to notes: ' + (x.who ? '@' + x.who + ' — ' : '') + txt + (more ? ' (+' + more + ' more)' : ''),
        [{ label: 'Open notes', fn: function () { if (S.panel !== 'notes') openPanel('notes'); } }], { ms: 5000 });
      return;
    }
    AUTO.toastMore += items.length;                       // rate-limited: one summary toast at the end of the window
    if (AUTO.toastT) return;
    AUTO.toastT = setTimeout(function () {
      AUTO.toastT = null;
      var n = AUTO.toastMore; AUTO.toastMore = 0;
      if (!n || S.panel === 'notes') return;
      AUTO.toastAt = Date.now();
      toast('Added ' + n + ' more ' + (n === 1 ? 'task' : 'tasks') + ' to notes', [{ label: 'Open notes', fn: function () { if (S.panel !== 'notes') openPanel('notes'); } }], { ms: 5000 });
    }, Math.max(0, 4000 - (now - AUTO.toastAt)));
  }
  function autoCapRender() {
    var sw = $('notes-auto-sw'), box = $('notes-auto'), txt = $('notes-auto-text'); if (!sw || !box) return;
    var on = autoCapOn(), live = on && !!CC.rec, why = '', eg = NOTES_PEOPLE[0] || 'Name';
    sw.setAttribute('aria-checked', String(on)); sw.disabled = !SN;
    if (!on) why = 'Turn on to add spoken tasks like "Hey ' + eg + ', send the report" to your notes automatically.';
    else if (OBSERVER) why = 'Adding tasks spoken by other participants. Your microphone stays off.';
    else if (!SRClass() || CC.blocked) why = 'Adding tasks spoken by others. This browser can\'t transcribe your microphone.';
    else if (!S.mic) why = 'Adding tasks spoken by others. Unmute to capture your own.';
    else why = 'Listening for tasks such as "Hey ' + eg + ', send the report". Only you see your notes.';
    box.dataset.state = !on ? 'off' : live ? 'live' : 'idle';
    txt.textContent = on ? 'Auto-capturing tasks from speech' : 'Auto-capture tasks from speech is off';
    box.title = why;
  }
  function autoCapToggle() {
    AUTO.on = !AUTO.on;
    try { localStorage.setItem(AUTO.key, AUTO.on ? '1' : '0'); } catch (e) {}
    if (!AUTO.on) AUTO.pending = [];
    if (AUTO.on) CC.fails = 0;
    ccSync(); autoCapRender();
  }
  function notesOnInput() {
    var t = notesEl();
    NOTES.edited = true;
    notesRenderActions();
    notesLocalWrite(t.value, !NOTES.server ? false : t.value === NOTES.savedBody);
    if (!NOTES.server) { notesStatus('local', 'Saved on this device'); return; }
    if (t.value === NOTES.savedBody) { clearTimeout(NOTES.timer); notesStatus('saved', 'Saved'); return; }
    notesStatus('saving', 'Saving…');
    clearTimeout(NOTES.timer);
    NOTES.timer = setTimeout(function () { notesSave(); }, 1500);
  }
  async function notesSave() {
    clearTimeout(NOTES.timer); NOTES.timer = null;
    clearTimeout(NOTES.retry); NOTES.retry = null;
    var t = notesEl(); if (!t || !NOTES.server || !NOTES.loaded) return;
    if (NOTES.inflight) { NOTES.timer = setTimeout(notesSave, 400); return; }
    var body = t.value;
    if (body === NOTES.savedBody) { notesStatus('saved', 'Saved'); return; }
    if (notesBytes(body) > NOTES_MAX) { NOTES.tooBig = true; notesStatus('error', 'Too long to save (200 KB max). Kept on this device.'); return; }
    NOTES.tooBig = false;
    notesStatus('saving', 'Saving…');
    var p = NOTES.inflight = fetch(API + '/notes', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-CSRF-Token': CSRF },
      body: JSON.stringify({ body: body })
    });
    try {
      var r = await p;
      if (r.ok) {
        NOTES.savedBody = body; NOTES.retryMs = 5000;
        if (t.value === body) { notesLocalWrite(body, true); notesStatus('saved', 'Saved'); }
        else { notesStatus('saving', 'Saving…'); NOTES.timer = setTimeout(notesSave, 1500); }
      } else if (r.status === 413) {
        NOTES.tooBig = true; notesStatus('error', 'Too long to save (200 KB max). Kept on this device.');
      } else if (r.status === 401 || r.status === 403) {
        NOTES.server = false; notesStatus('local', 'Saved on this device only (sign-in expired)');
      } else { throw new Error('HTTP ' + r.status); }
    } catch (e) {
      notesStatus('offline', 'Offline – will retry');
      NOTES.retry = setTimeout(notesSave, NOTES.retryMs);
      NOTES.retryMs = Math.min(NOTES.retryMs * 2, 30000);
    } finally { NOTES.inflight = null; }
  }
  /** Best-effort save that survives the page going away (panel close, leave, pagehide). */
  function notesFlush(unloading) {
    var t = notesEl(); if (!t) return;
    notesLocalWrite(t.value, NOTES.server && t.value === NOTES.savedBody);
    if (!notesDirty() || !NOTES.loaded || NOTES.tooBig) return;
    if (!unloading) { notesSave(); return; }
    var body = t.value, json = JSON.stringify({ body: body });
    if (json.length > 60000) { notesSave(); return; } // keepalive / beacon bodies are capped at 64 KB; localStorage keeps it for next time
    clearTimeout(NOTES.timer); clearTimeout(NOTES.retry);
    var done = function (ok) {
      if (ok) { NOTES.savedBody = body; if (t.value === body) { notesLocalWrite(body, true); notesStatus('saved', 'Saved'); return; } }
      if (notesDirty()) NOTES.timer = setTimeout(notesSave, ok ? 1500 : 5000); // page survived (tab switch): keep going
    };
    try {
      fetch(API + '/notes', { method: 'POST', keepalive: true, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF }, body: json })
        .then(function (r) { done(r.ok); }, function () { done(false); });
    } catch (e) {
      var sent = false;
      try { var fd = new FormData(); fd.append('_csrf', CSRF); fd.append('body', body); sent = navigator.sendBeacon(API + '/notes', fd); } catch (e2) {}
      if (!sent) done(false);
    }
  }
  /** After joining: fetch the server copy and reconcile it with the local mirror. */
  async function notesLoadServer() {
    NOTES.joinedAt = NOTES.joinedAt || Date.now();
    if (!NOTES.server || NOTES.loaded) return;
    try {
      var r = await fetch(API + '/notes', { credentials: 'same-origin', cache: 'no-store', headers: { 'Accept': 'application/json' } });
      if (r.status === 401 || r.status === 403) { NOTES.server = false; NOTES.loaded = true; notesStatus('local', 'Saved on this device only'); autoCapFlush(); return; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var j = await r.json(), server = typeof j.body === 'string' ? j.body : '';
      var local = notesLocalRead(), t = notesEl();
      NOTES.savedBody = server; NOTES.loaded = true;
      if (NOTES.edited || (local && !local.synced && local.body !== server)) {
        // Unsynced local edits (typed offline, or before a crash) are newer than the server copy: keep and upload them.
        if (!NOTES.edited && local) notesSetValue(local.body);
        if (t.value !== server) { notesStatus('saving', 'Saving…'); NOTES.timer = setTimeout(notesSave, 300); }
        else notesStatus('saved', 'Saved');
      } else {
        notesSetValue(server); notesLocalWrite(server, true);
        notesStatus(server ? 'saved' : '', server ? 'Saved' : '');
      }
      autoCapFlush();
    } catch (e) {
      notesStatus('offline', 'Offline – will retry');
      setTimeout(notesLoadServer, 5000);
    }
  }
  function notesKeydown(e) {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    var t = e.target; if (t.selectionStart !== t.selectionEnd) return;
    var v = t.value, pos = t.selectionStart, ls = v.lastIndexOf('\n', pos - 1) + 1;
    var m = /^(\s*)([-*]) (.*)$/.exec(v.slice(ls, pos));
    if (!m) return;
    e.preventDefault();
    if (!m[3].trim() && v.slice(pos, (v.indexOf('\n', pos) + 1 || v.length + 1) - 1).trim() === '') {
      t.setSelectionRange(ls, pos); // Enter on an empty bullet ends the list
      var del = false; try { del = document.execCommand('delete'); } catch (e2) {}
      if (!del) { t.setRangeText('', ls, pos, 'end'); t.dispatchEvent(new Event('input', { bubbles: true })); }
      return;
    }
    notesInsert('\n' + m[1] + m[2] + ' ');
  }
  function calcEval(src) {
    var s = String(src).replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\s+/g, '');
    if (!s || !/^[\d.+\-*/%^()]+$/.test(s) || !/\d/.test(s)) return null;
    var i = 0;
    function num() { var m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i)); if (!m) throw 0; i += m[0].length; return parseFloat(m[0]); }
    function atom() {
      if (s[i] === '-') { i++; return -atom(); }
      if (s[i] === '+') { i++; return atom(); }
      var v;
      if (s[i] === '(') { i++; v = expr(); if (s[i] !== ')') throw 0; i++; } else v = num();
      if (s[i] === '%') { i++; v = v / 100; }
      return v;
    }
    function pow() { var b = atom(); if (s[i] === '^') { i++; return Math.pow(b, pow()); } return b; }
    function term() { var v = pow(); while (s[i] === '*' || s[i] === '/') { var o = s[i++], r = pow(); v = o === '*' ? v * r : v / r; } return v; }
    function expr() { var v = term(); while (s[i] === '+' || s[i] === '-') { var o = s[i++], r = term(); v = o === '+' ? v + r : v - r; } return v; }
    try { var v = expr(); if (i !== s.length || !isFinite(v)) return null; return +v.toPrecision(12); } catch (e) { return null; }
  }
  function calcFmt(v) { return Math.abs(v) >= 1e15 || (v !== 0 && Math.abs(v) < 1e-6) ? String(v) : v.toLocaleString('en-US', { maximumFractionDigits: 10 }); }
  function notesInlineCalc(e) {
    if (e.inputType !== 'insertText' || e.data !== '=') return;
    var t = notesEl(), pos = t.selectionStart, v = t.value;
    var line = v.slice(v.lastIndexOf('\n', pos - 2) + 1, pos - 1);
    var m = /[\d(.\-−+][\d.,+\-−*/×÷%^()\s]*$/.exec(line); if (!m) return;
    var ex = m[0].replace(/^[\s+]+/, '');
    if (!/\d\s*[+\-−*/×÷%^]|%/.test(ex)) return;
    var r = calcEval(ex); if (r === null) return;
    notesInsert(' ' + calcFmt(r));
  }
  function calcWire() {
    var box = $('notes-calc'), inp = $('calc-in'), out = $('calc-out'), ins = $('calc-insert'), btn = $('nt-calc');
    function upd() { var r = calcEval(inp.value); out.textContent = r === null ? (inp.value.trim() ? '…' : '') : '= ' + calcFmt(r); ins.disabled = r === null; }
    btn.addEventListener('click', function () { box.hidden = !box.hidden; btn.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) inp.focus(); });
    inp.addEventListener('input', upd);
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); var r = calcEval(inp.value); if (r !== null) { inp.value = String(r); upd(); } }
      if (e.key === 'Escape') { e.stopPropagation(); box.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
    });
    $('calc-keys').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var k = b.dataset.k || b.textContent;
      if (k === 'C') inp.value = ''; else if (k === 'back') inp.value = inp.value.slice(0, -1); else inp.value += k;
      upd(); inp.focus();
    });
    ins.addEventListener('click', function () {
      var r = calcEval(inp.value); if (r === null) return;
      notesInsertLine(inp.value.trim() + ' = ' + calcFmt(r));
    });
  }
  function panelResizeWire() {
    var panel = $('panel'), h = $('panel-resize'); if (!panel || !h) return;
    var mq = window.matchMedia('(max-width: 900px)');
    function load(k) { try { return parseFloat(localStorage.getItem(k)) || 0; } catch (e) { return 0; } }
    function save(k, v) { try { if (v) localStorage.setItem(k, String(v)); else localStorage.removeItem(k); } catch (e) {} }
    function apply() {
      if (mq.matches) {
        panel.style.flexBasis = '';
        var f = load('smartmeet-panel-top'); panel.style.top = f ? (Math.min(.8, Math.max(.04, f)) * 100) + '%' : '';
      } else {
        panel.style.top = '';
        var w = load('smartmeet-panel-w'), max = Math.max(300, Math.min(window.innerWidth * .7, window.innerWidth - 360));
        panel.style.flexBasis = w ? Math.min(max, Math.max(280, w)) + 'px' : '';
      }
    }
    function setAt(x, y) {
      if (mq.matches) {
        var r = (panel.offsetParent || document.body).getBoundingClientRect();
        save('smartmeet-panel-top', Math.min(.8, Math.max(.04, (y - r.top) / Math.max(1, r.height))));
      } else {
        save('smartmeet-panel-w', Math.round(panel.getBoundingClientRect().right - x));
      }
      apply();
    }
    h.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('dragging'); document.body.classList.add('panel-resizing');
      function mv(ev) { setAt(ev.clientX, ev.clientY); }
      function up() { h.classList.remove('dragging'); document.body.classList.remove('panel-resizing'); h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); renderCall(); }
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    });
    h.addEventListener('dblclick', function () { save('smartmeet-panel-w', 0); save('smartmeet-panel-top', 0); apply(); renderCall(); });
    h.addEventListener('keydown', function (e) {
      var r = panel.getBoundingClientRect(), d = 24;
      if (mq.matches) { if (e.key === 'ArrowUp') setAt(0, r.top - d); else if (e.key === 'ArrowDown') setAt(0, r.top + d); else return; }
      else { if (e.key === 'ArrowLeft') setAt(r.left - d, 0); else if (e.key === 'ArrowRight') setAt(r.left + d, 0); else return; }
      e.preventDefault(); renderCall();
    });
    if (mq.addEventListener) mq.addEventListener('change', apply); else mq.addListener(apply);
    window.addEventListener('resize', apply);
    apply();
  }
  function notesWire() {
    var t = notesEl(); if (!t) return;
    notesBuildFilter();
    t.addEventListener('input', notesInlineCalc);
    t.addEventListener('compositionstart', function () { AUTO.composing = true; });
    t.addEventListener('compositionend', function () { AUTO.composing = false; setTimeout(autoCapFlush, 0); });
    if ($('notes-auto-sw')) $('notes-auto-sw').addEventListener('click', autoCapToggle);
    autoCapRender();
    calcWire();
    var local = notesLocalRead();
    if (local) notesSetValue(local.body); else notesRenderActions();
    if (!NOTES.server) notesStatus('local', local && local.body ? 'Saved on this device' : '');
    t.addEventListener('input', notesOnInput);
    t.addEventListener('keydown', notesKeydown);
    $('nt-time').addEventListener('click', function () { notesInsert(notesElapsed() + ' '); });
    document.querySelectorAll('#panel-notes .nt-tag').forEach(function (b) {
      b.addEventListener('click', function () { notesInsertLine(b.dataset.tag + ': '); });
    });
    $('nt-cap').addEventListener('click', function () {
      if (NOTES.lastCap) notesInsertLine('> ' + NOTES.lastCap.name + ': ' + NOTES.lastCap.text + '\n');
    });
    $('notes-action-list').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.na-item'); if (b) notesGoToLine(+b.dataset.line);
    });
    window.addEventListener('online', function () { if (notesDirty()) notesSave(); });
    window.addEventListener('pagehide', function () { notesFlush(true); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') notesFlush(true); });
    notesCaptionButton();
  }
  function isTypingTarget(t) {
    return !!(t && t.closest && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], dialog[open], .popover'));
  }

  // ---------------------------------------------------------------- AI notes (Notetaker: live transcript + summary)
  // Server: GET /api/meetings/{code}/transcript?after=<id> (paged by `more`) and GET|POST /ai-notes, both with the
  // participant token. Captions this page already shows are added at once as "live" lines; the server copy later
  // replaces the live line (same speaker + text, start/end within 5 s), so a caption never appears twice.
  // The notetaker is OFF by default. AI.on is the server's state (join, poll, 'notetaker' signal). AI.inCall: we joined.
  // AI.begun: the transcript/summary work (timers, polling) is running, which needs both.
  var AI = { on: false, known: false, by: null, since: null, inCall: false, begun: false, toggling: false, hooked: false,
    lines: [], byId: {}, lastId: 0, t0: 0, q: '', follow: true, shownN: 0, pending: 0,
    off: false, busy: false, loaded: false, notes: null, genAt: 0, engine: '', dirty: false, genBusy: false,
    sumLoaded: false, sumErr: '', checked: {}, finalSent: false, timers: [], raf: 0 };
  var AI_MAX_LINES = 5000;
  function aiPad(n) { return (n < 10 ? '0' : '') + n; }
  function aiMmss(sec) { sec = Math.max(0, Math.floor(sec)); return aiPad(Math.floor(sec / 60)) + ':' + aiPad(sec % 60); }
  function aiClock(ts, base) { return ts ? aiMmss((ts - base) / 1000) : '--:--'; }
  function aiBase() { return S.startedAt || NOTES.joinedAt || AI.t0 || Date.now(); }
  /** Epoch ms from a number (ms, or seconds when small) or an ISO / "YYYY-MM-DD HH:MM:SS" (UTC) string; 0 when unknown. */
  function aiTime(v) {
    if (typeof v === 'number') return isFinite(v) ? (v > 1e11 ? v : v * 1000) : 0;
    if (typeof v !== 'string' || !v) return 0;
    var t = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v) ? v.replace(' ', 'T') + 'Z' : v);
    return isNaN(t) ? 0 : t;
  }
  function aiAgo(t) { var s = Math.max(0, Math.floor((Date.now() - t) / 1000)); return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : Math.floor(s / 3600) + 'h ago'; }
  function aiNorm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  /** A line this page already has for the same caption (same speaker + text, times within 5 s). liveOnly: only unsaved lines. */
  function aiFind(name, text, ts, dur, liveOnly) {
    for (var i = AI.lines.length - 1, n = 0; i >= 0 && n < 300; i--, n++) {
      var e = AI.lines[i];
      if (liveOnly && e.server) continue;
      if (e.name === name && e.text === text && Math.abs(e.ts - ts) < 5000 + Math.max(e.dur || 0, dur || 0)) return e;
    }
    return null;
  }
  function aiAdd(line) {
    AI.lines.push(line);
    if (line.ts && (!AI.t0 || line.ts < AI.t0)) AI.t0 = line.ts;
    if (AI.lines.length > AI_MAX_LINES) AI.lines.splice(0, AI.lines.length - AI_MAX_LINES);
    AI.dirty = true;
  }
  /** A final caption this page shows (own or a peer's): keep it as a live line unless it is already known. */
  function aiOnCaption(c) {
    if (!AI.on || !c || !c.final || !c.text) return; // the server stores lines only while the notetaker is on
    var text = aiNorm(c.text).slice(0, 1000);
    if (!text) return;
    var name = aiNorm(c.who || c.name) || 'Someone';
    if (name === 'You') name = S.name || 'You';
    var now = Date.now();
    if (aiFind(name, text, now, 0, false)) return;
    aiAdd({ id: 0, server: false, name: name, text: text, ts: now, dur: 0, src: 'own' });
    aiRenderSoon();
  }
  /** One server line → the list. Returns true when the list changed. */
  function aiMergeServer(L) {
    var id = Number(L && L.id), text = aiNorm(L && L.text);
    if (!(id > 0) || !text || AI.byId[id]) return false;
    var name = aiNorm(L.name) || 'Someone', ts = Number(L.ts) || 0, dur = Number(L.dur) || 0;
    var src = L.src === 'fallback' ? 'fallback' : 'own', e = aiFind(name, text, ts, dur, true);
    if (e) { e.id = id; e.server = true; e.ts = ts || e.ts; e.dur = dur; e.src = src; AI.byId[id] = e; return true; }
    var line = { id: id, server: true, name: name, text: text, ts: ts, dur: dur, src: src };
    AI.byId[id] = line; aiAdd(line);
    return true;
  }
  /** Pulls server lines after AI.lastId (a few pages at most). */
  async function aiFetchLines(pages) {
    if (AI.off || AI.busy || !S.me || !S.token) return;
    AI.busy = true; var changed = false;
    try {
      for (var page = 0; page < (pages || 3); page++) {
        var r = await api('/transcript?after=' + AI.lastId, { headers: authHeaders() });
        if (r.status === 401 || r.status === 403 || r.status === 404 || r.status === 501) { AI.off = true; break; }
        if (!r.ok) break;
        var j = r.json || {}, lines = Array.isArray(j.lines) ? j.lines : [];
        lines.forEach(function (L) { if (aiMergeServer(L)) changed = true; if (Number(L.id) > AI.lastId) AI.lastId = Number(L.id); });
        if (Number(j.last_id) > AI.lastId) AI.lastId = Number(j.last_id);
        if (!j.more || !lines.length) break;
      }
    } catch (e) {} finally { AI.busy = false; }
    if (changed) { AI.lines.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); }); aiRenderSoon(); }
  }
  async function aiLoadNotes() {
    try {
      var r = await api('/ai-notes', { headers: authHeaders() });
      if (r.ok) { AI.sumErr = ''; aiApply(r.json); }
      else AI.sumErr = 'AI notes are unavailable right now.';
    } catch (e) { AI.sumErr = 'AI notes are unavailable right now.'; }
    AI.sumLoaded = true; aiRenderSum();
  }
  function aiApply(j) {
    if (!j || typeof j !== 'object') return;
    AI.notes = j.notes && typeof j.notes === 'object' ? j.notes : null;
    AI.genAt = aiTime(j.generated_at) || AI.genAt;
    AI.engine = String(j.engine || '');
    $('ai-basic').classList.toggle('hidden', AI.engine !== 'basic');
    aiRenderSum(); aiUpdatedLabel();
  }
  /** POST /ai-notes: the server regenerates only when enough new transcript exists; the reply is the same shape as GET. */
  async function aiGenerate() {
    if (AI.genBusy || !S.me || !S.token) return;
    AI.genBusy = true; $('ai-refresh').disabled = true; $('ai-updated').textContent = 'Updating…';
    try {
      var r = await api('/ai-notes', { method: 'POST', headers: Object.assign({ 'X-CSRF-Token': CSRF }, authHeaders()), body: { final: false } });
      if (r.ok) { AI.dirty = false; AI.sumErr = ''; aiApply(r.json); }
    } catch (e) {} finally {
      AI.genBusy = false; $('ai-refresh').disabled = false; aiUpdatedLabel();
    }
  }
  function aiUpdatedLabel() {
    var n = $('ai-updated'); if (!n || AI.genBusy) return;
    n.textContent = AI.genAt ? 'Updated ' + aiAgo(AI.genAt) : '';
  }
  function aiSec(title, fill) { var s = el('section', 'ai-sub'); s.appendChild(el('h4', 'ai-h4', title)); fill(s); return s; }
  function aiStrings(a) { return (Array.isArray(a) ? a : []).map(function (x) { return aiNorm(typeof x === 'string' ? x : (x && (x.text || x.title)) || ''); }).filter(Boolean); }
  function aiActions(n) {
    return (n && Array.isArray(n.action_items) ? n.action_items : []).map(function (a) {
      return { task: aiNorm(a && a.task), owner: aiNorm(a && a.owner), due: aiNorm(a && a.due) };
    }).filter(function (a) { return a.task; });
  }
  function aiTopics(n) {
    return (n && Array.isArray(n.topics) ? n.topics : []).map(function (t) {
      var st = Number(t && t.start_ts) || 0;
      return { title: aiNorm(t && t.title), when: st > 1e11 ? aiClock(st, aiBase()) : st > 0 ? aiMmss(st) : '' };
    }).filter(function (t) { return t.title; });
  }
  function aiRenderSum() {
    var box = $('ai-sum'), n = AI.notes; if (!box) return;
    var frag = document.createDocumentFragment();
    if (!n) {
      frag.appendChild(el('p', 'ai-empty', AI.sumErr || (AI.sumLoaded ? 'Notes appear here as the call goes on.' : 'Loading…')));
    } else {
      var ov = aiNorm(n.overview);
      if (ov) frag.appendChild(aiSec('Overview', function (b) { b.appendChild(el('p', 'ai-ov', ov)); }));
      var kp = aiStrings(n.key_points);
      if (kp.length) frag.appendChild(aiSec('Key points', function (b) { b.appendChild(aiUl(kp)); }));
      var acts = aiActions(n);
      if (acts.length) frag.appendChild(aiSec('Action items', function (b) { b.appendChild(aiActList(acts)); }));
      var dec = aiStrings(n.decisions);
      if (dec.length) frag.appendChild(aiSec('Decisions', function (b) { b.appendChild(aiUl(dec)); }));
      var qs = aiStrings(n.questions);
      if (qs.length) frag.appendChild(aiSec('Open questions', function (b) { b.appendChild(aiUl(qs)); }));
      var tp = aiTopics(n);
      if (tp.length) frag.appendChild(aiSec('Topics', function (b) {
        var ul = el('ul', 'ai-ul ai-topics');
        tp.forEach(function (t) { var li = el('li'); if (t.when) li.appendChild(el('span', 'ai-when', t.when)); li.appendChild(document.createTextNode(t.title)); ul.appendChild(li); });
        b.appendChild(ul);
      }));
      if (!ov && !kp.length && !acts.length && !dec.length && !qs.length && !tp.length) frag.appendChild(el('p', 'ai-empty', 'Nothing noteworthy yet.'));
    }
    box.replaceChildren(frag);
  }
  function aiUl(items) { var ul = el('ul', 'ai-ul'); items.forEach(function (t) { ul.appendChild(el('li', null, t)); }); return ul; }
  function aiActList(items) {
    var ul = el('ul', 'ai-acts');
    items.forEach(function (a) {
      var key = a.task + '|' + a.owner + '|' + a.due, li = el('li', 'ai-act'), lab = el('label', 'ai-act-lab'), cb = el('input');
      cb.type = 'checkbox'; cb.checked = !!AI.checked[key]; li.classList.toggle('done', cb.checked);
      cb.addEventListener('change', function () { AI.checked[key] = cb.checked; li.classList.toggle('done', cb.checked); });
      lab.appendChild(cb); lab.appendChild(el('span', 'ai-task', a.task));
      if (a.owner) lab.appendChild(el('span', 'ai-chip', a.owner));
      if (a.due) lab.appendChild(el('span', 'ai-due', 'Due ' + a.due));
      li.appendChild(lab); ul.appendChild(li);
    });
    return ul;
  }
  /** Markdown of the summary (same layout as the recap download). Plain text only. */
  function aiMarkdown(n, title) {
    var out = ['# ' + (aiNorm(title) || 'Meeting notes'), ''];
    var sec = function (h, items) { if (!items.length) return; out.push('## ' + h, ''); items.forEach(function (x) { out.push(x); }); out.push(''); };
    var ov = aiNorm(n.overview); if (ov) out.push('## Overview', '', ov, '');
    sec('Key points', aiStrings(n.key_points).map(function (x) { return '- ' + x; }));
    sec('Action items', aiActions(n).map(function (a) { return '- [ ] ' + a.task + (a.owner || a.due ? ' (' + [a.owner, a.due && 'due ' + a.due].filter(Boolean).join(', ') + ')' : ''); }));
    sec('Decisions', aiStrings(n.decisions).map(function (x) { return '- ' + x; }));
    sec('Open questions', aiStrings(n.questions).map(function (x) { return '- ' + x; }));
    sec('Topics', aiTopics(n).map(function (t) { return '- ' + (t.when ? t.when + ' ' : '') + t.title; }));
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  function aiCopyNotes() {
    if (!AI.notes) { toast('No notes yet'); return; }
    copyText(aiMarkdown(AI.notes, CFG.title)).then(function () { toast('Notes copied'); });
  }
  /** Each action item becomes an "Action:" line in the private notes (the same format the notes panel already tracks). */
  function aiToNotes() {
    var items = aiActions(AI.notes);
    if (!items.length) { toast('No action items yet'); return; }
    if (!notesEl()) return;
    notesInsertLine(items.map(function (a) { return 'Action: ' + a.task + (a.owner ? ' @' + a.owner : '') + (a.due ? ' (due ' + a.due + ')' : ''); }).join('\n'));
    toast('Added ' + items.length + ' action item' + (items.length === 1 ? '' : 's') + ' to your notes');
  }
  function aiRenderSoon() { if (!AI.raf) AI.raf = requestAnimationFrame(function () { AI.raf = 0; aiRenderTx(); }); }
  /** Whole-list rebuild (text is set via textContent). Groups consecutive lines by speaker; a gap over 90 s starts a new group. */
  function aiRenderTx() {
    var list = $('ai-tx'); if (!list) return;
    var q = AI.q, base = aiBase(), frag = document.createDocumentFragment(), g = null, last = null, shown = 0;
    AI.lines.forEach(function (x) {
      if (q && (x.name + ' ' + x.text).toLowerCase().indexOf(q) < 0) return;
      shown++;
      if (!g || x.name !== last.name || x.ts - last.ts > 90000) {
        g = el('div', 'ai-grp'); var h = el('div', 'ai-who');
        h.appendChild(el('b', 'ai-name', x.name)); h.appendChild(el('span', 'ai-time', aiClock(x.ts, base)));
        g.appendChild(h); frag.appendChild(g);
      }
      last = x; g.appendChild(el('p', 'ai-line', x.text));
    });
    list.replaceChildren(frag);
    var empty = $('ai-tx-empty');
    empty.textContent = q && AI.lines.length ? 'No lines match “' + AI.q + '”.' : 'No speech captured yet. Turn on captions (CC) to transcribe your own voice.';
    empty.hidden = shown > 0;
    if (!q) { var added = Math.max(0, AI.lines.length - AI.shownN); AI.shownN = AI.lines.length; if (!AI.follow && added) AI.pending += added; }
    if (AI.follow && !q) { AI.pending = 0; list.scrollTop = list.scrollHeight; }
    aiJump();
  }
  function aiJump() {
    var b = $('ai-jump'); if (!b) return;
    b.classList.toggle('hidden', AI.follow || !!AI.q || AI.pending < 1);
  }
  function aiOpened() {
    AI.follow = true; AI.pending = 0; aiRenderTx();
    if (AI.begun) { aiFetchLines(3); aiLoadNotes(); }
  }
  /** Server notetaker state (join, poll, or the broadcast 'notetaker' signal). The first value is silent; a later change
   *  toasts once, then starts or pauses the transcript/summary work while we are in the call. */
  function applyNotetaker(n) {
    if (!n || typeof n !== 'object' || typeof n.on !== 'boolean') return;
    var was = AI.on, known = AI.known, on = n.on;
    AI.known = true; AI.on = on; AI.by = aiNorm(n.by) || AI.by || null;
    AI.since = on ? (Number(n.since) || AI.since || Date.now()) : null;
    if (known && on !== was && S.view === 'call') toast((AI.by || 'Someone') + (on ? ' turned on' : ' turned off') + ' the notetaker');
    if (AI.inCall) { if (on) aiBegin(); else aiPause(); }
    aiRenderState();
  }
  /** Participant toggle: POST /notetaker {on}. The reply is applied at once; the broadcast signal then changes nothing. */
  async function aiSetNotetaker(on) {
    if (AI.toggling || OBSERVER || !S.me || !S.token) return;
    AI.toggling = true; aiRenderState();
    var ok = false;
    try {
      var r = await api('/notetaker', { method: 'POST', headers: Object.assign({ 'X-CSRF-Token': CSRF }, authHeaders()), body: { on: !!on } });
      if (r.ok && r.json && typeof r.json.on === 'boolean') { ok = true; applyNotetaker({ on: r.json.on, since: r.json.since, by: r.json.by || S.name }); }
    } catch (e) {} finally { AI.toggling = false; aiRenderState(); }
    if (!ok) toast('Could not change the notetaker. Try again.');
  }
  /** Everything the AI tab shows depends on the notetaker state and on whether anything is loaded. */
  function aiRenderState() {
    var on = AI.on, has = AI.lines.length > 0 || !!AI.notes, obs = OBSERVER;
    $('ai-consent').textContent = on ? 'A Notetaker is transcribing this call. Everyone in the call can see the transcript and the AI notes.'
      : 'The notetaker is off. The transcript and summary below are what was captured earlier.';
    $('ai-consent').classList.toggle('hidden', !on && !has);
    $('ai-off').classList.toggle('hidden', on || has);
    $('ai-body').classList.toggle('hidden', !on && !has);
    $('ai-enable').classList.toggle('hidden', obs);
    $('ai-enable').disabled = AI.toggling;
    var t = $('ai-toggle');
    t.classList.toggle('hidden', obs || !AI.known);
    t.disabled = AI.toggling;
    t.textContent = AI.toggling ? 'Working…' : on ? 'Turn off' : 'Turn on';
    $('ai-refresh').classList.toggle('hidden', !on);
    $('ai-updated').classList.toggle('hidden', !on && !AI.genAt);
    $('ai-indicator').classList.toggle('hidden', !(on && AI.inCall));
  }
  /** Joined the call: show the current state; the work runs only while the notetaker is on. */
  function aiStart() {
    AI.inCall = true;
    aiRenderState();
    if (AI.on) aiBegin();
  }
  /** Notetaker on and in the call: seed the transcript and summary, then keep them current. Idempotent. */
  function aiBegin() {
    if (AI.begun || !AI.inCall) return;
    AI.begun = true;
    aiFetchLines(8); aiLoadNotes();
    AI.timers.push(setInterval(function () { if (document.visibilityState === 'visible' && S.view === 'call' && AI.on) aiFetchLines(3); }, 10000));
    AI.timers.push(setInterval(function () { if (AI.dirty && AI.on && S.view === 'call') aiGenerate(); }, 120000));
    AI.timers.push(setInterval(aiUpdatedLabel, 30000));
    if (!AI.hooked) { AI.hooked = true; window.addEventListener('pagehide', aiFinalBeacon); }
    aiRenderState();
  }
  /** Notetaker off (or we left): stop polling and refreshing. Loaded lines and summary stay on screen. */
  function aiPause() {
    AI.timers.forEach(clearInterval); AI.timers = [];
    AI.begun = false;
    aiRenderState();
  }
  function aiStop() {
    aiFinalBeacon();
    aiPause();
    AI.inCall = false;
  }
  /** Leaving while the notetaker is on: ask for a final summary. Best effort (keepalive); the server ignores it if the participant is already gone. */
  function aiFinalBeacon() {
    if (AI.finalSent || !AI.begun || !S.me || !S.token) return;
    AI.finalSent = true;
    try {
      fetch(API + '/ai-notes', { method: 'POST', keepalive: true, credentials: 'same-origin', cache: 'no-store',
        headers: Object.assign({ 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF }, authHeaders()), body: JSON.stringify({ final: true }) }).catch(function () {});
    } catch (e) {}
  }
  function aiWire() {
    setIcon($('tb-ai'), 'ai');
    $('tb-ai').addEventListener('click', function () { openPanel('ai'); });
    $('ai-indicator').addEventListener('click', function () { if (S.panel !== 'ai') openPanel('ai'); });
    $('ai-enable').addEventListener('click', function () { aiSetNotetaker(true); });
    $('ai-toggle').addEventListener('click', function () { aiSetNotetaker(!AI.on); });
    $('ai-refresh').addEventListener('click', function () { aiGenerate(); });
    $('ai-copy').addEventListener('click', aiCopyNotes);
    $('ai-to-notes').addEventListener('click', aiToNotes);
    $('ai-search').addEventListener('input', function () { AI.q = aiNorm(this.value).toLowerCase(); aiRenderTx(); });
    $('ai-jump').addEventListener('click', function () { AI.follow = true; AI.pending = 0; var l = $('ai-tx'); l.scrollTop = l.scrollHeight; aiJump(); });
    $('ai-tx').addEventListener('scroll', function () {
      var l = $('ai-tx'), atBottom = l.scrollHeight - l.scrollTop - l.clientHeight < 40;
      if (atBottom !== AI.follow) { AI.follow = atBottom; if (atBottom) AI.pending = 0; aiJump(); }
    });
    aiRenderSum();
    aiRenderState();
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    // static icons
    setIcon($('tb-react'), 'mood'); setIcon($('tb-leave'), 'end'); setIcon($('tb-info'), 'info');
    setIcon($('tb-people'), 'people'); setIcon($('tb-chat'), 'chat'); setIcon($('panel-close'), 'close'); setIcon($('chat-send'), 'send');
    document.querySelectorAll('.device-ico').forEach(function (s) { s.innerHTML = icon(s.dataset.icon === 'cam' ? 'cam' : s.dataset.icon); });
    if (!document.getElementById('audio-sink')) { var sink = el('div'); sink.id = 'audio-sink'; sink.hidden = true; document.body.appendChild(sink); }

    $('gr-mic').addEventListener('click', function () { setMic(!S.mic); });
    $('gr-cam').addEventListener('click', function () { setCam(!S.cam); });
    $('tb-mic').addEventListener('click', function () { setMic(!S.mic); });
    setIcon($('tb-mic-dev'), 'caret'); setIcon($('tb-cam-dev'), 'caret');
    $('tb-mic-dev').addEventListener('click', function () { openDevPop('mic', this); });
    $('tb-cam-dev').addEventListener('click', function () { openDevPop('cam', this); });
    buildLayoutMenu();
    $('more-layout').insertAdjacentHTML('afterbegin', icon('layout'));
    $('more-layout').addEventListener('click', function () { closePops(); buildLayoutMenu(); togglePop('layout-pop', $('tb-more')); });
    var photoIn = $('avatar-file');
    if (photoIn) {
      photoIn.addEventListener('change', function () { var f = photoIn.files && photoIn.files[0]; photoIn.value = ''; uploadPhoto(f); });
      document.querySelectorAll('.photo-change').forEach(function (b) { b.addEventListener('click', function () { closePops(); photoIn.click(); }); });
      document.querySelectorAll('.photo-remove').forEach(function (b) { b.addEventListener('click', function () { closePops(); removePhoto(); }); });
      if ($('more-photo')) $('more-photo').insertAdjacentHTML('afterbegin', icon('photo'));
      if ($('more-photo-rm')) $('more-photo-rm').insertAdjacentHTML('afterbegin', icon('remove'));
      if ($('gr-avatar')) $('gr-avatar').addEventListener('click', function () { togglePop('gr-photo-pop', this); });
    }
    document.addEventListener('keydown', menuKeys);
    $('tb-cam').addEventListener('click', function () { setCam(!S.cam); });
    $('tb-screen').addEventListener('click', toggleScreen);
    $('tb-hand').addEventListener('click', function () { S.hand = !S.hand; afterLocalChange(); });
    // captions + more menu
    setIcon($('tb-cc'), 'cc'); setIcon($('tb-cc-lang'), 'caret'); setIcon($('tb-more'), 'more');
    buildLangMenu(); renderCcButton();
    $('captions').classList.toggle('hidden', !CC.on);
    $('tb-cc').addEventListener('click', ccToggle);
    $('cc-health-x').addEventListener('click', function () { CC.hintDismissed = CC.health; ccRenderHealth(CC.health); });
    $('tb-cc-lang').addEventListener('click', function () { togglePop('cc-pop', this); });
    $('tb-more').addEventListener('click', function () { togglePop('more-pop', this); });
    $('more-cc-lang').insertAdjacentHTML('afterbegin', icon('lang'));
    $('more-cc-lang').addEventListener('click', function () { closePops(); togglePop('cc-pop', $('tb-cc-lang')); });
    $('more-hand').insertAdjacentHTML('afterbegin', icon('hand'));
    $('more-hand').addEventListener('click', function () { closePops(); S.hand = !S.hand; afterLocalChange(); });
    $('tb-react').addEventListener('click', function () { togglePop('react-pop', this); });
    $('tb-leave').addEventListener('click', function () { if (CFG.is_host) togglePop('leave-pop', this); else leave(); });
    if (CFG.is_host) $('tb-leave').setAttribute('aria-haspopup', 'true');
    $('leave-only').addEventListener('click', function () { closePops(); leave(); });
    $('leave-end').addEventListener('click', function () {
      closePops();
      var d = $('end-dialog');
      if (!d || !d.showModal) { if (confirm('End the meeting for everyone? This meeting link will stop working for good.')) endForAll(); return; }
      d.returnValue = ''; d.showModal();
    });
    $('end-dialog').addEventListener('close', function () {
      var v = this.returnValue;
      if (v === 'yes') endForAll(); else if (v === 'leave') leave();
    });
    $('tb-people').addEventListener('click', function () { openPanel('people'); });
    $('tb-chat').addEventListener('click', function () { openPanel('chat'); });
    $('tb-info').addEventListener('click', function () { openPanel('info'); });
    setIcon($('tb-notes'), 'notes');
    $('tb-notes').addEventListener('click', function () { openPanel('notes'); });
    notesWire();
    aiWire();
    panelResizeWire();
    $('panel-close').addEventListener('click', function () { if (S.panel) openPanel(S.panel); });
    $('chat-form').addEventListener('submit', sendChat);
    $('chat-to').addEventListener('change', onChatToChange);
    var rp = $('react-pop');
    REACTIONS.forEach(function (em) {
      var b = el('button', null, em); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.setAttribute('aria-label', 'React ' + em);
      b.addEventListener('click', function () { sendReaction(em); }); rp.appendChild(b);
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('.pop-wrap')) closePops(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closePops(); if (S.panel && S.view === 'call' && !e.target.closest('.popover')) openPanel(S.panel); }
      if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && S.view === 'call' && !isTypingTarget(e.target)) {
        e.preventDefault(); openPanel('notes');
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (S.view === 'call' || S.view === 'green')) {
        var k = e.key.toLowerCase();
        if (k === 'd') { e.preventDefault(); setMic(!S.mic); }
        if (k === 'e') { e.preventDefault(); setCam(!S.cam); }
      }
    });
    $('join-form').addEventListener('submit', doJoin);
    $('copy-link-btn').addEventListener('click', function () { var b = this; copyText(LINK).then(function () { b.textContent = 'Link copied'; setTimeout(function () { b.textContent = 'Copy link'; }, 2000); }); });
    $('wait-cancel').addEventListener('click', function () {
      if (S.status === 'denied') { location.href = CFG.home || '/'; return; }
      leaveBeacon(); stopPolling(); S.status = null; S.me = null; S.token = null;
      window.removeEventListener('pagehide', leaveBeacon);
      $('wait-box').classList.add('hidden'); $('join-box').classList.remove('hidden');
      refreshInfo();
    });
    $('status-rejoin').addEventListener('click', function () { location.reload(); });
    var nameIn = $('join-name');
    if (nameIn) {
      try { nameIn.value = localStorage.getItem('smartmeet-name') || ''; } catch (e) {}
      nameIn.addEventListener('input', renderGreen);
    }
    ['mic', 'cam', 'spk'].forEach(function (k) { var s = $('sel-' + k); if (s) s.addEventListener('change', function () { switchDevice(k, s.value); }); });
    if (md() && md().addEventListener) {
      md().addEventListener('devicechange', fillDevices);
      md().addEventListener('devicechange', function () { ['mic', 'cam'].forEach(function (w) { if (!$(w + '-pop').classList.contains('hidden')) renderDevPop(w); }); });
    }
    // clock
    var tick = function () { $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
    tick(); setInterval(tick, 5000);
    // meeting duration since the first person joined (server time, so everyone sees the same value)
    var durTick = function () {
      var el = $('meet-dur'); if (!el || !S.startedAt) return;
      var s = Math.max(0, Math.floor((Date.now() + (S.skew || 0) - S.startedAt) / 1000));
      el.textContent = Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    };
    setInterval(durTick, 1000);
  }

  async function init() {
    wire();
    if (OBSERVER) {
      ['gr-mic', 'gr-cam', 'tb-mic', 'tb-cam', 'tb-mic-dev', 'tb-cam-dev', 'tb-screen', 'sel-mic', 'sel-cam', 'leave-end'].forEach(function (id) {
        var b = $(id); if (b) { b.disabled = true; b.title = 'Unavailable while observing'; }
      });
      $('devices').classList.add('hidden');
      $('leave-end').classList.add('hidden');
      $('preview-off').querySelector('.po-text').textContent = 'Observer · camera and microphone off';
    }
    initAnnotate();
    renderGreen();
    refreshInfo();
    setInterval(refreshInfo, 5000);
    var hint = await acquireInitial();
    if (S.videoTrack) S.videoTrack.addEventListener('ended', onVideoTrackEnded);
    if (hint) hintOrToast(hint);
    renderGreen();
    fillDevices();
    if (S.view === 'call') ccSync();               // media arrived after an early join: start spoken-task capture now
  }
  init();
})();
