// All audio is synthesised with WebAudio: no asset files.
//   playFx(ev)          a gameplay 'fx' event from the client ({ t, vol, pan?, ... }); unknown types are ignored
//   sound.play(name)    a named cue: 'click' | 'confirm' | 'death' | 'respawn' | 'hurt' | 'hitmark' | 'deny' | any fx name
//   sound.unlock()      call from a user gesture (browsers start audio suspended)
// Chain: voices -> master gain (settings 'volume') -> compressor/limiter -> output. Voices are capped and each event
// type is rate limited, so a pile-up of twenty simultaneous events stays clean.
import { settings } from './settings.js';

const MAX_VOICES = 22;
const HARD_VOICES = 30;

let ctx = null, master = null, bus = null, noiseBuf = null;
let voices = 0;
const lastAt = new Map();

function ensure() {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return null; }
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -16;
  limiter.knee.value = 10;
  limiter.ratio.value = 14;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.16;
  master = ctx.createGain();
  master.gain.value = curve(settings.get('volume'));
  bus = ctx.createGain();
  bus.gain.value = 0.8;
  bus.connect(master).connect(limiter).connect(ctx.destination);

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return ctx;
}

// Perceptual volume: the slider's midpoint should sound like half.
const curve = (v) => Math.pow(Math.min(1, Math.max(0, Number(v) || 0)), 1.7);

settings.on('volume', (v) => {
  if (ctx) master.gain.setTargetAtTime(curve(v), ctx.currentTime, 0.02);
});

const rand = (a, b) => a + Math.random() * (b - a);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// ---- building blocks -----------------------------------------------------------------------------------

// Every voice ends in one of these: an envelope gain that counts itself in and out of the voice cap.
function envelope(out, t, { vol, attack = 0.002, dur }) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
  g.connect(out);
  return g;
}

function track(node, stopAt) {
  voices++;
  node.onended = () => { voices--; };
  node.stop(stopAt);
}

function tone(out, { type = 'sine', f0, f1 = f0, dur, vol, attack, at = 0, bend = dur }) {
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(1, f0), t);
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + bend);
  osc.connect(envelope(out, t, { vol, attack, dur }));
  osc.start(t);
  track(osc, t + (attack || 0.002) + dur + 0.03);
}

function noise(out, { filter = 'bandpass', f0, f1 = f0, q = 1, dur, vol, attack, at = 0 }) {
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const biq = ctx.createBiquadFilter();
  biq.type = filter;
  biq.Q.value = q;
  biq.frequency.setValueAtTime(Math.max(10, f0), t);
  if (f1 !== f0) biq.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
  src.connect(biq).connect(envelope(out, t, { vol, attack, dur }));
  src.start(t, Math.random() * 1.5);
  track(src, t + (attack || 0.002) + dur + 0.03);
}

// Struck metal: a handful of inharmonic partials, the high ones dying first, plus a noise transient.
const BAR = [1, 2.76, 5.4, 8.93];
const PLATE = [1, 1.59, 2.14, 2.65, 3.6];
function metal(out, { f, vol, dur, ratios = BAR, strike = 0.6, at = 0 }) {
  ratios.forEach((r, i) => {
    const pf = f * r * rand(0.992, 1.008);
    if (pf > 15000) return;
    tone(out, { f0: pf, dur: dur / (1 + i * 0.85), vol: vol / (1 + i * 0.75), at });
  });
  if (strike > 0) noise(out, { filter: 'highpass', f0: Math.min(9000, f * 3.2), dur: 0.022, vol: vol * strike, at });
}

// An output node for one cue: its own level and, when the event carries one, a stereo position.
function cue(vol, pan) {
  const g = ctx.createGain();
  g.gain.value = vol;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p).connect(bus);
  } else g.connect(bus);
  // Nothing references the node once its voices end, so it is collected with them.
  return g;
}

// ---- the sounds ----------------------------------------------------------------------------------------

