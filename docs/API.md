# SmartMeet developer reference: architecture, HTTP API and signalling

This is the developer reference for SmartMeet's internals: the HTTP API, the signalling protocol and the rules the
browser client follows. For installing and running SmartMeet, see [INSTALL.md](../INSTALL.md).

SmartMeet is plain PHP 8.2+ and MySQL, with no framework, no build step and vanilla JS. One vendored library
(firebase/php-jwt) handles Google sign-in and is committed under `vendor/`. It is built for shared Apache hosting
(mod_rewrite, `AllowOverride All`), so there are **no WebSockets and no long-running processes**.

## Architecture
- Media is **peer-to-peer WebRTC (full mesh)**, max `config('max_participants')` = 8. Media never touches the server.
- Signalling, presence, chat, reactions, host commands go through **short HTTP polling** of the PHP API (`poll` ~every 1 s while in a call).
- STUN/TURN from `ice_servers()` (config). Default STUN: `stun:stun.cloudflare.com:3478`.
- Accounts = the `users` table in this database. Only signed-in users can **create** meetings (they become host). Anyone with the link can **join** as a guest by entering a name.
- Bodies are JSON. Opaque payloads are **base64 JSON strings** in field `data` (raw SDP/ICE text can trip shared-host ModSecurity rules). Server never parses `data`.

## Helpers (app/bootstrap.php — do not redefine)
`config() db() q() url() asset() redirect() json_out() abort() e() random_token() json_body() csrf_token() csrf_field() csrf_check() flash() take_flashes() current_user() login_user() logout_user() require_login() safe_next() new_meeting_code() valid_meeting_code() meeting_by_code() participant_auth() ice_servers()`.
Sessions are lazy (`session()`): polling endpoints must not start a session. Router (`index.php`) passes `$params['code']`, checks CSRF on POST routes flagged `csrf=true`.
Pages render with `layout_start($title, ['head'=>…, 'bare'=>true for the room])` … `layout_end(['scripts'=>…])`. Escape output with `e()`, links via `url()`, assets via `asset()`.

## Tables (schema.sql)
`meet_rooms(code, title, host_user_id, knock, ended_at, notetaker_on, notetaker_since, notetaker_by)`, `meet_participants(room_id, user_id|null, name, token_hash, role host|guest|observer, status waiting|joined|denied|left|removed, state JSON, last_seen)`, `meet_signals(id, room_id, from_pid, to_pid|null, type, data)`, `meet_transcript(id, room_id, participant_id, speaker_name, cap_id, text, ts_ms, dur_ms, src own|fallback)`, `meet_ai_notes(room_id, notes_json, upto_id, engine, model, generated_at, final)`, `meet_notes(room_id, user_id, body)`. Accounts: `users`, `login_attempts`, `user_oauth_accounts`. `schema.sql` is the complete schema; there are no migrations to run on a fresh install.

Pages: `GET /admin` (super admins only: live meetings with Observe, observer access log; private meetings are never listed). Super admins are set with `php bin/make-admin.php you@example.com` or by `super_admin_emails` in config (Google-verified email only).

## HTTP API
Participant-authenticated calls send headers `X-Meet-Pid: <pid>` and `X-Meet-Token: <token>` (from join). No cookies/CSRF needed for those.

