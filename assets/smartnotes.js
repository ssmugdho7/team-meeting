/*
 * SmartNotes: spoken-task detector for the in-call Notes panel.
 * Pure and side-effect free: SmartNotes.detect(text, speakerName) -> null | { assignee, task, kind: 'task' }.
 * The team roster is data, not code: call SmartNotes.setRoster([{ name, aliases }]) with the list from config.
 * An empty roster still detects unassigned tasks ("please send the invoice").
 * Browser: window.SmartNotes. Node: module.exports (unit tests).
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- roster (set from config via setRoster)
  // Aliases are spellings a speech recogniser may produce. Each alias and name also matches within a small edit
  // distance (fuzzy), so ASR misspellings are caught. Aliases with spaces match adjacent words ("janna tool").
  // A one-letter first word ("a bee") only counts as a name when a comma or a request follows it.
  // Names shorter than four letters only match exactly, so common short words ("same") never turn into a name.
  var PEOPLE = [];

  // Common words that sit within the fuzzy distance of a name but are never meant as one.
  var NOT_NAMES = words('sir sirs jan jans hand hands mug mugs air airs asia aster astir asker seer seers easier ' +
    'cashier cashiers ashes ashen ashore aspire washer dasher mucho manna nah banner hammer happen hasher ' +
    'mugger muggy mudge budge');

  // ---------------------------------------------------------------- vocabulary
  function words(s) { var o = Object.create(null); s.split(/\s+/).forEach(function (w) { if (w) o[w.replace(/['’]/g, '')] = 1; }); return o; }
  // Leading words that carry no meaning for task detection.
  var FILLER = words('hey hi hello hiya yo ok okay so um umm uh uhh er erm hmm alright right well oh and also yes yeah yep ' +
    'yup sure cool great perfect good fine now then anyway anyways actually basically thanks thank you guys everyone folks team sir maam madam');
  var SKIP_AFTER_NAME = words('please also just um uh so ok okay now then kindly maybe quickly');
  // Verbs that start a request ("Alex, send …", "can you fix …").
  var VERBS = words(
    'add address adjust analyse analyze answer apply approve archive arrange ask assign attach attend audit back backup ' +
    'bill book bring brief build buy calculate call cancel change chase check circulate clarify clean clear close collect ' +
    'compile complete configure confirm connect contact convert coordinate copy correct create debug decide define delete ' +
    'deliver demo deploy describe design document do download draft drive drop edit email e-mail enable escalate estimate ' +
    'evaluate examine export fax file fill finalise finalize find finish fix flag follow forward gather generate get give ' +
    'grab handle hand help hire host implement import improve include inform install integrate interview invite invoice ' +
    'investigate issue keep label launch lead list locate log look mail make manage map mark measure meet merge message migrate ' +
    'monitor move notify note open order organise organize outline pack patch pay phone pick ping plan polish post prepare ' +
    'present price print prioritise prioritize process proofread provide publish pull purchase push put raise reach read ' +
    'rebook receive record reduce refactor refund register release remind remove rename renew reorder repair replace reply report ' +
    'request research reserve reset resolve respond restart restore return review revise rewrite rework run save scan schedule ' +
    'secure send set settle setup share ship shortlist sign sort start submit summarise summarize supply support sync take ' +
    'talk tell test text tidy track train transfer translate try tweak type update upgrade upload validate verify write wrap ' +
    'doublecheck');
  // Verbs too vague to make a task on their own when nobody is named ("take a seat", "look at this").
  var WEAK = words('ask bring change do get give help keep look make meet move note open pick put read run set start take talk tell try wrap hand');
  // After an obligation ("needs to …") these mean a state, not a task ("is going to be late").
  var STATIVE = words('be feel know think like love hate want wish hope see hear seem believe remember forget mind understand ' +
    'agree guess suppose say sound look go come stay leave join');
  var WH = words('how what why where when who which whose whom is are am was were does did do have has had isnt arent wasnt dont doesnt');
  var DETERMINERS = words('the this that these those our my your their his her a an');
  var PRONOUN_ONLY = words('this that it these those them one');
  var PARTICIPLES = words('done sent built written made paid ready finished fixed updated reviewed booked shipped deployed ' +
    'signed approved submitted uploaded completed prepared scheduled tested merged released published delivered cleaned ' +
    'checked confirmed drafted handled resolved sorted organized organised finalized finalised moved renewed');
  var DAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thurs|fri|sat|sun';
  var DEADLINE = new RegExp('\\b(?:(?:by|before|until|till|due|on|for)\\s+(?:the\\s+)?(?:' + DAYS + '|tomorrow|tonight|today|eod|eow|cob|noon|' +
    'end\\s+of\\s+(?:the\\s+)?(?:day|week|month|sprint|quarter)|next\\s+(?:week|month|sprint|' + DAYS + ')|this\\s+(?:week|evening|afternoon|' + DAYS + ')|' +
    '\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}\\s*(?:am|pm))|eod|end\\s+of\\s+(?:the\\s+)?(?:day|week)|asap)\\b');

  // Chit-chat and meeting housekeeping: never a task, even in request form.
  var CHAT = [
    /^(?:hear|see) (?:me|us|my|this|that|it|the screen|everything)\b/,
    /\b(?:can|could) (?:you|u|everyone|everybody|anyone|anybody|you all|you guys|yall) (?:hear|see)\b/,
    /\b(?:mic|mike|microphone|camera|webcam|cam|audio|volume|headset|headphones)\b/,
    /\b(?:mute|unmute|muted|unmuted)\b/,
    /\bscreen ?shar|\bshar\w* (?:my|your|the|his|her|our) screen\b|\bpresent (?:my|your) screen\b/,
    /\b(?:start|stop|begin|pause|end|resume) (?:the )?(?:recording|meeting|call|session)\b/,
    /\b(?:right back|brb|be back)\b/,
    /^(?:give|grant) (?:me|us) (?:a|one) (?:sec|second|minute|min|moment)\b/,
    /^(?:look|check)(?: at)? (?:this|that|it|here)(?: out)?$/,
    /^(?:check (?:this|that|it) out)\b/,
    /^(?:go ahead|come on|hold on|wait|listen|relax|keep going|carry on|calm down)\b/,
    /\b(?:how are you|hows it going|how is it going|nice to (?:meet|see) you|good (?:morning|afternoon|evening|night)|see you|see ya|talk (?:to you )?(?:soon|later)|bye|goodbye)\b/,
    /^(?:thank|thanks)\b/,
    /^take (?:a|the) (?:break|seat|sec|second|moment|minute)\b/,
    /^call it a day\b/,
    /^(?:join|leave|rejoin) (?:the |this )?(?:call|meeting|room)\b/,
    /^(?:say|repeat) (?:that|it|again)\b/,
    /^(?:hear me|you there|are you there)\b/,
    /^raise (?:your|a|my|the|our) hands?\b/
  ];

  // ---------------------------------------------------------------- name matching
  function key(s) { return String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); }
  var SINGLE = [], JOINED = [], FUZZY = [];
  /**
   * Replace the roster. `list` is [{ name: 'Alex', aliases: ['alex', 'alexa'] }, ...] (config 'team_members').
   * Malformed entries are dropped; the rest is indexed once here, so detection never re-reads the config.
   */
  function setRoster(list) {
    PEOPLE = [];
    (Array.isArray(list) ? list : []).forEach(function (e) {
      if (!e || typeof e.name !== 'string' || !key(e.name)) return;
      var aliases = (Array.isArray(e.aliases) ? e.aliases : []).filter(function (a) { return typeof a === 'string' && key(a); });
      PEOPLE.push({ name: e.name.trim(), aliases: aliases });
    });
    SINGLE = []; JOINED = []; FUZZY = [];
    PEOPLE.forEach(function (p) {
      p.aliases.concat([p.name]).forEach(function (a) {
        var parts = a.trim().split(/\s+/), k = key(a);
        if (parts.length > 1) {
          JOINED.push({ k: k, p: p.name, guard: key(parts[0]).length === 1 });
          if (key(parts[0]).length > 1 && k.length >= 6) FUZZY.push({ k: k, p: p.name, max: 2 });
        }
        else {
          SINGLE.push({ k: k, p: p.name });
          if (k.length >= 4) FUZZY.push({ k: k, p: p.name, max: k.length <= 6 ? 1 : 2 });
        }
      });
    });
    api.PEOPLE = PEOPLE.map(function (p) { return { name: p.name, aliases: p.aliases.slice() }; });
    return api.PEOPLE;
  }

  /** Damerau-Levenshtein (optimal string alignment) with an early exit above `max`. */
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var rowMin = i;
      for (j = 1; j <= b.length; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v; if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  function exactSingle(b) { for (var i = 0; i < SINGLE.length; i++) if (SINGLE[i].k === b) return SINGLE[i].p; return null; }
  function fuzzySingle(b, minKey) {
    if (b.length < 4 || NOT_NAMES[b]) return null;
    var best = null, bestD = 9;
    for (var i = 0; i < FUZZY.length; i++) {
      var f = FUZZY[i];
      if (f.k.length < (minKey || 0) || f.k[0] !== b[0]) continue;
      var d = dist(b, f.k, f.max);
      if (d <= f.max && d < bestD) { best = f.p; bestD = d; }
    }
    return best;
  }
  /** Every way a name can start at token i, most specific first: [{p, n (tokens used), guard}]. */
  function namesAt(T, i) {
    var t = T[i], out = [];
    if (!t || !t.b) return out;
    var u = T[i + 1], pairOk = u && u.b && !/[,.;:!?]/.test(t.post);
    if (pairOk) {
      var j = t.k + u.b;
      for (var x = 0; x < JOINED.length; x++) if (JOINED[x].k === j) out.push({ p: JOINED[x].p, n: 2, guard: JOINED[x].guard });
      if (!out.length && t.k.length === 1 && exactSingle(j)) out.push({ p: exactSingle(j), n: 2, guard: true });
      else if (!out.length && !NOT_NAMES[t.k] && !NOT_NAMES[u.b] && exactSingle(j)) out.push({ p: exactSingle(j), n: 2 });
    }
    if (!NOT_NAMES[t.b]) {
      var e = exactSingle(t.b);
      if (e) out.push({ p: e, n: 1 });
      else { var f = fuzzySingle(t.b); if (f) out.push({ p: f, n: 1 }); }
    }
    if (pairOk && t.k.length >= 3 && u.b.length >= 3 && !out.some(function (o) { return o.n === 2; })) {
      var g = fuzzySingle(t.k + u.b, 6);
      if (g) out.unshift({ p: g, n: 2 }); // a two-word spelling beats the single word inside it
    }
    return out;
  }
  /** A guarded name ("a bee") needs a comma right after it or a request starting right after it. */
  function guardOk(T, i, m) {
    if (!m.guard) return true;
    var last = T[i + m.n - 1];
    if (/,/.test(last.post)) return true;
    var nx = T[i + m.n];
    return !!nx && (!!VERBS[nx.k] || matchList(T, i + m.n, POLITE) > 0 || matchList(T, i + m.n, THIRD) > 0);
  }

  // ---------------------------------------------------------------- tokens
  function tokenize(text) {
    var T = [];
    String(text).split(/\s+/).forEach(function (chunk) {
      if (!chunk) return;
      var m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(chunk);
      var core = m[2];
      if (!core) { if (T.length) T[T.length - 1].post += chunk; return; }
      var lw = core.toLowerCase().replace(/’/g, "'");
      var k = lw.replace(/[^\p{L}\p{N}]/gu, '');
      var poss = /'s$/.test(lw);
      var b = poss ? lw.slice(0, -2).replace(/[^\p{L}\p{N}]/gu, '') : k;
      T.push({ raw: chunk, core: core, pre: m[1], post: m[3], k: k, b: b, poss: poss });
    });
    return T;
  }
  function phrases(list) { return list.map(function (s) { return s.split(' '); }).sort(function (a, b) { return b.length - a.length; }); }
  /** Length (in tokens) of the longest phrase in `list` that starts at token i, or 0. */
  function matchList(T, i, list) {
    for (var x = 0; x < list.length; x++) {
      var ph = list[x], ok = true;
      for (var y = 0; y < ph.length; y++) { var t = T[i + y]; if (!t || t.k !== ph[y]) { ok = false; break; } }
      if (ok) return ph.length;
    }
    return 0;
  }
  var POLITE = phrases(['would you mind', 'would you please', 'could you please', 'can you please', 'will you please', 'would you be able to',
    'could you be able to', 'are you able to', 'can you', 'could you', 'would you', 'will you', 'can u', 'could u', 'would u', 'do you mind',
    'i need you to', 'i want you to', 'id like you to', 'i would like you to', 'youll need to', 'you will need to', 'you need to', 'you have to',
    'you should', 'you must', 'youll', 'you will', 'youre going to', 'you are going to', 'youre gonna', 'you can', 'you could', 'please',
    'you gotta', 'youve got to', 'you also need to', 'you still need to', 'can you guys', 'could you guys', 'would you guys', 'will you guys',
    'can you all', 'could you all', 'can yall', 'could yall', 'can you both', 'could you both', 'can you two', 'could you two',
    'can you guys please', 'could you guys please', 'can you all please', 'you guys need to', 'you guys should', 'you all need to', 'you both need to']);
  var THIRD = phrases(['needs to', 'need to', 'has to', 'have to', 'has got to', 'got to', 'should', 'must', 'will need to', 'will',
    'is going to', 'is gonna', 'gonna', 'are going to', 'can', 'could', 'is to', 'would', 'will be', 'is', 'also needs to', 'still needs to',
    'needs to go', 'should also', 'will also', 'can also']);
  // After "Alex's" / "Alexs": the role nouns may follow a possessive written without an apostrophe; the rest need one.
  var POSS_ROLE = phrases(['task is to', 'task is', 'job is to', 'job is', 'action item is to', 'action item is', 'responsibility is to',
    'responsibility is', 'role is to', 'duty is to', 'assignment is to', 'assignment is', 'next task is to', 'next task is', 'next step is to',
    'turn to', 'task will be to', 'job will be to', 'tasks are to', 'action is to', 'to do is to', 'todo is to']);
  var THIRD_POSS = phrases(['going to', 'gonna', 'got to']);
  // "you both / you all …" is not listed: it stays for the stricter "Name, you <verb>" check ("you both look great" is no task).
  var GROUP = phrases(['everyone', 'everybody', 'all', 'all of you', 'both', 'both of you', 'yall', 'guys', 'team', 'folks', 'included',
    'too', 'as well', 'all three', 'all three of you', 'the three of you', 'the two of you']);
  var YOU_GROUP = phrases(['both', 'all', 'two', 'guys', 'three', 'both please', 'all please']);
  var YOU_DO = phrases(['take care of', 'look into', 'look after', 'take over', 'take charge of', 'make sure', 'follow up', 'deal with', 'own']);
  var HANDOVER = phrases(['over to you', 'back to you', 'over to', 'back to', 'your turn', 'its your turn', 'up next', 'next up', 'and now', 'now']);
  var THIRD_ANY = phrases(['is responsible for', 'is in charge of', 'will take care of', 'is taking care of', 'will look after', 'owns']);
  var LEADS = phrases(['go ahead and', 'go and', 'also', 'just', 'please', 'quickly', 'kindly', 'then', 'now', 'definitely', 'maybe', 'try and', 'still', 'really', 'first']);
  var SOMEONE = phrases(['someone', 'somebody', 'anyone', 'anybody', 'one of us', 'one of you', 'someone else', 'somebody else', 'one of you guys', 'whoever']);
  var MODAL_Q = phrases(['can', 'could', 'would', 'will']);
  var MODAL = phrases(['needs to', 'has to', 'should', 'must', 'will need to', 'has got to', 'needs to go', 'will have to', 'ought to', 'can']);
  var WE = phrases(['we need to', 'we have to', 'we should', 'we must', 'weve got to', 'we gotta', 'we got to', 'we ought to', 'well need to',
    'we will need to', 'we still need to', 'we also need to', 'we really need to', 'we definitely need to', 'we should probably',
    'we probably need to', 'we will have to', 'well have to', 'were going to need to', 'we need someone to', 'we should also',
    'we must also', 'we need to make sure to', 'we have got to', 'our next step is to']);
  var FIRST = phrases(['ill', 'i will', 'im going to', 'i am going to', 'im gonna', 'i need to', 'i have to', 'ive got to', 'i gotta', 'i must',
    'i should', 'ill go ahead and', 'i will go ahead and', 'ill also', 'i will also', 'let me']);
  var REMIND = phrases(['dont forget to', 'do not forget to', 'remember to', 'please remember to', 'be sure to', 'make sure to', 'please make sure to',
    'dont forget', 'do not forget', 'please dont forget to', 'reminder to']);
  var LABEL = phrases(['action item is to', 'action item is', 'action items are', 'action item', 'action items', 'action', 'todo', 'to do',
    'next step is to', 'next step is', 'next steps are', 'next steps', 'next step', 'new task', 'task for today is', 'reminder that', 'follow up item']);
  var LETS = phrases(['lets', 'let us']);
  var LETS_NO = /^(?:start|begin|go|see|wait|continue|move|kick|wrap|dive|say|hope|talk|discuss|chat|think|pause|break|stop|meet|recap|get (?:started|going|into|on with|back)|do (?:this|it|that)|take (?:a )?(?:break|look|minute|second|moment)|have a look|just|keep going|carry on|hear|catch up|circle back|look)\b/;
  var DELEG = words('ask tell remind get have let need want needs asking telling reminding getting having letting ping message email nudge');
  var DELEG_NO_TO = words('have let having letting');
  var ASSIGN = words('assign assigned assigning give hand pass delegate delegated allocate reassign');

  // ---------------------------------------------------------------- helpers
  function low(T, a, b) { return T.slice(a, b).map(function (t) { return t.k; }).join(' '); }
  function isChat(T, a, b) { var s = low(T, a, b); return CHAT.some(function (re) { return re.test(s); }); }
  function gerundStem(w) {
    if (w.length < 5 || w.slice(-3) !== 'ing') return '';
    var s = w.slice(0, -3);
    if (VERBS[s]) return s;
    if (VERBS[s + 'e']) return s + 'e';
    if (s.length > 2 && s[s.length - 1] === s[s.length - 2] && VERBS[s.slice(0, -1)]) return s.slice(0, -1);
    return '';
  }
  function isVerb(w) { return !!VERBS[w] || !!gerundStem(w); }
  /** A word that can start the action after an obligation ("needs to finalise …"). */
  function verbLike(w, strong) {
    if (!w || STATIVE[w]) return false;
    if (isVerb(w)) return true;
    if (w.length >= 6 && /(?:ize|ise|ify|ate)$/.test(w)) return true;
    return !!strong && w.length >= 3 && !WH[w] && !DETERMINERS[w];
  }
  function skipLeads(T, i, end) { var n; while (i < end && (n = matchList(T, i, LEADS))) i += n; return i; }
  /** Task text from tokens [a, b): original words, cleaned of edge punctuation, politeness and trailing courtesy. */
  function taskText(T, a, b) {
    while (b > a && /^(?:please|thanks|thank|you|now|ok|okay|and|or|but|so|then|also)$/.test(T[b - 1].k) && (T[b - 1].k !== 'you' || (T[b - 2] && T[b - 2].k === 'thank'))) b--;
    if (b <= a) return '';
    var parts = [];
    for (var i = a; i < b; i++) parts.push(i === a ? T[i].core + T[i].post : T[i].raw);
    var s = parts.join(' ').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ')
      .replace(/^[\s,;:.\-–—…"'“”]+/, '').replace(/[\s,;:.!?\-–—…"'“”]+$/, '').trim();
    if (s.length > 200) s = s.slice(0, 200).replace(/\s+\S*$/, '') + '…';
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }
  function hit(T, a, b, who) {
    if (b - a < 1 || isChat(T, a, b)) return null;
    if (b - a === 1 && WEAK[T[a].k]) return null; // "we need to talk", "let's do"
    var task = taskText(T, a, b);
    return task ? { assignee: who || null, task: task, kind: 'task' } : null;
  }

  // ---------------------------------------------------------------- request after a name ("Alex, please send …")
  function afterName(T, i, end, m, who) {
    var j = i + m.n;
    var roleN = m.n === 1 ? matchList(T, j, POSS_ROLE) : 0;
    if (m.n === 1 && (T[i].poss || (roleN && /s$/.test(T[i].k) && T[i].k !== key(m.p)))) {
      var pn = roleN || (T[i].poss ? matchList(T, j, THIRD_POSS) : 0);
      if (!pn) return null;
      var k0 = skipLeads(T, j + pn, end);
      return k0 < end ? hit(T, k0, end, who) : null;
    }
    j = skipLeads(T, j, end);
    while (j < end && SKIP_AFTER_NAME[T[j].k]) j++;
    if (j >= end) return null;
    var n = matchList(T, j, THIRD_ANY);
    if (n) return j + n < end ? hit(T, j + n, end, who) : null;
    n = matchList(T, j, POLITE);
    if (n) {
      var k1 = skipLeads(T, j + n, end);
      if (k1 < end && verbLike(T[k1].k, false) && !(T[k1].k === 'do' && isSubject(T[k1 + 1]))) return hit(T, k1, end, who);
      var r = unnamed(T, k1, end, null);
      return r ? relabel(r, who) : null;
    }
    if (/^(?:you|u)$/.test(T[j].k) && j + 1 < end) {
      var kk = skipLeads(T, j + 1 + matchList(T, j + 1, YOU_GROUP), end), yd = kk < end ? matchList(T, kk, YOU_DO) : 0;
      if (yd) return kk + yd < end ? hit(T, kk, end, who) : null;
      if (kk < end && VERBS[T[kk].k] && !WEAK[T[kk].k] && T[kk + 1]) return hit(T, kk, end, who);
      return null;
    }
    n = matchList(T, j, THIRD);
    if (n) {
      var form = low(T, j, j + n), k2 = skipLeads(T, j + n, end);
      if (k2 >= end) return null;
      var w = T[k2].k;
      if (form === 'is' || form === 'will be') { if (!gerundStem(w)) return null; }
      else if (form === 'will' && w === 'you') return null;
      else if (!verbLike(w, /need|has|have|must|going|gonna|got|is to/.test(form))) return null;
      return hit(T, k2, end, who);
    }
    if (VERBS[T[j].k]) {
      if (T[j].k === 'do' && (isSubject(T[j + 1]) || j + 1 >= end)) return null;
      if (/^(?:tell|ask|let) (?:me|us)$/.test(low(T, j, j + 2)) && j + 2 >= end) return null;
      return hit(T, j, end, who);
    }
    var u = unnamed(T, j, end, null);
    return u ? relabel(u, who) : null;
  }
  function isSubject(t) { return !!t && /^(?:you|u|we|i|they|he|she|it|anyone|everyone)$/.test(t.k); }
  function relabel(r, who) { return { assignee: who, task: r.task, kind: 'task' }; }

  // ---------------------------------------------------------------- unnamed tasks ("we need to …", "please …")
  function unnamed(T, i, end, speaker) {
    if (i >= end) return null;
    var n, k, w = T[i].k;
    if (w === 'please') {
      k = skipLeads(T, i + 1, end);
      if (k < end && (n = matchList(T, k, POLITE)) && T[k].k !== 'please') k = skipLeads(T, k + n, end);
      if (k < end && (VERBS[T[k].k] || verbLike(T[k].k, false)) && !(T[k].k === 'do' && (isSubject(T[k + 1]) || k + 1 >= end))) return hit(T, k, end, null);
      return null;
    }
    if ((n = matchList(T, i, MODAL_Q))) {
      var s = matchList(T, i + n, SOMEONE);
      if (s) { k = skipLeads(T, i + n + s, end); return k < end && verbLike(T[k].k, false) ? hit(T, k, end, null) : null; }
    }
    if ((n = matchList(T, i, POLITE))) {
      k = skipLeads(T, i + n, end);
      if (k < end && isVerb(T[k].k) && !(T[k].k === 'do' && isSubject(T[k + 1]))) return hit(T, k, end, null);
      return null;
    }
    if ((n = matchList(T, i, SOMEONE))) {
      var mo = matchList(T, i + n, MODAL);
      if (mo) { k = skipLeads(T, i + n + mo, end); return k < end && verbLike(T[k].k, true) ? hit(T, k, end, null) : null; }
      return null;
    }
    if ((n = matchList(T, i, WE))) { k = skipLeads(T, i + n, end); return k < end && verbLike(T[k].k, true) ? hit(T, k, end, null) : null; }
    if ((n = matchList(T, i, REMIND))) {
      k = skipLeads(T, i + n, end);
      if (k >= end) return null;
      var form = low(T, i, i + n);
      if (/to$/.test(form)) return verbLike(T[k].k, true) ? hit(T, k, end, null) : null;
      return end - i >= 3 ? hit(T, i, end, null) : null; // "Don't forget the slides"
    }
    if (w === 'make' && T[i + 1] && T[i + 1].k === 'sure') return end - i >= 4 ? hit(T, i, end, null) : null;
    if (w === 'ensure') return end - i >= 3 ? hit(T, i, end, null) : null;
    if ((n = matchList(T, i, LETS))) {
      k = i + n;
      if (k >= end || LETS_NO.test(low(T, k, end)) || !isVerb(T[k].k)) return null;
      return hit(T, k, end, null);
    }
    if ((n = matchList(T, i, FIRST))) {
      k = skipLeads(T, i + n, end);
      if (k >= end || !isVerb(T[k].k) || (low(T, i, i + n) === 'let me' && !/^(?:send|check|email|book|fix|draft|prepare|schedule|update|review|follow)$/.test(T[k].k))) return null;
      if (/^(?:try|see|look|think|talk|get back)$/.test(T[k].k) && !/^(?:look into|talk to)$/.test(low(T, k, k + 2))) return null;
      return hit(T, k, end, null);
    }
    if ((n = matchList(T, i, LABEL))) {
      k = i + n;
      while (k < end && /^(?:is|are|to|for|that)$/.test(T[k].k)) k++;
      return k < end ? hit(T, k, end, null) : null;
    }
    if ((w === 'follow' && T[i + 1] && T[i + 1].k === 'up') || w === 'followup') return end - i >= 3 ? hit(T, i, end, null) : null;
    var s2 = low(T, i, end);
    if (WH[w] && !/^(?:do not|dont)\b/.test(s2)) return null; // a question, not a request
    if (/\b(?:the )?(?:deadline|due date)\b.*\b(?:is|are|will be|was moved to|moved to)\b/.test(s2) || /^(?:the )?\w+(?: \w+){0,4} (?:is|are) due\b/.test(s2)) {
      return end - i >= 4 ? hit(T, i, end, null) : null;
    }
    if (VERBS[w] && DEADLINE.test(s2)) return hit(T, i, end, null);
    if (VERBS[w] && !WEAK[w] && end - i >= 3) return hit(T, i, end, null);
    if (DETERMINERS[w]) {
      var mm = /^(?:\w+ ){1,6}?(?:needs to|need to|has to|have to|must|should)(?: also| still)? (?:be |get |all )?(\w+)/.exec(s2);
      if (mm && (isVerb(mm[1]) || PARTICIPLES[mm[1]] || /ed$/.test(mm[1]))) return end - i >= 4 ? hit(T, i, end, null) : null;
    }
    if (DEADLINE.test(s2) && end - i >= 4 && /\b(?:need|needs|has|have) to\b|\bshould\b|\bmust\b/.test(s2)) return hit(T, i, end, null);
    return null;
  }

  /**
   * More names after the first one: "Alex, Sam and Priya", "Alex Sam Priya" (speech often has no commas),
   * "Sam, Alex,". Then group words that only repeat the addressees: "everyone", "both", "Alex included".
   * Adds each person once to `who`; returns the index of the first token after the list.
   */
  function nameList(T, q, end, who) {
    for (;;) {
      var at = q;
      if (q < end && /^(?:and|&|plus)$/.test(T[q].k)) at = q + 1;
      var c = at < end ? namesAt(T, at).filter(function (o) { return !o.guard || guardOk(T, at, o); }) : [];
      if (!c.length || at + c[0].n > end) break;
      if (who.indexOf(c[0].p) < 0) who.push(c[0].p);
      q = at + c[0].n;
    }
    var g;
    while (q < end && (g = matchList(T, q, GROUP))) q += g;
    return q;
  }

  // ---------------------------------------------------------------- one clause
  function detectClause(T, start, end, speaker) {
    var i = start;
    while (i < end && (FILLER[T[i].k] || (T[i].k === 'you' && T[i - 1] && T[i - 1].k === 'thank'))) {
      if (namesAt(T, i).length && !FILLER[T[i].b]) break;
      i++;
    }
    if (i >= end) return [];
    var ho = matchList(T, i, HANDOVER);
    if (ho && i + ho < end && namesAt(T, i + ho).length) i += ho;        // "Over to you Alex, finish the report"
    var count = end - start, x, m, r, cands;

    // 1. A name opening the clause (or right after a comma / "and so"): "Alex, send the report"
    for (var p = i; p < end; p++) {
      if (p !== i && !/,/.test(T[p - 1].post) && !/^(?:and|so|then|ok|okay|now|hey|hi|also|but)$/.test(T[p - 1].k)) continue;
      cands = namesAt(T, p);
      for (x = 0; x < cands.length; x++) {
        m = cands[x];
        if (!guardOk(T, p, m)) continue;
        var who = [m.p], q = nameList(T, p + m.n, end, who);
        r = afterName(T, p, end, { p: m.p, n: q - p, guard: m.guard }, m.p);
        if (r && (count >= 3 || end - p >= 2)) return who.map(function (w) { return relabel(r, w); });
      }
    }
    // 2. Delegation: "ask Alex to review it", "have Sam deploy it"
    for (var d = i; d < end - 1; d++) {
      if (!DELEG[T[d].k]) continue;
      cands = namesAt(T, d + 1);
      for (x = 0; x < cands.length; x++) {
        m = cands[x];
        var e = d + 1 + m.n;
        if (T[e] && T[e].k === 'to') e++;
        else if (!DELEG_NO_TO[T[d].k]) continue;
        e = skipLeads(T, e, end);
        if (e < end && verbLike(T[e].k, false)) { r = hit(T, e, end, m.p); if (r) return [r]; }
      }
    }
    // 3. Assignment: "assign the invoices to Sam", "this is assigned to Alex"
    for (var a = i; a < end; a++) {
      if (!ASSIGN[T[a].k]) continue;
      for (var tt = a + 1; tt < end - 1; tt++) {
        if (T[tt].k !== 'to') continue;
        cands = namesAt(T, tt + 1);
        if (!cands.length) continue;
        m = cands[0];
        var tail = tt + 1 + m.n;
        while (tail < end && /^(?:please|now|today|thanks|then)$/.test(T[tail].k)) tail++;
        if (tail !== end) continue;
        var o0 = a + 1, o1 = tt;
        if (T[a].k === 'assigned' && a > i && /^(?:is|was|be|been|are|were|gets|got)$/.test(T[a - 1].k)) { o0 = i; o1 = a - 1; }
        while (o0 < o1 && /^(?:over|this|the|that|it)$/.test(T[o0].k) && o1 - o0 > 1 && T[o0].k === 'over') o0++;
        if (o1 > o0 && T[o1 - 1].k === 'over') o1--;
        var obj = taskText(T, o0, o1);
        var onlyPron = o1 - o0 === 1 && PRONOUN_ONLY[T[o0].k];
        if (!obj || onlyPron) obj = 'Assigned: ' + (obj ? obj.toLowerCase() : 'this');
        return [{ assignee: m.p, task: obj, kind: 'task' }];
      }
    }
    // 4. A name closing the clause: "Can you send the report, Alex?"
    var lastEnd = end;
    while (lastEnd > i && /^(?:please|now|thanks)$/.test(T[lastEnd - 1].k)) lastEnd--;
    for (var nlen = 2; nlen >= 1; nlen--) {
      var ns = lastEnd - nlen;
      if (ns <= i) continue;
      cands = namesAt(T, ns).filter(function (c) { return c.n === nlen; });
      if (!cands.length || (cands[0].guard && !/,/.test(T[ns - 1].post))) continue;
      r = unnamed(T, i, ns, null) || (VERBS[T[i].k] && !(T[i].k === 'do' && isSubject(T[i + 1])) ? hit(T, i, ns, null) : null);
      if (r) return [relabel(r, cands[0].p)];
    }
    // 5. Nobody named
    if (count < 3) return [];
    r = unnamed(T, i, end, speaker);
    return r ? [r] : [];
  }

  // ---------------------------------------------------------------- public
  function speakerPerson(name) {
    var first = key(String(name || '').trim().split(/\s+/)[0] || '');
    if (!first) return null;
    return exactSingle(first) || fuzzySingle(first);
  }
  /** All tasks in a final caption (sentences, and "… hey Alex …" switches, are checked separately). */
  function detectAll(text, speakerName) {
    if (typeof text !== 'string') return [];
    text = text.slice(0, 500).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim();
    if (!text) return [];
    var T = tokenize(text), out = [], seen = {}, start = 0, speaker = speakerPerson(speakerName);
    function flush(end) {
      if (end > start) detectClause(T, start, end, speaker).forEach(function (r) {
        var sig = (r.assignee || '') + '|' + r.task.toLowerCase();
        if (!seen[sig]) { seen[sig] = 1; out.push(r); }
      });
      start = end;
    }
    for (var i = 0; i < T.length; i++) {
      if (i > start && /^(?:hey|hi|okay|ok)$/.test(T[i].k) && namesAt(T, i + 1).length) flush(i);
      if (/[.!?;]/.test(T[i].post)) flush(i + 1);
    }
    flush(T.length);
    return out;
  }
  function detect(text, speakerName) { var all = detectAll(text, speakerName); return all.length ? all[0] : null; }

  var api = {
    detect: detect,
    detectAll: detectAll,
    setRoster: setRoster,
    PEOPLE: [],
    _dist: dist
  };
  setRoster([]);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SmartNotes = api;
})(typeof window !== 'undefined' ? window : null);