const SOUNDS = {
  // Blade on blade / metal on metal. `f` is the impulse (about 5..60): harder hits are louder, lower and ring longer.
  clang(o, ev) {
    const n = clamp01(((ev.f ?? 20) - 5) / 55);
    const base = rand(0.92, 1.08) * (1150 - 620 * n);
    metal(o, { f: base, vol: 0.2 + 0.5 * n, dur: 0.14 + 0.42 * n, ratios: n > 0.5 ? PLATE : BAR });
    if (n > 0.45) tone(o, { f0: 150, f1: 70, dur: 0.1, vol: 0.35 * n });
  },
  // Damage landing: a short dead thud with a little grit.
  hit(o, ev) {
    const n = clamp01((ev.d ?? 12) / 40);
    tone(o, { f0: 190 - 50 * n, f1: 52, dur: 0.11 + 0.06 * n, vol: 0.55 + 0.3 * n });
    noise(o, { filter: 'lowpass', f0: 1800, f1: 300, dur: 0.06, vol: 0.4 });
    metal(o, { f: rand(520, 640), vol: 0.1, dur: 0.07, strike: 0 });
  },
  // Bolt gun: a snappy mechanical crack with a brief ring from the barrel.
  shot(o) {
    tone(o, { type: 'square', f0: rand(880, 980), f1: 150, dur: 0.07, vol: 0.34 });
    noise(o, { filter: 'highpass', f0: 2600, dur: 0.045, vol: 0.5 });
    tone(o, { f0: 120, f1: 60, dur: 0.07, vol: 0.4 });
    metal(o, { f: rand(1700, 1900), vol: 0.07, dur: 0.12, strike: 0 });
  },
  // Railgun: a hard crack, a falling whine and a sub thump.
  rail(o) {
    noise(o, { filter: 'highpass', f0: 5200, dur: 0.05, vol: 0.75 });
    tone(o, { type: 'sawtooth', f0: 3000, f1: 90, dur: 0.34, bend: 0.26, vol: 0.3 });
    tone(o, { f0: 95, f1: 38, dur: 0.3, vol: 0.75 });
    noise(o, { f0: 6400, f1: 700, q: 5, dur: 0.42, vol: 0.3, at: 0.02 });
    metal(o, { f: 2350, vol: 0.06, dur: 0.5, strike: 0, at: 0.03 });
  },
  // Heavy launcher: a hollow thump.
  launch(o) {
    tone(o, { f0: 170, f1: 55, dur: 0.16, vol: 0.7 });
    noise(o, { filter: 'lowpass', f0: 900, f1: 200, dur: 0.14, vol: 0.5 });
  },
  // Explosion. `r` is the blast radius in metres.
  boom(o, ev) {
    const n = clamp01((ev.r ?? 3) / 6);
    const dur = 0.45 + 0.5 * n;
    noise(o, { filter: 'lowpass', f0: 2400, f1: 70, q: 0.7, dur, vol: 0.95 });
    tone(o, { f0: 82, f1: 26, dur: dur * 0.8, vol: 0.9 });
    noise(o, { filter: 'highpass', f0: 3000, dur: 0.06, vol: 0.45 });
    for (let i = 0; i < 3; i++) noise(o, { f0: rand(700, 2200), q: 3, dur: 0.05, vol: 0.2, at: rand(0.08, 0.3) });
  },
  // Crate / prop breaking apart: a crunch made of a few offset bursts and falling scrap.
  break(o) {
    for (let i = 0; i < 4; i++) noise(o, { f0: rand(450, 1900), q: 1.6, dur: rand(0.04, 0.09), vol: 0.5, at: i * rand(0.014, 0.03) });
    tone(o, { f0: 130, f1: 60, dur: 0.1, vol: 0.5 });
    metal(o, { f: rand(380, 520), vol: 0.14, dur: 0.16, ratios: PLATE, strike: 0.3, at: 0.03 });
    metal(o, { f: rand(820, 1100), vol: 0.07, dur: 0.1, strike: 0.3, at: rand(0.08, 0.14) });
  },
  // Dash: air tearing past.
  dash(o) {
    noise(o, { f0: 380, f1: 3200, q: 1.3, dur: 0.16, attack: 0.03, vol: 0.55 });
    noise(o, { f0: 2600, f1: 500, q: 1.1, dur: 0.2, attack: 0.02, vol: 0.3, at: 0.1 });
    tone(o, { f0: 240, f1: 90, dur: 0.14, vol: 0.2 });
  },
  // A spinning sword passing by: a soft, low whoosh. It repeats several times a second while a blade spins, so it is
  // quiet, dark (low-passed, no transient) and slightly varied each time so the repetition does not drone.
  swing(o) {
    const f = rand(260, 340);
    noise(o, { f0: f, f1: f * 1.9, q: 1.1, dur: 0.13, attack: 0.05, vol: 0.13 });
    noise(o, { filter: 'lowpass', f0: 420, f1: 220, dur: 0.12, attack: 0.04, vol: 0.07 });
  },
  spark(o) {
    noise(o, { filter: 'highpass', f0: 5000, dur: 0.025, vol: 0.3 });
    tone(o, { f0: rand(3200, 5200), dur: 0.035, vol: 0.1 });
  },
  // Any mech coming apart.
  kill(o) {
    noise(o, { filter: 'lowpass', f0: 1900, f1: 110, dur: 0.42, vol: 0.8 });
    tone(o, { f0: 105, f1: 34, dur: 0.34, vol: 0.75 });
    metal(o, { f: rand(300, 360), vol: 0.22, dur: 0.5, ratios: PLATE, strike: 0.5 });
    metal(o, { f: rand(640, 820), vol: 0.1, dur: 0.22, at: rand(0.1, 0.18) });
  },
  jump(o) { noise(o, { f0: 500, f1: 1400, q: 1.5, dur: 0.07, attack: 0.01, vol: 0.2 }); },
  land(o) { tone(o, { f0: 110, f1: 55, dur: 0.07, vol: 0.4 }); },
  // A shield or block taking a hit.
  block(o) {
    metal(o, { f: rand(250, 300), vol: 0.4, dur: 0.3, ratios: PLATE });
    tone(o, { f0: 90, f1: 60, dur: 0.1, vol: 0.4 });
  },
  zap(o) {
    tone(o, { type: 'sawtooth', f0: rand(1300, 1700), f1: 300, dur: 0.1, vol: 0.2 });
    noise(o, { f0: 4200, q: 6, dur: 0.09, vol: 0.3 });
  },
  charge(o) { tone(o, { type: 'triangle', f0: 220, f1: 880, dur: 0.22, attack: 0.1, vol: 0.14 }); },
  // A charge or a mine that comes to nothing.
  fizzle(o) {
    noise(o, { f0: 2400, f1: 600, q: 2, dur: 0.18, vol: 0.22 });
    tone(o, { type: 'triangle', f0: 520, f1: 180, dur: 0.16, vol: 0.1 });
  },
  // Thrown blade leaving the hand.
  throw(o) {
    noise(o, { f0: rand(1500, 1900), f1: 3800, q: 3, dur: 0.08, attack: 0.01, vol: 0.3 });
    metal(o, { f: rand(2600, 3000), vol: 0.05, dur: 0.08, strike: 0 });
  },
  // A projectile sticking into something.
  stick(o) {
    tone(o, { f0: 260, f1: 120, dur: 0.06, vol: 0.4 });
    metal(o, { f: rand(900, 1100), vol: 0.08, dur: 0.12, strike: 0.4 });
  },
  // A mine arming: two short beeps.
  arm(o) {
    tone(o, { type: 'square', f0: 1760, dur: 0.035, vol: 0.08 });
    tone(o, { type: 'square', f0: 1760, dur: 0.035, vol: 0.08, at: 0.09 });
  },
  // Ball body slamming down.
  slam(o) {
    noise(o, { f0: 300, f1: 1600, q: 1.2, dur: 0.12, attack: 0.02, vol: 0.35 });
    tone(o, { f0: 140, f1: 60, dur: 0.12, vol: 0.4, at: 0.05 });
  },
  // Thrusters and afterburners repeat every few ticks: a short low roar each time.
  thrust(o) { noise(o, { filter: 'lowpass', f0: 700, f1: 380, dur: 0.14, attack: 0.03, vol: 0.32 }); },
  // Brownout (own mech only, see main.js): the power dying, a falling hum that cuts out with a relay click.
  brownout(o) {
    tone(o, { type: 'sawtooth', f0: 220, f1: 55, dur: 0.42, bend: 0.38, attack: 0.01, vol: 0.16 });
    tone(o, { f0: 110, f1: 40, dur: 0.38, vol: 0.32 });
    noise(o, { filter: 'lowpass', f0: 1200, f1: 150, dur: 0.3, vol: 0.18 });
    tone(o, { type: 'square', f0: 900, f1: 600, dur: 0.02, vol: 0.08, at: 0.4 });
  },
  flameout(o) {
    noise(o, { filter: 'lowpass', f0: 900, f1: 120, dur: 0.3, vol: 0.4 });
    tone(o, { type: 'square', f0: 140, f1: 90, dur: 0.12, vol: 0.08, at: 0.05 });
  },
  pulse(o) {
    tone(o, { f0: 70, f1: 34, dur: 0.35, vol: 0.85 });
    noise(o, { f0: 200, f1: 2600, q: 0.9, dur: 0.26, attack: 0.01, vol: 0.5 });
    tone(o, { type: 'sawtooth', f0: 900, f1: 160, dur: 0.2, vol: 0.12 });
  },
  magnet(o) { tone(o, { type: 'sawtooth', f0: 110, f1: 118, dur: 0.16, attack: 0.04, vol: 0.09 }); },
  grappleFire(o) {
    noise(o, { f0: 1800, f1: 900, q: 4, dur: 0.12, vol: 0.22 });
    tone(o, { type: 'square', f0: 320, f1: 200, dur: 0.05, vol: 0.12 });
  },
  grappleHit(o) {
    metal(o, { f: rand(700, 800), vol: 0.22, dur: 0.18, strike: 0.6 });
    tone(o, { f0: 180, f1: 90, dur: 0.06, vol: 0.3 });
  },
  grappleOff(o) { tone(o, { type: 'triangle', f0: 640, f1: 300, dur: 0.07, vol: 0.12 }); },
  // Chain or ram snapping taut.
  yank(o) {
    metal(o, { f: rand(420, 480), vol: 0.2, dur: 0.12, ratios: PLATE, strike: 0.5 });
    noise(o, { filter: 'highpass', f0: 3000, dur: 0.04, vol: 0.2 });
  },
  ram(o) {
    noise(o, { f0: 260, f1: 1400, q: 1.1, dur: 0.14, attack: 0.02, vol: 0.45 });
    tone(o, { f0: 120, f1: 70, dur: 0.12, vol: 0.4 });
  },
  // A dry mechanical tick.
  tick(o) { noise(o, { f0: 1800, q: 2, dur: 0.03, vol: 0.14 }); },

  // ---- cues that are about the local player or the interface ----
  // Kill confirmed: two struck notes, a fifth apart, rising.
  confirm(o) {
    metal(o, { f: 784, vol: 0.34, dur: 0.16, strike: 0.25 });
    metal(o, { f: 1175, vol: 0.4, dur: 0.42, strike: 0.25, at: 0.085 });
    tone(o, { f0: 392, dur: 0.2, vol: 0.14, at: 0.085 });
  },
  // Own death: the machine losing power.
  death(o) {
    noise(o, { filter: 'lowpass', f0: 2600, f1: 90, dur: 0.55, vol: 0.85 });
    tone(o, { type: 'sawtooth', f0: 330, f1: 32, dur: 0.9, bend: 0.8, vol: 0.3 });
    tone(o, { f0: 120, f1: 28, dur: 0.6, vol: 0.8 });
    metal(o, { f: 210, vol: 0.2, dur: 0.8, ratios: PLATE, strike: 0.4, at: 0.05 });
  },
  respawn(o) {
    tone(o, { type: 'triangle', f0: 196, f1: 784, dur: 0.3, bend: 0.22, attack: 0.03, vol: 0.24 });
    noise(o, { f0: 900, f1: 5200, q: 2.5, dur: 0.26, attack: 0.08, vol: 0.14 });
    metal(o, { f: 1568, vol: 0.14, dur: 0.4, strike: 0, at: 0.2 });
  },
  hurt(o, ev) {
    const n = clamp01((ev.amount ?? 10) / 40);
    tone(o, { f0: 150, f1: 46, dur: 0.12, vol: 0.5 + 0.4 * n });
    noise(o, { filter: 'lowpass', f0: 900, dur: 0.07, vol: 0.4 });
  },
  hitmark(o) { tone(o, { type: 'triangle', f0: 1500, f1: 1250, dur: 0.035, vol: 0.16 }); },
  click(o) {
    tone(o, { type: 'square', f0: 1250, f1: 900, dur: 0.018, vol: 0.09 });
    noise(o, { filter: 'highpass', f0: 4200, dur: 0.012, vol: 0.12 });
  },
  deny(o) { tone(o, { type: 'square', f0: 170, f1: 140, dur: 0.09, vol: 0.12 }); },
};

