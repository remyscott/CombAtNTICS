// The arena announcer: calls out your multi-kills and sprees.
//   announcer.kill()   you destroyed someone; returns the call it made ({ id, text }) or null
//   announcer.reset()  you died (a spree ends) or left the match
// Multi-kills are kills in quick succession (each within MULTI_MS of the last); sprees count kills in one life.
// The voice is the browser's speech synthesis, pitched down, over a synthesised sting. If a recording exists at
// /audio/announcer/<id>.ogg or .mp3 (ids below) it is played instead, so real voice lines can simply be dropped in.
import { settings } from './settings.js';
import { sound } from './sound.js';

const MULTI_MS = 4500;
const CALL_DELAY_MS = 380;   // the call comes in just after the kill confirm's chord, not on top of it
const MULTI = { 2: ['doubleKill', 'Double kill'], 3: ['tripleKill', 'Triple kill'], 4: ['ultraKill', 'Ultra kill'], 5: ['monsterKill', 'Monster kill'] };
const SPREE = { 5: ['killingSpree', 'Killing spree'], 10: ['rampage', 'Rampage'], 15: ['dominating', 'Dominating'], 20: ['unstoppable', 'Unstoppable'], 25: ['godlike', 'Godlike'] };

let multi = 0, lastKill = -1e9, spree = 0;
const clips = new Map();   // id -> HTMLAudioElement | false (no recording: speak it)

function recording(id) {
  if (clips.has(id)) return Promise.resolve(clips.get(id));
  return new Promise((resolve) => {
    const tryNext = (exts) => {
      if (!exts.length || typeof Audio === 'undefined') { clips.set(id, false); resolve(false); return; }
      const a = new Audio();
      a.preload = 'auto';
      a.oncanplaythrough = () => { clips.set(id, a); resolve(a); };
      a.onerror = () => tryNext(exts.slice(1));
      a.src = `/audio/announcer/${id}.${exts[0]}`;
    };
    tryNext(['ogg', 'mp3']);
  });
}

function speak(text) {
  const synth = globalThis.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
  const u = new SpeechSynthesisUtterance(text + '!');
  u.pitch = 0.2; u.rate = 0.85;
  u.volume = Math.min(1, Math.max(0, Number(settings.get('volume')) || 0));
  // A deep English voice when the browser has one.
  const voices = synth.getVoices().filter((v) => /^en/i.test(v.lang));
  u.voice = voices.find((v) => /david|mark|george|daniel|male|guy/i.test(v.name)) || voices[0] || null;
  synth.cancel();
  synth.speak(u);
}

function call(id, text, level) {
  if ((Number(settings.get('volume')) || 0) <= 0) return;
  setTimeout(() => {
    sound.play('announce', { n: level });
    recording(id).then(play);
  }, CALL_DELAY_MS);
  const play = (clip) => {
    if (!clip) { speak(text); return; }
    clip.currentTime = 0;
    clip.volume = Math.min(1, Math.max(0, Number(settings.get('volume')) || 0));
    clip.play().catch(() => speak(text));
  };
}

export const announcer = {
  kill(now = performance.now()) {
    multi = now - lastKill <= MULTI_MS ? multi + 1 : 1;
    lastKill = now;
    spree++;
    // A multi-kill outranks a spree reached on the same kill.
    const m = MULTI[Math.min(multi, 5)], s = SPREE[spree];
    const pick = m || s;
    if (!pick) return null;
    call(pick[0], pick[1], m ? Math.min(multi, 5) - 1 : 2);
    return { id: pick[0], text: pick[1] };
  },
  reset() { multi = 0; spree = 0; lastKill = -1e9; },
  // Warm the voice list and look for recordings, so the first call is not late.
  prime() { try { globalThis.speechSynthesis?.getVoices(); } catch { /* no speech */ } for (const [id] of [...Object.values(MULTI), ...Object.values(SPREE)]) recording(id); },
  get state() { return { multi, spree }; },
};
