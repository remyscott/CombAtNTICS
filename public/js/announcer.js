// The arena announcer: calls out kill streaks (kills in one life, counted by the server: the kill event's `n`).
//   announcer.kill({ killer, victim, streak }, me) -> the call it made ({ id, text, tier, mine }) or null
//   announcer.prime()  look for the recordings now, so the first call is not late
// Your own streak is called to you from your first kill (First Blood); anyone's is called to everyone from
// GLOBAL_STREAK kills up (shared/streaks.js has the levels and the wording).
// The voice is a recording at /audio/announcer/<id>.ogg or .mp3, over a synthesised sting; a line with no recording
// falls back to the browser's speech synthesis, pitched down. Calls queue rather than talk over each other.
// Recordings: "Announcer kill sounds" by TripleSnail (recorded by Antti Saari, edited by TripleSnail), CC-BY 3.0,
// https://opengameart.org/content/announcer-kill-sounds (silence trimmed, converted to Ogg).
import { settings } from './settings.js';
import { sound } from './sound.js';
import { GLOBAL_STREAK, STREAK_IDS, streakCall, streakLine } from '/shared/streaks.js';

const CALL_DELAY_MS = 380;   // the call comes in just after the kill confirm's chord, not on top of it
const CLIP_RATE = 1.15;      // recordings are played a little quicker, so the call stays snappy
const QUEUE_MAX = 2;         // calls waiting behind the one speaking; older ones are dropped
const GAP_MS = 120;

const clips = new Map();   // id -> HTMLAudioElement | false (no recording: speak it)
const queue = [];
let speaking = false;

function recording(id) {
  if (clips.has(id)) return Promise.resolve(clips.get(id));
  return new Promise((resolve) => {
    const tryNext = (exts) => {
      if (!exts.length || typeof Audio === 'undefined') { clips.set(id, false); resolve(false); return; }
      const a = new Audio();
      a.preload = 'auto';
      a.oncanplaythrough = () => { a.oncanplaythrough = null; clips.set(id, a); resolve(a); };
      a.onerror = () => tryNext(exts.slice(1));
      a.src = `/audio/announcer/${id}.${exts[0]}`;
    };
    tryNext(['ogg', 'mp3']);
  });
}

const volume = () => Math.min(1, Math.max(0, Number(settings.get('volume')) || 0));

function speak(text, done) {
  const synth = globalThis.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { done(); return; }
  const u = new SpeechSynthesisUtterance(text + '!');
  u.pitch = 0.2; u.rate = 0.85;
  u.volume = volume();
  // A deep English voice when the browser has one.
  const voices = synth.getVoices().filter((v) => /^en/i.test(v.lang));
  u.voice = voices.find((v) => /david|mark|george|daniel|male|guy/i.test(v.name)) || voices[0] || null;
  u.onend = u.onerror = done;
  synth.cancel();
  synth.speak(u);
}

function next() {
  const c = queue.shift();
  if (!c) { speaking = false; return; }
  speaking = true;
  let finished = false;
  const done = () => { if (finished) return; finished = true; setTimeout(next, GAP_MS); };
  setTimeout(done, 4000);   // never let a stuck clip hold the queue
  sound.play('announce', { n: Math.min(4, c.tier) });
  recording(c.id).then((clip) => {
    if (!clip) { speak(c.word, done); return; }
    clip.onended = done;
    clip.currentTime = 0;
    clip.playbackRate = CLIP_RATE;
    clip.volume = volume();
    clip.play().catch(() => speak(c.word, done));
  });
}

function say(call) {
  if (volume() <= 0) return;
  queue.push(call);
  while (queue.length > QUEUE_MAX) queue.shift();
  if (!speaking) { speaking = true; setTimeout(next, CALL_DELAY_MS); }
}

export const announcer = {
  kill({ killer, victim, streak }, me) {
    if (!killer || !victim || killer.pid === victim.pid) return null;
    const call = streakCall(streak);
    if (!call) return null;
    const mine = killer.pid === me;
    if (!mine && streak < GLOBAL_STREAK) return null;
    say(call);
    return { id: call.id, tier: call.tier, mine, text: streakLine(call, mine ? null : killer.name) };
  },
  prime() { for (const id of STREAK_IDS) recording(id); },
};