// Other names the game may use for the same sounds.
const ALIAS = {
  railgun: 'rail', beam: 'rail', laser: 'zap', shock: 'zap', arc: 'zap',
  explode: 'boom', explosion: 'boom', blast: 'boom',
  thud: 'hit', impact: 'hit', bump: 'land',
  whoosh: 'dash', boost: 'dash', blink: 'dash', slamLand: 'land',
  slash: 'swing', stab: 'swing',
  shatter: 'break', crack: 'break',
  ricochet: 'spark', sparks: 'spark',
  shield: 'block', parry: 'block', deflect: 'block',
  fire: 'shot', bolt: 'shot',
  rocket: 'launch', missile: 'launch', grenade: 'launch', mortar: 'launch', mine: 'launch',
  burn: 'thrust', afterburner: 'thrust', brace: 'block', mineArm: 'arm',
};
// How 'shot' events pick a voice from their weapon field (`w`).
const SHOT_BY_WEAPON = {
  rail: 'rail', railgun: 'rail', laser: 'zap', beam: 'rail', rocket: 'launch', launcher: 'launch', grenade: 'launch', missile: 'launch',
  mortar: 'launch', mine: 'launch', sticky: 'launch', shuriken: 'throw',
};

// Minimum milliseconds between two sounds of one type. Thrust and magnet repeat every few ticks while held.
const GAP = {
  swing: 90, spark: 45, clang: 40, hit: 35, tick: 120, hitmark: 40, click: 25, jump: 80, land: 80, charge: 200,
  thrust: 90, magnet: 120, arm: 150, stick: 50, brownout: 1000,
};
const DEFAULT_GAP = 28;
// The sword emits 'swing' every 9 ticks (150 ms) while spinning fast. Per mech it plays at most every 300 ms, and
// the global 'swing' gap above keeps a crowd of spinning blades from stacking up.
const PER_PID_GAP = { swing: 300 };