| Route | Auth | Body | Response |
|---|---|---|---|
| `POST /new` (form) | session + CSRF | `title?` | 302 → `/{code}` (creates room, creator = host) |
| `GET /api/meetings/{code}` | none | – | `{code,title,host_name,ended,knock,participants:int,max}` or 404 |
| `POST /api/meetings/{code}/join` | session optional + header `X-CSRF-Token` | `{name}` (ignored for signed-in users → account name) | `{pid, token, role, status:'joined'|'waiting', ice_servers, max_participants, title, host_name, chat:[last ≤100 chat signals], since:<latest signal id>, notetaker:{on,since,by}}`; 409 `{error:'full'}`, 410 `{error:'ended'}` |
| `GET /api/meetings/{code}/poll?since=<id>` | participant | – | `{now, me:{pid,status,role}, room:{knock,ended}, participants:[{pid,name,role,status,state,is_me}], signals:[{id,from,to,type,data,at}], since:<max id returned or unchanged>, notetaker:{on,since,by}}` |
| `POST /api/meetings/{code}/signal` | participant (status joined; host-only types checked) | `{to:<pid>|null, type, data}` (caption: optional `for`, see below) | `{ok:true, id}` |
| `POST /api/meetings/{code}/notetaker` | participant (status joined; observers → 403) | `{on:bool}` | `{ok:true, on, since, by}` (see Notetaker) |
| `GET /api/meetings/{code}/transcript?after=<id>` | participant token (any joined role, observers included) or signed-in participant/host | – | `{lines:[{id,pid,name,text,ts,dur,src}], last_id, more}` (see Live transcript and AI notes) |
| `GET /api/meetings/{code}/ai-notes` | same as transcript | – | `{notes, upto_id, generated_at, engine, model, final, stale}` |
| `POST /api/meetings/{code}/ai-notes` | same as transcript (session path also needs header `X-CSRF-Token`) | `{final?:bool}` | same shape as GET; 503 `{error:'busy'}` while another generation holds the room |
| `POST /api/meetings/{code}/leave` | participant | – | `{ok:true}` |

Participant-token 403 `{error:'forbidden'}` on transcript and ai-notes covers: no credentials, wrong token, waiting/denied/removed/left participant, a token for another room, an observer whose account is no longer super admin, and a signed-in user with no participant row who is not the host.

- `poll` updates `last_seen`. Participants with `last_seen` older than 20 s count as `left`. A participant with status `waiting` only receives signals addressed to them; joined participants receive broadcasts (`to = null`) + signals addressed to them, never their own.
- Join rules: room ended → 410. Joined count ≥ max → 409. Host (room creator, signed-in) → joined. If `knock=1` and not host → `waiting` (host gets a broadcast-to-host `knock` signal). Otherwise → joined. A signed-in user re-joining replaces their previous participant row (old one → left).
- Rate/size limits: `data` ≤ 64 KB; ≤ 20 signal POSTs/second per participant (simple, best-effort).
- Housekeeping (on join, cheap): delete signals older than 6 h; rooms idle > 24 h with nobody joined may be marked ended.

## Signal types (`type`)
Peer (to = pid): `offer`, `answer`, `ice` (data = `{sdp}` / `{candidate}` / batched `{candidates:[…]}`).
Broadcast (to = null): `chat` `{text}` (≤ 2000 chars), `reaction` `{emoji}`, `state` `{mic,cam,hand,screen}` (server also stores it into `meet_participants.state`), `hello` (sent once after joining so existing peers start negotiation).
Host only: `admit` `{pid}`, `deny` `{pid}`, `remove` `{pid}`, `mute` `{pid}` (client obeys: turns its mic off), `lock` `{knock:true|false}` (updates room.knock), `end` (room.ended_at = now; everyone leaves).
Server-generated: `knock` `{pid,name}` to the host when someone waits; `admitted` / `denied` / `removed` to the affected pid; `notetaker` `{on, by}` broadcast when the room's notetaker is switched (only via `POST /notetaker`, never posted by clients; delivered through `poll` like other broadcasts).
For host-only types the server applies the effect (status/room changes) and then stores the signal so clients see it.

## Client WebRTC rules (frontend)
- Perfect negotiation: for each remote pid one RTCPeerConnection; `polite = myPid > theirPid`. The newer participant (bigger pid) sends `hello`; the older side creates the offer on `hello` (or when it sees a new joined participant in `participants`).
- Trickle ICE, batched per poll tick. ICE restart on `failed`. Drop peers whose participant disappears.
- Bandwidth for mesh: cap sender bitrate by peer count (≤2 people: 1.5 Mbps 720p; 3–4: 700 kbps; 5–8: 350 kbps, 360p). Screen share replaces/adds a video track with `contentHint='detail'`, up to 1.5 Mbps.
- Audio: getUserMedia with echoCancellation, noiseSuppression, autoGainControl.

