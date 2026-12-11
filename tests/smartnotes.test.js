'use strict';
// SmartNotes unit tests: spoken-task detection against a team roster supplied from config.
//
// Run:  node tests/smartnotes.test.js        (from team-meeting/, or node team-meeting/tests/smartnotes.test.js from the repo root)
// Exit code 0 = every check passed; 1 = at least one failed. No dependencies, no browser, no database.

const assert = require('assert');
const SN = require('../assets/smartnotes.js');

// Sample roster in the shape config('team_members') provides.
const ROSTER = [
  { name: 'Alex', aliases: ['alex', 'alexa', 'alecs'] },
  { name: 'Sam', aliases: ['sam', 'samuel'] },
  { name: 'Priya', aliases: ['priya', 'pria', 'pree ya'] },
];

let passed = 0;
const failures = [];

function check(label, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + label);
  } catch (e) {
    failures.push(label);
    console.log('  FAIL ' + label + '\n       ' + (e && e.message ? e.message.split('\n').join('\n       ') : e));
  }
}

/** Expect exactly one task, with the given assignee (null = unassigned) and task text containing `taskHas`. */
function expectTask(text, speaker, assignee, taskHas) {
  const found = SN.detectAll(text, speaker);
  assert.ok(found.length >= 1, 'no task detected in: ' + JSON.stringify(text));
  const hit = found[0];
  assert.strictEqual(hit.assignee, assignee, 'assignee for ' + JSON.stringify(text) + ' (task "' + hit.task + '")');
  if (taskHas) assert.ok(hit.task.toLowerCase().includes(taskHas.toLowerCase()), 'task "' + hit.task + '" should contain "' + taskHas + '"');
  assert.strictEqual(hit.kind, 'task');
}

function expectNone(text, speaker) {
  const found = SN.detectAll(text, speaker);
  assert.deepStrictEqual(found, [], 'expected no task in ' + JSON.stringify(text) + ', got ' + JSON.stringify(found));
}

console.log('roster');
check('setRoster keeps well-formed entries and drops malformed ones', () => {
  const out = SN.setRoster([
    { name: 'Alex', aliases: ['alex', 42, '', 'alexa'] },
    { name: '', aliases: ['nobody'] },
    null,
    { name: 'Sam' },
  ]);
  assert.deepStrictEqual(out, [
    { name: 'Alex', aliases: ['alex', 'alexa'] },
    { name: 'Sam', aliases: [] },
  ]);
  assert.deepStrictEqual(SN.PEOPLE, out);
});
check('an empty or missing roster is accepted', () => {
  assert.deepStrictEqual(SN.setRoster(undefined), []);
  assert.deepStrictEqual(SN.setRoster('not a list'), []);
});
SN.setRoster(ROSTER);
check('the loaded roster is exposed as PEOPLE', () => {
  assert.deepStrictEqual(SN.PEOPLE.map((p) => p.name), ['Alex', 'Sam', 'Priya']);
});

console.log('named requests');
check('name, then a request: "Alex, send the report by Friday"', () => {
  expectTask('Alex, send the report by Friday', null, 'Alex', 'send the report');
});
check('politeness after the name: "Sam, please finish the slides"', () => {
  expectTask('Sam, please finish the slides', null, 'Sam', 'finish the slides');
});
check('alias: "Alexa please review the deck"', () => {
  expectTask('Alexa please review the deck', null, 'Alex', 'review the deck');
});
check('second person: "Priya, could you book the venue"', () => {
  expectTask('Priya, could you book the venue', null, 'Priya', 'book the venue');
});
check('two-word alias: "Pree ya, check the logs"', () => {
  expectTask('Pree ya, check the logs', null, 'Priya', 'check the logs');
});
check('name closing the clause: "Can you send the report, Alex?"', () => {
  expectTask('Can you send the report, Alex?', null, 'Alex', 'send the report');
});
check('a name in a later sentence is still found', () => {
  expectTask('Good morning everyone. Alex, please update the tracker.', null, 'Alex', 'update the tracker');
});
check('two names in one list assign both people', () => {
  const found = SN.detectAll('Alex and Priya, prepare the budget', null);
  assert.deepStrictEqual(found.map((r) => r.assignee).sort(), ['Alex', 'Priya']);
});

console.log('ASR misspellings (fuzzy)');
check('"Alix, can you fix the login bug" matches Alex', () => {
  expectTask('Alix, can you fix the login bug', null, 'Alex', 'fix the login bug');
});
check('"Alexx, update the tracker" matches Alex (one extra letter)', () => {
  expectTask('Alexx, update the tracker', null, 'Alex', 'update the tracker');
});
check('"Pryia, send the invoice" matches Priya (transposed letters)', () => {
  expectTask('Pryia, send the invoice', null, 'Priya', 'send the invoice');
});

console.log('unnamed tasks');
check('"Please send the invoice to the client" has no assignee', () => {
  expectTask('Please send the invoice to the client', null, null, 'send the invoice');
});
check('"We need to finish the deck by Friday" has no assignee', () => {
  expectTask('We need to finish the deck by Friday', null, null, 'finish the deck');
});
check('"Same, send the file" is not Sam (short names match exactly only)', () => {
  const found = SN.detectAll('Same, send the file', null);
  assert.ok(found.every((r) => r.assignee !== 'Sam'), 'got ' + JSON.stringify(found));
});

console.log('chit-chat and questions');
check('"Can you hear me?" is not a task', () => expectNone('Can you hear me?', null));
check('"Can you unmute yourself" is not a task', () => expectNone('Can you unmute yourself', null));
check('"Thanks everyone, bye" is not a task', () => expectNone('Thanks everyone, bye', null));
check('"What time is the review?" is not a task', () => expectNone('What time is the review?', null));

console.log('empty roster');
SN.setRoster([]);
check('no roster: unnamed requests still detected', () => {
  expectTask('Please send the invoice to the client', null, null, 'send the invoice');
});
check('no roster: a name is not invented', () => {
  const found = SN.detectAll('Alex, send the report', null);
  assert.ok(found.every((r) => r.assignee === null), 'got ' + JSON.stringify(found));
});
check('no roster: a name that is not configured is not recognised', () => {
  const found = SN.detectAll('Jordan, send the report', null);
  assert.ok(found.every((r) => r.assignee === null), 'got ' + JSON.stringify(found));
});
SN.setRoster(ROSTER);

console.log('detect()');
check('detect() returns the first task or null', () => {
  const one = SN.detect('Sam, finish the slides', null);
  assert.deepStrictEqual({ assignee: one.assignee, kind: one.kind }, { assignee: 'Sam', kind: 'task' });
  assert.strictEqual(SN.detect('Hello there', null), null);
});

console.log('');
console.log('smartnotes: ' + passed + ' passed, ' + failures.length + ' failed, ' + (passed + failures.length) + ' total');
if (failures.length) {
  console.log('failed: ' + failures.join('; '));
  process.exitCode = 1;
}