function play(name, ev = {}, vol = 1) {
  if (!Object.hasOwn(SOUNDS, name)) return;
  if (!ensure() || ctx.state !== 'running') return;
  if (vol < 0.02 || settings.get('volume') <= 0) return;
  // Above the soft cap only loud sounds get through; above the hard cap nothing does.
  if (voices >= HARD_VOICES || (voices >= MAX_VOICES && vol < 0.5)) return;
  const now = performance.now();
  if (now - (lastAt.get(name) || 0) < (GAP[name] ?? DEFAULT_GAP)) return;
  const perPid = PER_PID_GAP[name] && ev.pid != null ? `${name}:${ev.pid}` : null;
  if (perPid && now - (lastAt.get(perPid) || 0) < PER_PID_GAP[name]) return;
  lastAt.set(name, now);
  if (perPid) lastAt.set(perPid, now);
  try { SOUNDS[name](cue(Math.min(1, vol), ev.pan), ev); } catch { /* a failed voice is not worth an error */ }
}

export function playFx(ev) {
  if (!ev || typeof ev.t !== 'string') return;
  let name = ALIAS[ev.t] || ev.t;
  if (name === 'shot' && typeof ev.w === 'string') name = SHOT_BY_WEAPON[ev.w] || 'shot';
  // Event types without a voice (new parts add them freely) stay silent.
  if (!Object.hasOwn(SOUNDS, name)) return;
  play(name, ev, clamp01(ev.vol ?? 1));
}

export const sound = {
  play: (name, ev, vol) => play(name, ev, vol),
  playFx,
  // Browsers only start audio from a user gesture.
  unlock() {
    if (!ensure()) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  },
  get voices() { return voices; },
  names: () => Object.keys(SOUNDS),
};

// Any first key or pointer press starts the audio clock, wherever it lands.
if (typeof window !== 'undefined') {
  const unlock = () => sound.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}
