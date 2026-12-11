// Run: node tests/audio-regression.cjs (no dependencies).
// Microphone guard regression checks for assets/room.js: test-tone inputs are muted, a disconnected microphone is
// released, and ordinary speech or silence is never mistaken for a test signal.
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(require('node:path').join(__dirname, '../assets/room.js'), 'utf8');
function fn(name) {
  const start = source.search(new RegExp('  (?:async )?function ' + name + '\\('));
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n  }', start) + 4);
}
function setup() {
  let now = 0, timer, level = 0;
  const hint = {dataset:{}, classList:{add(){},remove(){}}};
  const c = {S:{audioTrack:null,mic:true,devices:{mic:''},peers:{},view:'green'},
    synthMic:null,micChecks:new WeakMap(), VIRTUAL_MIC:/teams audio|virtual|blackhole/i,
    Promise,WeakMap,Float32Array, performance:{now:()=>now},
    setInterval:f=>(timer=f,1),clearInterval:()=>{timer=null;},clearTimeout(){},
    $:()=>hint, toast(){}, hintOrToast(){}, afterLocalChange(){}, showFakeMic(){},
    actx:()=>({state:'running',createMediaStreamSource:()=>({connect(){},disconnect(){}}),
      createAnalyser:()=>({fftSize:512,getFloatTimeDomainData:b=>b.fill(level)})}),
    MediaStream:class {constructor(tracks){this.tracks=tracks;}},
    attachMeter(){}, applyBitrates(){},
  };
  vm.createContext(c);
  vm.runInContext(['isTestMic','watchSynthMic','replaceAll','quarantineTestMic','onAudioTrackEnded'].map(fn).join('\n'),c);
  c.tick = (ms, value) => {now=ms;level=value;if(timer)timer();};
  return c;
}
function track(label='Headset') {return {label,readyState:'live',enabled:true};}
(async()=>{
  // A known fake input is recognised and quarantined: muted, disabled and not used.
  let c=setup();
  c.S.audioTrack=track('Fake Default Audio Input');
  assert.equal(c.isTestMic(),true,'fake input label is a test input');
  c.quarantineTestMic(c.S.audioTrack);
  assert.equal(c.S.mic,false);assert.equal(c.S.audioTrack.enabled,false);

  // An unplugged microphone is released and the app reports that the voice is not captured.
  c=setup();c.S.audioTrack=track();
  c.S.audioTrack.readyState='ended';c.onAudioTrackEnded();
  assert.equal(c.S.mic,false);assert.equal(c.S.audioTrack,null);

  // Virtual routing alone (for example a Teams or Zoom audio device) is not proof of synthetic audio.
  c=setup();c.S.audioTrack=track('Microsoft Teams Audio Device (Virtual)');
  assert.equal(c.isTestMic(),false,'virtual routing alone is not proof of synthetic audio');

  // Six regular short test pulses are detected and the microphone is muted automatically.
  c=setup();c.S.audioTrack=track('Microsoft Teams Audio Device (Virtual)');
  let checked=c.watchSynthMic(c.S.audioTrack);
  for(let t=0;t<=3200;t+=10)c.tick(t,t%500<100?.1:0);
  await checked;
  assert.equal(c.S.mic,false,'six periodic test beeps automatically muted');
  assert.equal(c.S.audioTrack.enabled,false);

  // Silence and ordinary speech-like level changes are never mistaken for a test input.
  for(const mode of ['silence','speech']) {
    c=setup();c.S.audioTrack=track();checked=c.watchSynthMic(c.S.audioTrack);
    for(let t=0;t<=8100;t+=10)c.tick(t,mode==='silence'?0:(Math.sin(t/113)**2)*.1+.001);
    await checked;
    assert.equal(c.isTestMic(),false,mode+' must not be mistaken for a test input');
    assert.equal(c.S.mic,true);
  }
  console.log('PASS: fake input, unplug, virtual routing, periodic beeps, silence and speech');
})().catch(e=>{console.error(e);process.exitCode=1;});