## Live captions
Each participant transcribes **their own mic** in the browser (Web Speech API; `processLocally` on-device when available). Interim + final lines go to peers over an RTCDataChannel (`captions`, created by the offerer, negotiated per peer) for zero-poll latency; **final** lines are also POSTed as signal type `caption` (broadcast) with data `{id, text, final:true, lang, ts:<epoch ms>, dur:<ms>}` so the server can store the transcript while the notetaker is on. Clients dedupe by `id`.

**Caption `for` (listener fallback):** a listener who transcribed someone else's remote audio (the speaker's own browser did not produce the line) sends the same caption with `for: <participant pid>` — at the top level of the signal body, or inside `data` (top level wins). The line is then attributed to that participant with `src: 'fallback'`. `for` must be a participant of the same room who is not an observer, else 400 `{error:'bad_caption'}`. Naming yourself is the same as no `for`. A fallback line is skipped when that participant has an own line within ±4 s (the speaker's own line wins when it arrives first; the reverse order is not deduplicated).

Captions are relayed and counted (`caption_count`) as before, but a final line is **stored in `meet_transcript` only while the room's notetaker is on** (see below). Observers never author stored lines.

## Notetaker (per meeting, off by default)
- Off until a participant turns it on: `POST /api/meetings/{code}/notetaker` with `{on:true|false}` (participant token; joined, non-observer; `not_joined` 403, `observer_cannot_toggle` 403, `ended` 410, `bad_on` 400). Response `{ok:true, on, since, by}`: `since` = epoch ms when it was last turned on (null while off), `by` = display name of the participant who last changed it. Setting the state it already has changes nothing and sends no signal.
- Each change broadcasts a stored signal `type: 'notetaker'`, `to: null`, `data` = base64 JSON `{on, by}`. Joined participants other than the caller receive it through `poll`.
- `poll` and `join` responses carry the state as top-level `notetaker: {on, since, by}` (since: epoch ms or null). Clients use that, not the signal, as the source of truth on reconnect.
- Turning it off stops storage of new final captions. Existing transcript lines and the GET endpoints keep working, so past transcripts stay readable.

## Live transcript and AI notes
- Stored lines: `meet_transcript` rows, one per final caption (while the notetaker is on). `GET /transcript?after=<id>` returns at most 500 lines per call, ordered by id: `{lines:[{id, pid, name, text, ts, dur, src}], last_id, more}`. `pid` = speaker participant id; `name` = speaker's display name at the time; `ts` = epoch ms when the speech started; `dur` = ms; `src` = `own` or `fallback`. Page by passing `after=last_id` while `more` is true.
- AI notes: `GET /ai-notes` returns the cache `{notes, upto_id, generated_at (ISO UTC), engine, model, final, stale}`. `notes` is null until generated. `stale` = transcript lines newer than the notes. `engine` is `openai` (OpenAI Chat Completions, strict JSON schema, server key `openai_api_key` or env `OPENAI_API_KEY`, model `ai_model`, default `gpt-4o-mini`) or `basic` (built-in extractive notes: used when no key is set or the call fails, so clients should label it as a fallback). `model` is null for `basic`.
- `POST /ai-notes` with `{final?:bool}` regenerates only when there are transcript lines and: `final` is requested (unless the cache is already final with nothing new); or nothing is cached and at least 3 lines exist; or at least 8 new lines exist since the cache and it is at least 90 s old. Otherwise the cache is returned. Generation is serialised per room (GET_LOCK, 90 s wait, else 503 `busy`). With no transcript rows at all nothing is generated, so turning the notetaker on is needed before there is anything to summarise; rows captured before it was turned off still count for a final regeneration.
- `notes` schema: `{overview: string, key_points: [string], action_items: [{task, owner: string|null, due: string|null}], decisions: [string], questions: [string], topics: [{title, start_ts}]}`. `start_ts` = whole seconds from the first stored line. Owners are the speaker or the person addressed by name.
