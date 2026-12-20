// All audio is synthesised with WebAudio: no asset files.
//   playFx(ev)          a gameplay 'fx' event from the client ({ t, vol, pan?, muffle?, mine?, ... }); unknown types
//                       are ignored. vol may go above 1 (your own gun); muffle 0..1 darkens it with distance; mine
//                       gives your own sounds their own rate limits, so a crowd firing never swallows your shot.
//   sound.play(name)    a named cue: 'click' | 'confirm' | 'death' | 'respawn' | 'hurt' | 'hitmark' | 'deny' | any fx name
//   sound.sustain(key, name, vol, pan, k)   a sound that lasts ('beam' | 'charging'): call it every frame while it does
//   sound.hold(bed, key, vol, pan, a, b, ms)   one source's share of a bed: a continuous sound that is ONE shared
//                       voice however many things feed it ('fire' | 'jet' | 'machine' | 'drive', see BEDS). Call it
//                       again while the source lasts; a share nobody has renewed for `ms` drops out.
//   sound.unlock()      call from a user gesture (browsers start audio suspended)
// Chain: voices -> bus -> duck -> field -> tone shelves -> master gain (settings 'volume') -> compressor/limiter ->
// output, with a send from each cue into one shared room (a synthesised impulse response: a big steel hall) that
// returns to the bus. Big sounds and far-off ones are wetter, so distance reads as space. Voices are capped and each
// event type is rate limited, so a pile-up of twenty simultaneous events stays clean.
// The world (everything on `bus`) can be ducked for a moment (duckWorld: your kill confirm lands on top of it) and
// dropped away (the field: a low-pass that closes and a gain that sinks when you die, opened again on respawn). A
// few personal cues (FRONT) go round both on `front`, so they stay clear.
import { settings } from './settings.js';
import { createLimiter } from './limiter.js';

const MAX_VOICES = 22;
const HARD_VOICES = 30;
const MINE_VOICES = HARD_VOICES + 26;   // your own cues (the kill confirm and its blast together are ~50 voices)

// Your kill (the 'confirm' cue): how hard the world ducks under it, and the streak it stops growing at.
const KILL_DUCK = 0.4;           // world gain at the bottom of the duck
const KILL_DUCK_HOLD = 0.09;     // s held there
const KILL_DUCK_RELEASE = 0.12;  // s time constant back to full (about 0.35 s to recover)
const KILL_TONE = 1047;          // Hz: the signature's root (C6, then the fifth above); a semitone up per streak step
const KILL_STEPS = 6;            // streak at which the confirm stops growing
// Your death: the world drops away under a closing low-pass until you respawn (or FIELD_MAX_MS, to be safe).
const FIELD_DOWN_HZ = 420;
const FIELD_DOWN_GAIN = 0.5;
const FIELD_DOWN_S = 1.2;        // s for the low-pass to close
const FIELD_MAX_MS = 20000;
// Shield cues: at most this many pings (your blows on a field) and drains (blows on yours) in any window; inside a
// burst each is a little quieter (SHIELD_SOFTEN per recent one) and pitched a hair differently.
const SHIELD_PING = { max: 5, window: 400 };
const SHIELD_DRAIN = { max: 4, window: 400 };
const SHIELD_SOFTEN = 0.15;
const OTHER_SHIELD_GAIN = 0.55;  // other players' fields struck by a third party: quieter (and attenuated by distance)

let ctx = null, master = null, bus = null, front = null, duck = null, field = null, fieldLp = null, noiseBuf = null, room = null;
// End times (ctx seconds) of the voices still sounding. The cap counts these against the audio clock rather than
// counting up on start and down on 'ended': an ended event that never arrives (a burst on a busy page, a device
// change) would otherwise leave phantom voices that fill the cap for good and silence every effect after them.
const voiceEnds = [];
let liveCtx = null;
function voiceCount() {
  if (!liveCtx) return 0;
  const now = liveCtx.currentTime;
  let n = 0;
  for (let i = 0; i < voiceEnds.length; i++) if (voiceEnds[i] > now) voiceEnds[n++] = voiceEnds[i];
  voiceEnds.length = n;
  return n;
}
let fieldIsDown = false, fieldTimer = 0;
const lastAt = new Map();

function ensure() {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return null; }
  liveCtx = ctx;
  // A context the system pauses mid-game (a headset unplugged, a call, the OS taking the device) is asked back
  // straight away; if the browser wants a gesture first, the next key or click does it.
  ctx.onstatechange = () => {
    if (ctx === liveCtx && (ctx.state === 'suspended' || ctx.state === 'interrupted')) ctx.resume().catch(() => {});
  };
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
  front = ctx.createGain();
  front.gain.value = 0.8;
  duck = ctx.createGain();
  field = ctx.createGain();
  fieldLp = ctx.createBiquadFilter(); fieldLp.type = 'lowpass'; fieldLp.frequency.value = 20000; fieldLp.Q.value = 0.5;
  // Overall tone: more weight at the bottom, less glare at the top.
  const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 160; low.gain.value = 4;
  const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 4200; high.gain.value = -6;
  bus.connect(duck).connect(field).connect(fieldLp).connect(low);
  front.connect(low);
  low.connect(high).connect(master).connect(limiter).connect(ctx.destination);
  // The room: a stereo tail of decaying noise, darker as it goes (each sample leans on the one before), with a
  // little pre-delay so the dry hit stays clear. Its return is low-cut, so booms do not turn to mud.
  try {
    const len = Math.round(ctx.sampleRate * 2.2), ir = ctx.createBuffer(2, len, ctx.sampleRate), pre = Math.round(ctx.sampleRate * 0.012);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / ctx.sampleRate, k = Math.min(0.92, 0.25 + t * 0.4);
        lp = lp * k + (Math.random() * 2 - 1) * (1 - k);
        d[i] = lp * Math.exp(-t * 3.1) * 2.2;
      }
    }
    room = ctx.createGain(); room.gain.value = 1;
    const conv = ctx.createConvolver(); conv.buffer = ir;
    const cut = ctx.createBiquadFilter(); cut.type = 'highpass'; cut.frequency.value = 180;
    const ret = ctx.createGain(); ret.gain.value = 0.55;
    room.connect(conv).connect(cut).connect(ret).connect(bus);
  } catch { room = null; }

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
const clampPan = (p) => Math.max(-1, Math.min(1, Number(p) || 0));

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
  node.stop(stopAt);
  if (ctx === liveCtx) voiceEnds.push(stopAt);
}

// A voice placed somewhere of its own in the stereo field (p, -1..1), inside a cue that may be panned too.
function place(out, p) {
  if (!p || !ctx.createStereoPanner) return out;
  const sp = ctx.createStereoPanner();
  sp.pan.value = Math.max(-1, Math.min(1, p));
  sp.connect(out);
  return sp;
}

// Grit: a soft-clipping stage in front of `out` (drive 1..10). Curves are built once per drive.
const CRUNCH_CURVES = new Map();
function crunch(out, drive = 4) {
  let curve = CRUNCH_CURVES.get(drive);
  if (!curve) {
    curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; curve[i] = Math.tanh(x * drive) / Math.tanh(drive); }
    CRUNCH_CURVES.set(drive, curve);
  }
  const ws = ctx.createWaveShaper();
  ws.curve = curve; ws.oversample = '2x';
  const g = ctx.createGain(); g.gain.value = 0.7;
  ws.connect(g).connect(out);
  return ws;
}

function tone(out, { type = 'sine', f0, f1 = f0, dur, vol, attack, at = 0, bend = dur, p = 0, detune = 0 }) {
  out = place(out, p);
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  osc.type = type;
  if (detune) osc.detune.value = detune;
  osc.frequency.setValueAtTime(Math.max(1, f0), t);
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + bend);
  osc.connect(envelope(out, t, { vol, attack, dur }));
  osc.start(t);
  track(osc, t + (attack || 0.002) + dur + 0.03);
}

function noise(out, { filter = 'bandpass', f0, f1 = f0, q = 1, dur, vol, attack, at = 0, p = 0 }) {
  out = place(out, p);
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
function metal(out, { f, vol, dur, ratios = BAR, strike = 0.6, at = 0, p = 0 }) {
  ratios.forEach((r, i) => {
    const pf = f * r * rand(0.992, 1.008);
    if (pf > 15000) return;
    tone(out, { f0: pf, dur: dur / (1 + i * 0.85), vol: vol / (1 + i * 0.75), at, p });
  });
  if (strike > 0) noise(out, { f0: Math.min(3200, f * 3.2), q: 1, dur: 0.022, vol: vol * strike, at, p });
}

// An output node for one cue: its own level, a stereo position when the event carries one, a low-pass when it
// is far off (muffle 0..1), so distant fighting sounds distant and not merely quieter, and a send into the room
// (wet 0..1).
// `dest`: bus (the world) or front (round the duck and the field).
function cue(vol, pan, muffle = 0, wet = 0, dest = bus) {
  const g = ctx.createGain();
  g.gain.value = vol;
  let out = dest;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(out); out = p;
  }
  if (muffle > 0.05) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 16000 * Math.pow(900 / 16000, clamp01(muffle));
    lp.Q.value = 0.5;
    lp.connect(out); out = lp;
  }
  g.connect(out);
  if (room && wet > 0.01) { const s = ctx.createGain(); s.gain.value = Math.min(1, wet); g.connect(s).connect(room); }
  // Nothing references the node once its voices end, so it is collected with them.
  return g;
}

// The world dips to `depth` in a few milliseconds, holds, and comes back (time constant `release`, s).
function duckWorld(depth, hold, release) {
  const g = duck.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t);
  g.setValueAtTime(Math.max(0.0001, Math.min(1, g.value)), t);
  g.linearRampToValueAtTime(depth, t + 0.012);
  g.setTargetAtTime(1, t + 0.012 + hold, release);
}

// You died: the world sinks and goes dark under a closing low-pass (your own cues stay on top), until respawn.
function fieldDown() {
  const t = ctx.currentTime, f = fieldLp.frequency;
  f.cancelScheduledValues(t);
  f.setValueAtTime(Math.max(FIELD_DOWN_HZ, f.value), t);
  f.exponentialRampToValueAtTime(FIELD_DOWN_HZ, t + FIELD_DOWN_S);
  field.gain.cancelScheduledValues(t);
  field.gain.setTargetAtTime(FIELD_DOWN_GAIN, t, FIELD_DOWN_S / 3);
  fieldIsDown = true;
  clearTimeout(fieldTimer);
  fieldTimer = setTimeout(fieldUp, FIELD_MAX_MS);
}
function fieldUp() {
  clearTimeout(fieldTimer);
  if (!fieldIsDown || !ctx) return;
  const t = ctx.currentTime, f = fieldLp.frequency;
  f.cancelScheduledValues(t);
  f.setValueAtTime(Math.max(FIELD_DOWN_HZ, f.value), t);
  f.exponentialRampToValueAtTime(20000, t + 0.35);
  field.gain.cancelScheduledValues(t);
  field.gain.setTargetAtTime(1, t, 0.1);
  fieldIsDown = false;
}

// ---- the sounds ----------------------------------------------------------------------------------------

// What kind of energy did it (sim.js elem): a layer laid over a hit or your hurt. `n` 0..1 with the damage, `k` the level.
function element(o, e, n, k) {
  if (e === 'fire') {
    // A wash of flame over the blow: a breath that swells and falls, no pops (the fire bed crackles: BEDS.fire).
    noise(o, { filter: 'lowpass', f0: 2200, f1: 500, dur: 0.3, attack: 0.06, vol: 0.26 * k });
    noise(o, { f0: rand(2600, 3600), f1: 1800, q: 0.7, dur: 0.22, attack: 0.05, vol: 0.07 * k });
  } else if (e === 'shock') {
    tone(crunch(o, 6), { type: 'sawtooth', f0: 62, f1: 58, dur: 0.14 + 0.06 * n, vol: 0.22 * k });
    tone(o, { type: 'square', f0: 93, f1: 88, dur: 0.12, vol: 0.07 * k, detune: 12 });
    for (let i = 0; i < 4; i++) noise(o, { filter: 'highpass', f0: rand(3000, 5200), dur: 0.009, vol: rand(0.18, 0.3) * k, at: rand(0, 0.15) });
  } else if (e === 'plasma') {
    noise(o, { f0: 4200, f1: 1900, q: 1.5, dur: 0.16, vol: 0.22 * k });
    tone(o, { f0: 1700, f1: 420, dur: 0.09, vol: 0.12 * k });
  }
}

const SOUNDS = {
  // Blade on blade / metal on metal. `f` is the impulse (about 5..60): harder hits are louder, lower and ring longer.
  clang(o, ev) {
    const n = clamp01(((ev.f ?? 20) - 5) / 55);
    const base = rand(0.92, 1.08) * (640 - 330 * n);
    metal(o, { f: base, vol: 0.22 + 0.45 * n, dur: 0.16 + 0.45 * n, ratios: n > 0.5 ? PLATE : BAR, strike: 0.35 });
    tone(o, { f0: 170 - 60 * n, f1: 60, dur: 0.09 + 0.08 * n, vol: 0.3 + 0.45 * n });
    noise(o, { filter: 'lowpass', f0: 1400, f1: 300, dur: 0.05, vol: 0.25 + 0.2 * n });
  },
  // Damage landing: a short dead thud with a little grit.
  hit(o, ev) {
    const n = clamp01((ev.d ?? 12) / 40);
    tone(o, { f0: 150 - 40 * n, f1: 44, dur: 0.12 + 0.08 * n, vol: 0.6 + 0.3 * n });
    noise(o, { filter: 'lowpass', f0: 1300, f1: 220, dur: 0.07, vol: 0.45 });
    if (ev.e) element(o, ev.e, n, 0.6);
    else metal(o, { f: rand(300, 380), vol: 0.08, dur: 0.08, strike: 0 });
  },
  // Bolt gun: a snappy mechanical crack with a brief ring from the barrel.
  shot(o) {
    // Pistol: a dry, chesty pop with a short crack on top.
    tone(o, { f0: 210, f1: 52, dur: 0.09, vol: 0.8 });
    noise(o, { filter: 'lowpass', f0: 3200, f1: 500, dur: 0.07, vol: 0.6 });
    noise(o, { f0: 1700, q: 1.2, dur: 0.03, vol: 0.4 });
    noise(o, { filter: 'lowpass', f0: 700, f1: 200, dur: 0.18, attack: 0.02, vol: 0.14, at: 0.03 });
  },
  // SMG / minigun / Vulcan: shorter and tighter, made to repeat.
  shotLight(o) {
    tone(o, { f0: rand(170, 200), f1: 60, dur: 0.055, vol: 0.6 });
    noise(o, { filter: 'lowpass', f0: 2600, f1: 600, dur: 0.045, vol: 0.5 });
    noise(o, { f0: rand(1300, 1600), q: 1.5, dur: 0.02, vol: 0.25 });
  },
  // A flamethrower lighting: the valve knocks open and the jet catches with a whoomph. Once per pull of the trigger
  // (playFx: FLAME_GUNS); the stream itself is the fire bed (BEDS.fire), fed by its puffs (scene.js soundscape).
  flameOn(o) {
    noise(o, { f0: 1500, q: 2, dur: 0.02, vol: 0.25 });
    noise(o, { filter: 'lowpass', f0: 420, f1: 1700, dur: 0.26, attack: 0.07, vol: 0.5 });
    noise(o, { f0: 2400, f1: 3400, q: 0.6, dur: 0.3, attack: 0.1, vol: 0.12 });
    tone(o, { f0: 78, f1: 52, dur: 0.3, attack: 0.05, vol: 0.3 });
  },
  // A rocket motor lighting (the Meteor Blade): a crack, then the burn catching hard.
  ignite(o) {
    noise(o, { filter: 'highpass', f0: 2800, dur: 0.03, vol: 0.5 });
    noise(o, { filter: 'lowpass', f0: 600, f1: 2400, dur: 0.22, attack: 0.03, vol: 0.6 });
    tone(crunch(o, 3), { f0: 110, f1: 60, dur: 0.3, attack: 0.02, vol: 0.5 });
  },
  // Fire on your own hull (the burn's pulses, a flame's wash): a searing hiss that swells and dies, never a blow.
  sear(o, ev) {
    const n = clamp01((ev.amount ?? 4) / 14);
    noise(o, { f0: rand(3200, 4200), f1: 2000, q: 0.7, dur: 0.3 + 0.1 * n, attack: 0.08, vol: 0.16 + 0.12 * n });
    noise(o, { filter: 'lowpass', f0: 900, f1: 300, dur: 0.3, attack: 0.08, vol: 0.2 + 0.1 * n });
    tone(o, { f0: 74, f1: 50, dur: 0.24, attack: 0.06, vol: 0.2 + 0.15 * n });
  },
  // Your fire landing on someone (flame puffs, a burn's pulses): a soft sizzle, swelling in and out so a stream of
  // them runs together. No pitch, no click.
  hitFire(o, ev) {
    const n = clamp01((ev.amount ?? 3) / 12);
    noise(o, { f0: rand(4200, 5600), f1: 3000, q: 0.8, dur: 0.26, attack: 0.09, vol: 0.13 + 0.1 * n });
    noise(o, { filter: 'highpass', f0: 6500, dur: 0.2, attack: 0.08, vol: 0.05 + 0.04 * n });
  },
  // A steam vent letting go (props.js steamVent, `dur` s): the valve knocks, a hard jet of steam screams up the
  // column and sags as the pressure falls.
  steam(o, ev) {
    const dur = Math.max(0.4, ev.dur ?? 1.1);
    metal(o, { f: rand(130, 160), vol: 0.14, dur: 0.2, ratios: PLATE, strike: 0.5 });
    noise(o, { f0: 1400, q: 0.8, dur: 0.07, vol: 0.5 });
    noise(o, { f0: 3400, f1: 1700, q: 0.6, dur, attack: 0.05, vol: 0.5 });
    noise(o, { filter: 'highpass', f0: 5200, f1: 3200, dur: dur * 0.8, attack: 0.04, vol: 0.22 });
    noise(o, { filter: 'lowpass', f0: 1000, f1: 260, dur: dur * 1.2, attack: 0.06, vol: 0.3 });
  },
  // A gatling's barrels starting to turn: a whirr winding up.
  spinUp(o) {
    tone(o, { type: 'sawtooth', f0: 60, f1: 260, dur: 0.4, bend: 0.36, attack: 0.03, vol: 0.09 });
    tone(o, { type: 'triangle', f0: 120, f1: 520, dur: 0.4, bend: 0.36, attack: 0.03, vol: 0.1 });
    noise(o, { f0: 700, f1: 2600, q: 3, dur: 0.38, attack: 0.1, vol: 0.08 });
  },
  // A walker's foot coming down: a short servo sigh and the pad on the deck.
  step(o) {
    tone(o, { f0: rand(92, 110), f1: 52, dur: 0.05, vol: 0.3 });
    noise(o, { filter: 'lowpass', f0: 900, f1: 300, dur: 0.035, vol: 0.2 });
    noise(o, { f0: rand(1700, 2300), q: 4, dur: 0.05, attack: 0.02, vol: 0.05, at: 0.03 });
  },
  // Something loose striking something (scene.js soundscape: a crate landing, the wrecking ball, a tyre bouncing).
  // `f` 0..1 how hard, `m` what it is made of: 'wood' | 'rubber' | 'stone' | anything else is metal.
  thud(o, ev) {
    const n = clamp01(ev.f ?? 0.4), big = clamp01(ev.s ?? 0);
    if (ev.m === 'wood') {
      tone(o, { f0: rand(150, 190) - 50 * big, f1: 70, dur: 0.06 + 0.04 * n, vol: 0.4 + 0.4 * n });
      noise(o, { f0: rand(650, 950), q: 3, dur: 0.035, vol: 0.3 + 0.3 * n });
      noise(o, { f0: rand(1800, 2600), q: 5, dur: 0.012, vol: 0.14 * n, at: rand(0.01, 0.03) });
    } else if (ev.m === 'rubber') {
      tone(o, { f0: rand(120, 140), f1: 58, dur: 0.11 + 0.05 * n, vol: 0.45 + 0.35 * n });
      noise(o, { filter: 'lowpass', f0: 500, f1: 180, dur: 0.07, vol: 0.2 });
    } else if (ev.m === 'stone') {
      tone(o, { f0: 105, f1: 46, dur: 0.1 + 0.06 * n, vol: 0.5 + 0.4 * n });
      noise(o, { filter: 'lowpass', f0: 1500, f1: 300, dur: 0.06, vol: 0.35 + 0.2 * n });
    } else {
      tone(o, { f0: 130 - 50 * big, f1: 50, dur: 0.08 + 0.1 * n, vol: 0.4 + 0.4 * n });
      metal(o, { f: rand(420, 560) * (1 - 0.55 * big), vol: 0.08 + 0.2 * n, dur: 0.12 + 0.4 * n * (0.5 + big), ratios: big > 0.5 ? PLATE : BAR, strike: 0.5 });
    }
  },
  // The Drift's sector wall hauled up out of the way: locks let go, a long grind of steel on steel, a far boom as it
  // seats in the roof.
  gate(o) {
    metal(o, { f: rand(150, 180), vol: 0.3, dur: 0.3, ratios: PLATE, strike: 0.8 });
    noise(o, { filter: 'lowpass', f0: 240, f1: 520, q: 0.8, dur: 1.9, attack: 0.25, vol: 0.5, at: 0.1 });
    noise(o, { f0: 1700, f1: 2600, q: 3, dur: 1.7, attack: 0.3, vol: 0.07, at: 0.15 });
    tone(o, { f0: 46, f1: 62, dur: 1.9, attack: 0.3, vol: 0.5, at: 0.1 });
    tone(o, { f0: 70, f1: 30, dur: 0.6, vol: 0.6, at: 1.95 });
    noise(o, { filter: 'lowpass', f0: 500, f1: 80, dur: 0.7, vol: 0.45, at: 1.95 });
  },
  // A hopper's gate dropping a crate: a latch and a chute rattle.
  hopper(o) {
    metal(o, { f: rand(260, 320), vol: 0.14, dur: 0.14, ratios: PLATE, strike: 0.6 });
    for (let i = 0; i < 3; i++) noise(o, { f0: rand(500, 1100), q: 2.5, dur: 0.03, vol: 0.2, at: 0.05 + i * rand(0.03, 0.05) });
  },
  // A mech dropping in somewhere near (yours is 'respawn'): a short spool-up and a clunk.
  spawnIn(o) {
    tone(o, { type: 'triangle', f0: 120, f1: 330, dur: 0.22, bend: 0.2, attack: 0.03, vol: 0.14 });
    noise(o, { f0: 700, f1: 3200, q: 2, dur: 0.2, attack: 0.08, vol: 0.07 });
    tone(o, { f0: 110, f1: 55, dur: 0.08, vol: 0.3, at: 0.2 });
  },
  // An emote said over a mech: a soft two-note blip.
  emote(o) {
    tone(o, { type: 'triangle', f0: 740, dur: 0.05, vol: 0.1 });
    tone(o, { type: 'triangle', f0: 988, dur: 0.08, vol: 0.1, at: 0.06 });
  },
  // A dry trigger: pulled on an empty magazine while it reloads, or with no charge to fire.
  dry(o) {
    noise(o, { f0: 2200, q: 3, dur: 0.014, vol: 0.3 });
    tone(o, { type: 'square', f0: 1300, f1: 800, dur: 0.012, vol: 0.05 });
  },
  // Shotguns: a wide blast with a long, low tail. `big` for the ultra ones.
  shotgun(o, ev) {
    const k = ev.big ? 1.35 : 1;
    tone(o, { f0: 130, f1: 34, dur: 0.2 * k, vol: 0.95 });
    noise(o, { filter: 'lowpass', f0: 2800, f1: 160, q: 0.7, dur: 0.24 * k, vol: 0.9 });
    noise(o, { f0: 1100, q: 0.8, dur: 0.05, vol: 0.5 });
    noise(o, { filter: 'lowpass', f0: 500, f1: 120, dur: 0.4 * k, attack: 0.03, vol: 0.25, at: 0.05 });
  },
  // Heavy: a slow, hard knock.
  heavyShot(o) {
    tone(o, { f0: 150, f1: 38, dur: 0.18, vol: 0.95 });
    tone(o, { type: 'triangle', f0: 320, f1: 90, dur: 0.07, vol: 0.3 });
    noise(o, { filter: 'lowpass', f0: 2200, f1: 240, dur: 0.14, vol: 0.7 });
    noise(o, { filter: 'lowpass', f0: 600, f1: 140, dur: 0.3, attack: 0.03, vol: 0.2, at: 0.05 });
  },
  // Cannon / Howitzer: a gun you feel. A sub drop, a wall of low noise, and the barrel ringing after.
  cannon(o) {
    tone(o, { f0: 105, f1: 24, dur: 0.5, vol: 1 });
    tone(o, { f0: 58, f1: 30, dur: 0.6, vol: 0.7 });
    noise(o, { filter: 'lowpass', f0: 1900, f1: 90, q: 0.7, dur: 0.45, vol: 0.95 });
    noise(o, { f0: 900, q: 0.8, dur: 0.06, vol: 0.5 });
    metal(o, { f: rand(120, 150), vol: 0.16, dur: 0.7, ratios: PLATE, strike: 0, at: 0.04 });
    noise(o, { filter: 'lowpass', f0: 420, f1: 90, dur: 0.8, attack: 0.05, vol: 0.3, at: 0.08 });
  },
  // Railgun: a hard crack, a falling whine and a sub thump.
  rail(o) {
    // Sniper / anti-materiel: a hard supersonic crack, a body under it, and a long tail rolling away.
    noise(o, { f0: 2400, q: 0.9, dur: 0.045, vol: 0.85 });
    tone(o, { f0: 170, f1: 36, dur: 0.26, vol: 0.9 });
    tone(o, { type: 'sawtooth', f0: 900, f1: 70, dur: 0.22, bend: 0.16, vol: 0.2 });
    noise(o, { filter: 'lowpass', f0: 2600, f1: 200, q: 0.8, dur: 0.3, vol: 0.55 });
    noise(o, { filter: 'lowpass', f0: 800, f1: 150, dur: 0.9, attack: 0.06, vol: 0.28, at: 0.06 });
  },
  // Railgun letting go: four slugs shoved out of a steel barrel. A flat hard crack, a deep chest thump with a sub punch
  // under it, the rails and frame ringing like struck plate, and a low rolling tail. Nothing electric.
  railBlast(o) {
    noise(o, { f0: 2200, q: 0.7, dur: 0.035, vol: 1 });
    noise(o, { f0: 750, q: 1, dur: 0.1, vol: 0.6 });
    tone(crunch(o, 2), { f0: 95, f1: 28, dur: 0.38, vol: 1 });
    tone(o, { f0: 46, f1: 24, dur: 0.8, vol: 1 });
    metal(o, { f: rand(170, 210), vol: 0.24, dur: 0.9, ratios: PLATE, strike: 0, at: 0.01 });
    metal(o, { f: rand(850, 1050), vol: 0.07, dur: 0.45, ratios: BAR, strike: 0, at: 0.02 });
    noise(o, { filter: 'lowpass', f0: 2400, f1: 140, q: 0.8, dur: 0.4, vol: 0.65 });
    noise(o, { filter: 'lowpass', f0: 600, f1: 80, dur: 1.1, attack: 0.05, vol: 0.35, at: 0.07 });
  },
  // A railgun slug slamming into a mech or the map: metal on metal, a dead heavy thud under it, grit.
  railSlam(o) {
    tone(o, { f0: 150, f1: 38, dur: 0.2, vol: 0.95 });
    noise(o, { filter: 'lowpass', f0: 2000, f1: 200, dur: 0.13, vol: 0.75 });
    noise(o, { f0: 1600, q: 1.5, dur: 0.03, vol: 0.5 });
    metal(o, { f: rand(250, 330), vol: 0.34, dur: 0.5, ratios: PLATE, strike: 0.35 });
    metal(o, { f: rand(1300, 1700), vol: 0.09, dur: 0.18, strike: 0 });
  },
  // Heavy launcher: a hollow thump.
  launch(o) {
    tone(o, { f0: 170, f1: 55, dur: 0.16, vol: 0.7 });
    noise(o, { filter: 'lowpass', f0: 900, f1: 200, dur: 0.14, vol: 0.5 });
  },
  // Explosion. `r` is the blast radius in metres.
  boom(o, ev) {
    // Explosion. `r` is the blast radius in metres: bigger ones are lower, longer and rumble on.
    const n = clamp01((ev.r ?? 3) / 7);
    const dur = 0.6 + 0.9 * n;
    noise(o, { f0: 1300, q: 0.7, dur: 0.05, vol: 0.7 });                                   // the crack
    tone(crunch(o, 3), { f0: 120 - 30 * n, f1: 22, dur: dur * 0.7, vol: 1 });               // the punch, driven into grit
    tone(o, { f0: 52, f1: 26, dur: dur, vol: 0.75 });                                       // the sub under it
    noise(o, { filter: 'lowpass', f0: 2600 - 800 * n, f1: 60, q: 0.7, dur, vol: 1 });       // the body
    noise(o, { filter: 'lowpass', f0: 380, f1: 70, dur: dur * 1.6, attack: 0.08, vol: 0.4, at: 0.1 });   // rumble rolling away
    for (let i = 0; i < 4; i++) noise(o, { f0: rand(300, 1100), q: 2, dur: rand(0.05, 0.1), vol: 0.22, at: rand(0.12, 0.2 + 0.5 * n) });   // debris
  },
  // Crate / prop breaking apart: a crunch made of a few offset bursts and falling scrap.
  break(o, ev) {
    if (ev?.m === 'wood') {   // boards splitting: dry cracks, a hollow knock, splinters
      for (let i = 0; i < 5; i++) noise(o, { f0: rand(700, 2600), q: 4, dur: rand(0.012, 0.04), vol: 0.5, at: i * rand(0.012, 0.035) });
      tone(o, { f0: rand(150, 190), f1: 70, dur: 0.09, vol: 0.5 });
      noise(o, { filter: 'lowpass', f0: 1600, f1: 300, dur: 0.12, vol: 0.3 });
      for (let i = 0; i < 3; i++) noise(o, { f0: rand(1800, 3400), q: 6, dur: 0.01, vol: 0.16, at: rand(0.1, 0.3) });
      return;
    }
    if (ev?.m === 'rubber') {   // a tyre bursting: a pop and the air going out of it
      tone(o, { f0: 190, f1: 60, dur: 0.12, vol: 0.7 });
      noise(o, { f0: 1100, q: 0.8, dur: 0.04, vol: 0.5 });
      noise(o, { f0: 3000, f1: 1200, q: 1, dur: 0.3, attack: 0.02, vol: 0.2 });
      return;
    }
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
  // Iaido: a bright "shing". A hard transient, a high band of air torn down through the filter in a blink, a thin
  // metallic ring left hanging, and a small thump of body under it.
  iaido(o) {
    noise(o, { f0: 1800, q: 1, dur: 0.012, vol: 0.4 });
    noise(o, { f0: rand(8800, 9800), f1: rand(1900, 2400), q: 1.1, dur: 0.17, attack: 0.002, vol: 0.55 });
    noise(o, { filter: 'highpass', f0: 6000, f1: 3500, dur: 0.1, attack: 0.002, vol: 0.2 });
    const f = rand(2300, 2600);
    metal(o, { f, vol: 0.1, dur: 0.55, ratios: [1, 2.76, 5.4], strike: 0, at: 0.025 });
    tone(o, { f0: f * 1.5, dur: 0.35, vol: 0.035, at: 0.03 });
    noise(o, { filter: 'lowpass', f0: 700, f1: 250, dur: 0.07, vol: 0.2 });
  },
  // Flash Cut: heavier and lower. The whoosh climbs as the mech is gone, then the blow lands: a deep shing falling
  // away, a plate-metal crack and a sub thump.
  flashCut(o) {
    noise(o, { f0: 600, f1: 4800, q: 1.2, dur: 0.08, attack: 0.01, vol: 0.4 });
    noise(o, { f0: 7000, f1: 1300, q: 1, dur: 0.24, attack: 0.002, vol: 0.5, at: 0.07 });
    metal(o, { f: rand(170, 200), vol: 0.26, dur: 0.5, ratios: PLATE, strike: 0.9, at: 0.07 });
    metal(o, { f: rand(1700, 1900), vol: 0.09, dur: 0.6, ratios: [1, 2.76, 5.4], strike: 0, at: 0.09 });
    tone(o, { f0: 150, f1: 46, dur: 0.26, vol: 0.4, at: 0.07 });
    noise(o, { filter: 'lowpass', f0: 900, f1: 200, dur: 0.14, vol: 0.3, at: 0.07 });
  },
  spark(o) {
    noise(o, { f0: rand(1800, 2600), q: 2, dur: 0.03, vol: 0.22 });
    tone(o, { f0: rand(700, 1100), f1: 400, dur: 0.04, vol: 0.08 });
  },
  // Any mech coming apart. A wide split-second snap, then the blast driven into grit (a punch, a sub that keeps
  // falling, a wall of noise), the hull tearing in a detuned falling scream and ringing as it goes, smaller charges
  // cooking off around it, each in its own place, scrap raining down left and right, and a rumble rolling off.
  kill(o) {
    const g = crunch(o, 3);
    noise(o, { filter: 'highpass', f0: 3000, dur: 0.04, vol: 0.7, p: -0.35 });
    noise(o, { filter: 'highpass', f0: 2400, dur: 0.05, vol: 0.6, p: 0.35, at: 0.006 });
    tone(g, { f0: 150, f1: 28, dur: 0.6, vol: 1 });
    tone(o, { f0: 55, f1: 24, dur: 1.1, vol: 0.8 });
    noise(g, { filter: 'lowpass', f0: 3200, f1: 70, q: 0.7, dur: 0.9, vol: 1 });
    tone(o, { type: 'sawtooth', f0: 300, f1: 38, dur: 0.5, bend: 0.45, vol: 0.15, detune: -14, p: -0.2 });
    tone(o, { type: 'sawtooth', f0: 300, f1: 38, dur: 0.5, bend: 0.45, vol: 0.15, detune: 14, p: 0.2 });
    metal(o, { f: rand(220, 280), vol: 0.32, dur: 1.1, ratios: PLATE, strike: 0.6 });
    metal(o, { f: rand(520, 700), vol: 0.14, dur: 0.5, at: rand(0.05, 0.1), p: rand(-0.5, 0.5) });
    for (let i = 0; i < 3; i++) {
      const at = 0.14 + i * 0.13 + rand(0, 0.07), p = rand(-0.65, 0.65);
      noise(g, { filter: 'lowpass', f0: rand(1400, 2200), f1: 140, dur: 0.18, vol: 0.5, at, p });
      tone(o, { f0: rand(90, 130), f1: 40, dur: 0.14, vol: 0.45, at, p });
    }
    for (let i = 0; i < 5; i++) metal(o, { f: rand(700, 2600), vol: 0.07, dur: rand(0.08, 0.22), ratios: [1, 2.76], strike: 0.4, at: rand(0.35, 1.2), p: rand(-0.85, 0.85) });
    noise(o, { filter: 'lowpass', f0: 320, f1: 60, dur: 1.6, attack: 0.1, vol: 0.35, at: 0.15 });
  },
  jump(o) { noise(o, { f0: 500, f1: 1400, q: 1.5, dur: 0.07, attack: 0.01, vol: 0.2 }); },
  land(o) { tone(o, { f0: 110, f1: 55, dur: 0.07, vol: 0.4 }); },
  // A shield or block taking a hit.
  block(o, ev) {
    // A deflector field turning something: an electric "bwomp" with a crackle, not a bell.
    const n = clamp01((ev.d ?? 6) / 25);
    tone(o, { type: 'sawtooth', f0: 240 + 60 * n, f1: 70, dur: 0.16 + 0.1 * n, vol: 0.22 + 0.15 * n });
    tone(o, { f0: 120, f1: 48, dur: 0.16 + 0.12 * n, vol: 0.55 + 0.3 * n });
    noise(o, { f0: rand(1500, 2100), f1: 600, q: 4, dur: 0.1, vol: 0.3 });
  },
  // A round punching through a field: the same, torn.
  pierce(o) {
    noise(o, { f0: 1800, q: 1, dur: 0.04, vol: 0.6 });
    tone(o, { type: 'sawtooth', f0: 420, f1: 60, dur: 0.2, vol: 0.3 });
    tone(o, { f0: 140, f1: 40, dur: 0.2, vol: 0.7 });
  },
  // A field coming up: a hum that rises and settles.
  shieldUp(o) {
    tone(o, { type: 'sawtooth', f0: 55, f1: 110, dur: 0.3, bend: 0.2, attack: 0.05, vol: 0.14 });
    tone(o, { type: 'triangle', f0: 110, f1: 220, dur: 0.3, bend: 0.2, attack: 0.05, vol: 0.2 });
    noise(o, { f0: 500, f1: 1500, q: 3, dur: 0.25, attack: 0.08, vol: 0.1 });
  },
  // A cloak fading in: a soft breath of air that rises and thins out, with a faint glassy shimmer on top. Quiet:
  // others hear it only close by (main.js mix).
  cloakOn(o) {
    noise(o, { f0: 600, f1: 3200, q: 2.5, dur: 0.4, attack: 0.12, vol: 0.09 });
    tone(o, { type: 'sine', f0: 1320, f1: 1760, dur: 0.35, attack: 0.15, vol: 0.035 });
    tone(o, { type: 'sine', f0: 1335, f1: 1790, dur: 0.35, attack: 0.15, vol: 0.03 });
  },
  // A cloak dropping: the same air falling back, and a low soft pop as the mech is there again.
  cloakOff(o) {
    noise(o, { f0: 2600, f1: 500, q: 2.5, dur: 0.22, vol: 0.09 });
    tone(o, { f0: 220, f1: 110, dur: 0.1, vol: 0.12, at: 0.04 });
  },
  // Switched off: the hum winds down.
  shieldDown(o) {
    tone(o, { type: 'triangle', f0: 200, f1: 70, dur: 0.25, vol: 0.2 });
    noise(o, { f0: 1200, f1: 300, q: 3, dur: 0.2, vol: 0.1 });
  },
  // Broken: the field shatters. A crack, a discharge that falls away, shards, and a dead thump.
  shieldBreak(o) {
    noise(o, { f0: 2200, q: 0.8, dur: 0.05, vol: 0.8 });
    tone(o, { type: 'sawtooth', f0: 700, f1: 40, dur: 0.5, bend: 0.4, vol: 0.4 });
    tone(o, { type: 'square', f0: 350, f1: 30, dur: 0.45, bend: 0.35, vol: 0.2 });
    tone(o, { f0: 110, f1: 30, dur: 0.4, vol: 0.9 });
    noise(o, { filter: 'lowpass', f0: 3000, f1: 150, q: 0.8, dur: 0.45, vol: 0.6 });
    for (let i = 0; i < 6; i++) noise(o, { f0: rand(900, 2600), q: 6, dur: rand(0.03, 0.07), vol: 0.3, at: 0.04 + i * rand(0.03, 0.06) });
  },
  // Your round or blade turned (or soaked) by someone else's field: a bright resonant ping that sags as it rings,
  // with a second voice a hair off so it shimmers, a glassy overtone and a falling hiss of the field. Never hull: no
  // thud, no grit. Higher, longer and louder the more energy it cost them (`d`); `through` (the round broke
  // through) is lower and torn; `j` shifts the pitch a little, so a hose of rounds on a field does not ping alike.
  shieldPing(o, ev) {
    const n = clamp01((ev.d ?? 6) / 30), f = (1250 + 650 * n) * (ev.j ?? 1) * (ev.through ? 0.8 : 1);
    tone(o, { f0: f, f1: f * 0.86, dur: 0.16 + 0.1 * n, vol: 0.26 + 0.2 * n });
    tone(o, { f0: f * 1.007, f1: f * 0.85, dur: 0.14 + 0.08 * n, vol: 0.12 + 0.08 * n, p: 0.15 });
    tone(o, { f0: f * 2.41, f1: f * 2.1, dur: 0.06 + 0.04 * n, vol: 0.07 });
    noise(o, { f0: 7000, f1: 2600, q: 5, dur: 0.1 + 0.05 * n, vol: 0.09 + 0.08 * n });
    tone(o, { type: 'triangle', f0: 240, f1: 120, dur: 0.05, vol: 0.18 + 0.15 * n });
    if (ev.through) {
      noise(o, { filter: 'highpass', f0: 2600, dur: 0.03, vol: 0.5 });
      tone(o, { type: 'sawtooth', f0: 900, f1: 180, dur: 0.12, vol: 0.13 });
    }
  },
  // Your own field taking a blow: a lower, closer thrum (felt as much as heard) and a fizz of the field draining,
  // bigger with what it cost you (`d`); torn when the round came through.
  shieldDrain(o, ev) {
    const n = clamp01((ev.d ?? 6) / 30);
    tone(o, { f0: 150 + 30 * n, f1: 82, dur: 0.15 + 0.1 * n, vol: 0.5 + 0.3 * n });
    tone(o, { type: 'triangle', f0: 300 + 60 * n, f1: 170, dur: 0.12 + 0.06 * n, vol: 0.14 + 0.08 * n });
    tone(o, { type: 'sawtooth', f0: 75, f1: 60, dur: 0.12 + 0.08 * n, vol: 0.07 + 0.05 * n });
    noise(o, { f0: 900, f1: 420, q: 3, dur: 0.1 + 0.05 * n, vol: 0.14 + 0.1 * n });
    if (ev.through) noise(o, { filter: 'lowpass', f0: 1800, f1: 300, dur: 0.07, vol: 0.4 });
  },
  // Your blow broke someone's field: a hard crack, shards of glass ringing down, the stored charge discharging in a
  // long falling tear, a sizzle of static and a dead thump. Bigger and brighter than a field breaking elsewhere.
  // An energy weapon on a field (beam, lance, plasma, lightning): not a ping but a short-circuit. A snap, a crunchy
  // buzz that sags, a squeal falling off it and stray crackles. On your own field (onMe) a low thrum under it.
  shieldZap(o, ev) {
    const n = clamp01((ev.d ?? 6) / 30), j = ev.j ?? 1;
    noise(o, { filter: 'highpass', f0: 5000, dur: 0.012, vol: 0.45 });
    tone(crunch(o, 6), { type: 'sawtooth', f0: 190 * j, f1: 90, dur: 0.14 + 0.06 * n, vol: 0.22 + 0.12 * n });
    tone(o, { type: 'square', f0: 2200 * j, f1: 600, dur: 0.05, vol: 0.09 });
    noise(o, { f0: 1200, f1: 3200, q: 3, dur: 0.12, vol: 0.12 });
    for (let i = 0; i < 4; i++) noise(o, { f0: rand(2500, 6000), q: 8, dur: 0.008, vol: rand(0.15, 0.3), at: rand(0.01, 0.12) });
    if (ev.onMe) tone(o, { f0: 120, f1: 70, dur: 0.15 + 0.05 * n, vol: 0.4 + 0.2 * n });
  },
  // A field stunned by an energy hit: it shorts out and stutters, a pop and four buzzing gasps falling in pitch, as
  // it drops for a moment (it comes back by itself: the 'shieldUp' hum).
  shieldStun(o) {
    noise(o, { filter: 'highpass', f0: 3000, dur: 0.02, vol: 0.5 });
    for (let i = 0; i < 4; i++) tone(crunch(o, 5), { type: 'sawtooth', f0: (440 - i * 70) * rand(0.97, 1.03), f1: 300 - i * 50, dur: 0.035, vol: 0.28 - i * 0.045, at: i * 0.055 });
    tone(o, { type: 'triangle', f0: 900, f1: 150, dur: 0.22, vol: 0.12 });
    tone(o, { f0: 140, f1: 50, dur: 0.18, vol: 0.45 });
  },
  shieldShatter(o) {
    noise(o, { filter: 'highpass', f0: 3200, dur: 0.035, vol: 0.85 });
    noise(o, { f0: 2400, q: 0.8, dur: 0.06, vol: 0.6 });
    for (let i = 0; i < 5; i++) { const f = 2600 - i * 300 + rand(-60, 60); tone(o, { f0: f, f1: f * 0.8, dur: 0.08, vol: 0.09, at: 0.02 + i * 0.035, p: rand(-0.5, 0.5) }); }
    tone(o, { type: 'sawtooth', f0: 1400, f1: 60, dur: 0.45, bend: 0.38, vol: 0.28 });
    tone(o, { type: 'square', f0: 700, f1: 40, dur: 0.4, bend: 0.34, vol: 0.12, detune: 9 });
    tone(crunch(o, 3), { f0: 120, f1: 30, dur: 0.35, vol: 0.9 });
    noise(o, { f0: 5000, f1: 1200, q: 4, dur: 0.35, vol: 0.12, at: 0.03 });
  },
  // An enemy round passing close without hitting you (nearmiss.js). `k`: how close (0 at the edge of the radius, 1
  // grazing). `fast` (sniper, AMR, railgun): a supersonic crack, a snap of the shock front, torn air and a wake.
  // Otherwise a zip: a narrow band of air that swells in and falls in pitch as it goes by (Doppler). The sound
  // travels across the stereo field from `p0` to `p1` (the side it passed on, the way it was going); `j` varies it.
  whizz(o, ev) {
    const k = clamp01(ev.k ?? 0.5), j = ev.j ?? 1, dur = ev.fast ? 0.09 : 0.13 + 0.05 * (1 - k);
    let out = o;
    if (ctx.createStereoPanner) {
      const sp = ctx.createStereoPanner(), t = ctx.currentTime;
      sp.pan.setValueAtTime(clampPan(ev.p0), t);
      sp.pan.linearRampToValueAtTime(clampPan(ev.p1), t + dur * 1.4);
      sp.connect(o); out = sp;
    }
    if (ev.fast) {
      noise(out, { filter: 'highpass', f0: 3800, dur: 0.012, vol: 0.55 + 0.4 * k });
      noise(out, { f0: 5200 * j, f1: 1700, q: 1.4, dur: 0.07, vol: 0.3 + 0.3 * k });
      tone(out, { type: 'square', f0: 2400 * j, f1: 900, dur: 0.02, vol: 0.05 + 0.05 * k });
      noise(out, { filter: 'lowpass', f0: 1400, f1: 300, dur: 0.18, attack: 0.01, vol: 0.12 + 0.1 * k, at: 0.012 });
    } else {
      noise(out, { f0: 3000 * j, f1: 1100 * j, q: 5 + 3 * k, dur, attack: dur * 0.45, vol: 0.22 + 0.35 * k });
      tone(out, { f0: 1700 * j, f1: 900 * j, dur: dur * 0.9, attack: dur * 0.5, vol: 0.03 + 0.05 * k });
    }
  },
  zap(o) {
    // Plasma bolt / a beam striking up: a short thick buzz that drops.
    tone(o, { type: 'sawtooth', f0: rand(520, 620), f1: 110, dur: 0.12, vol: 0.32 });
    tone(o, { type: 'square', f0: 260, f1: 70, dur: 0.1, vol: 0.2 });
    tone(o, { f0: 130, f1: 50, dur: 0.1, vol: 0.5 });
    noise(o, { f0: 1800, f1: 700, q: 3, dur: 0.09, vol: 0.3 });
  },
  // Ball lightning's little side bolt: a dry electric snap, quieter than a shot.
  crackle(o) {
    noise(o, { filter: 'highpass', f0: rand(3000, 4200), dur: 0.03, vol: 0.18 });
    noise(o, { f0: rand(2200, 2800), f1: 900, q: 2, dur: 0.06, vol: 0.12 });
  },
  charge(o, ev) {
    if (ev?.w === 'rail') {   // a latch dropping and a servo winding up
      metal(o, { f: rand(200, 240), vol: 0.2, dur: 0.12, ratios: PLATE, strike: 0.5 });
      tone(o, { type: 'triangle', f0: 70, f1: 150, dur: 0.3, attack: 0.1, vol: 0.14 });
      noise(o, { f0: 900, q: 2, dur: 0.05, vol: 0.2 });
      return;
    }
    tone(o, { type: 'triangle', f0: 110, f1: 330, dur: 0.24, attack: 0.1, vol: 0.18 });
    tone(o, { type: 'sawtooth', f0: 55, f1: 110, dur: 0.24, attack: 0.1, vol: 0.08 });
  },
  // A ball gun's charge passing half: from here, letting go throws a ball. A bright rising two-note chirp and a snap.
  chargeArmed(o) {
    tone(o, { type: 'triangle', f0: 660, dur: 0.06, vol: 0.16 });
    tone(o, { type: 'triangle', f0: 990, dur: 0.11, vol: 0.18, at: 0.06 });
    noise(o, { filter: 'highpass', f0: 3600, dur: 0.03, vol: 0.12 });
  },
  // ...and full: the whole ball. A higher ringing chord over a little crackle.
  chargeFull(o) {
    for (const [f, v] of [[1320, 0.14], [1980, 0.09], [2640, 0.05]]) tone(o, { f0: f, dur: 0.32, attack: 0.005, vol: v });
    tone(o, { type: 'triangle', f0: 990, f1: 1320, dur: 0.08, vol: 0.12 });
    noise(o, { f0: 4200, q: 2, dur: 0.06, vol: 0.1 });
  },
  // The Sine Wave's orb leaving: a deep thump under a tone that wavers up and down, as the orb's path does.
  sineShot(o) {
    tone(o, { f0: 110, f1: 45, dur: 0.22, vol: 0.6 });
    tone(o, { type: 'triangle', f0: 380, f1: 620, dur: 0.12, vol: 0.18 });
    tone(o, { type: 'triangle', f0: 620, f1: 300, dur: 0.22, attack: 0.1, vol: 0.14 });
    noise(o, { filter: 'lowpass', f0: 1600, f1: 300, dur: 0.15, vol: 0.25 });
  },
  // A charge or a mine that comes to nothing.
  fizzle(o, ev) {
    if (ev?.w === 'rail') {   // the charge let go: a clunk and a hiss of the mechanism relaxing
      tone(o, { f0: 110, f1: 55, dur: 0.14, vol: 0.3 });
      noise(o, { filter: 'lowpass', f0: 1100, f1: 200, dur: 0.25, vol: 0.2 });
      return;
    }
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
  // A part overheats and vents (own mech only, see main.js): its power dying, a falling hum that cuts out with a
  // relay click.
  vent(o) {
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
    // The pulse gun letting go (the lance itself is 'lance').
    tone(o, { f0: 90, f1: 30, dur: 0.3, vol: 0.9 });
    noise(o, { filter: 'lowpass', f0: 1800, f1: 200, dur: 0.2, vol: 0.5 });
  },
  // A pulse lance: a tearing discharge across the arena, bigger with charge (`c`, 0..6).
  lance(o, ev) {
    const n = clamp01((ev.c ?? 1) / 4);
    const dur = 0.3 + 0.5 * n;
    noise(o, { f0: 1500, q: 0.8, dur: 0.05, vol: 0.8 });
    tone(o, { type: 'sawtooth', f0: 900 - 300 * n, f1: 45, dur, bend: dur * 0.8, vol: 0.4 + 0.15 * n });
    tone(o, { type: 'square', f0: 180, f1: 40, dur: dur * 0.8, vol: 0.25 });
    tone(o, { f0: 100 - 30 * n, f1: 26, dur: dur, vol: 0.95 });
    noise(o, { f0: 2400, f1: 300, q: 2.5, dur: dur * 0.9, vol: 0.4 });
    noise(o, { filter: 'lowpass', f0: 500, f1: 90, dur: dur * 1.8, attack: 0.06, vol: 0.3, at: 0.08 });
  },
  // A magazine going in: two mechanical clacks.
  reload(o) {
    noise(o, { f0: 900, q: 2, dur: 0.035, vol: 0.4 });
    tone(o, { f0: 220, f1: 120, dur: 0.04, vol: 0.3 });
    noise(o, { f0: 600, q: 2, dur: 0.04, vol: 0.35, at: 0.16 });
    tone(o, { f0: 170, f1: 90, dur: 0.05, vol: 0.3, at: 0.16 });
  },
  // Ready: the bolt running home.
  reloaded(o) {
    noise(o, { f0: 1200, q: 2, dur: 0.03, vol: 0.4 });
    tone(o, { f0: 260, f1: 110, dur: 0.06, vol: 0.4 });
    metal(o, { f: rand(340, 400), vol: 0.1, dur: 0.12, strike: 0 });
  },
  // Repair nanobots starting: a soft swell.
  repair(o) {
    tone(o, { type: 'triangle', f0: 196, f1: 294, dur: 0.3, attack: 0.12, vol: 0.14 });
    noise(o, { f0: 900, f1: 1600, q: 4, dur: 0.3, attack: 0.12, vol: 0.06 });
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
  // The Harpoon spearing a mech (on top of the grapple's catch): a heavy punch through plate, a low thump and the
  // cable snapping taut as the yank begins.
  harpoonHit(o) {
    noise(o, { f0: 1400, f1: 400, q: 1.5, dur: 0.08, vol: 0.4 });
    tone(o, { f0: 140, f1: 55, dur: 0.14, vol: 0.4 });
    metal(o, { f: rand(380, 440), vol: 0.18, dur: 0.16, ratios: PLATE, strike: 0.7, at: 0.03 });
  },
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
  tick(o) { noise(o, { f0: 900, q: 2, dur: 0.03, vol: 0.16 }); },

  // ---- cues that are about the local player or the interface ----
  // Your kill, on top of the wreck's own blast. Four layers in the order they land: (1) a sub drop you feel, a thump
  // falling through the floor with a long sine under it and a snap at the front; (2) a metallic crunch, plate struck
  // hard and grit bursting as the hull folds; (3) the signature, a clean bright rising fifth that is the same shape
  // every kill, so it becomes the sound of one; (4) scrap pinging down left and right, quiet, under the announcer
  // (who speaks from ~0.38 s, announcer.js). The world ducks under it for a moment (KILL_DUCK). `n` is your streak:
  // each step pitches it all a semitone higher and makes it a little bigger, up to KILL_STEPS.
  confirm(o, ev) {
    const n = Math.max(1, Math.min(KILL_STEPS, ev.n ?? 1)), up = Math.pow(2, (n - 1) / 12), big = (n - 1) / (KILL_STEPS - 1);
    duckWorld(KILL_DUCK, KILL_DUCK_HOLD + 0.02 * big, KILL_DUCK_RELEASE);
    // 1. the drop
    tone(crunch(o, 2 + n), { f0: 120 * up, f1: 30, dur: 0.32 + 0.04 * n, bend: 0.2, vol: 1 });
    tone(o, { f0: 58 * up, f1: 24, dur: 0.6 + 0.06 * n, vol: 0.85 });
    noise(o, { filter: 'highpass', f0: 2600, dur: 0.03, vol: 0.55 });
    // 2. the crunch
    const g = crunch(o, 6 + n);
    metal(o, { f: 96 * up, vol: 0.42 + 0.06 * big, dur: 0.5, ratios: BAR, strike: 0.9, at: 0.01 });
    for (let i = 0; i < 3 + Math.ceil(n / 2); i++) noise(g, { f0: rand(420, 1100), q: 1.6, dur: rand(0.025, 0.045), vol: 0.5, at: 0.02 + i * rand(0.02, 0.032), p: rand(-0.45, 0.45) });
    // 3. the signature: root then the fifth, each with a quiet octave on it
    const s = KILL_TONE * up;
    tone(o, { type: 'triangle', f0: s, dur: 0.11, vol: 0.2, at: 0.035 });
    tone(o, { f0: s * 2, dur: 0.07, vol: 0.06, at: 0.035 });
    tone(o, { type: 'triangle', f0: s * 1.5, dur: 0.22 + 0.03 * n, vol: 0.22, at: 0.1 });
    tone(o, { f0: s * 3, dur: 0.12, vol: 0.05 + 0.04 * big, at: 0.1 });
    // 4. the debris tail
    for (let i = 0; i < 4; i++) metal(o, { f: rand(900, 2600), vol: 0.05, dur: rand(0.06, 0.16), ratios: [1], strike: 0.35, at: rand(0.3, 1), p: rand(-0.8, 0.8) });
    noise(o, { filter: 'lowpass', f0: 500, f1: 80, dur: 0.9, attack: 0.08, vol: 0.18, at: 0.12 });
    // A streak: a low detuned growl joins it from the third kill on, and grows.
    if (n >= 3) for (const [detune, p] of [[-14, -0.5], [14, 0.5]]) {
      tone(crunch(o, 4), { type: 'sawtooth', f0: 58 * up, f1: 38, dur: 0.5 + 0.05 * n, attack: 0.02, vol: 0.05 + 0.03 * (n - 2), detune, p, at: 0.04 });
    }
  },
  // Your own death: the blast reaches you muffled, as through the hull (a low boom under a low-pass that keeps
  // closing), then the machine powers down in a tape-stop whine under the hull's last ring, your ears ring, and a
  // relay clicks as the lights go out. The world drops away with it (fieldDown, from play()).
  death(o) {
    const t = ctx.currentTime, lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(1600, t);
    lp.frequency.exponentialRampToValueAtTime(240, t + 0.9);
    lp.connect(o);
    const g = crunch(lp, 6);
    noise(o, { filter: 'highpass', f0: 2600, dur: 0.04, vol: 0.45 });
    tone(g, { f0: 130, f1: 24, dur: 0.9, vol: 1 });
    tone(lp, { f0: 70, f1: 18, dur: 1.4, vol: 1 });
    noise(g, { filter: 'lowpass', f0: 3000, f1: 60, dur: 0.8, vol: 0.9 });
    noise(lp, { filter: 'lowpass', f0: 900, f1: 50, dur: 1.6, attack: 0.03, vol: 0.8 });
    tone(o, { type: 'sawtooth', f0: 440, f1: 28, dur: 1.4, bend: 1.3, vol: 0.2, detune: -8, p: -0.25 });
    tone(o, { type: 'sawtooth', f0: 440, f1: 28, dur: 1.4, bend: 1.3, vol: 0.2, detune: 8, p: 0.25 });
    tone(o, { type: 'square', f0: 220, f1: 18, dur: 1.3, bend: 1.2, vol: 0.1 });
    metal(lp, { f: 200, vol: 0.22, dur: 1, ratios: PLATE, strike: 0.5, at: 0.04 });
    tone(o, { f0: 3150, dur: 1.8, attack: 0.25, vol: 0.045, at: 0.2 });
    tone(o, { type: 'square', f0: 900, f1: 500, dur: 0.02, vol: 0.08, at: 1.35 });
  },
  // Back in: the reactor spooling up, air rushing in, then systems locking on with a solid clunk and a clear ping.
  respawn(o) {
    tone(o, { type: 'sawtooth', f0: 40, f1: 220, dur: 0.48, bend: 0.44, attack: 0.04, vol: 0.1 });
    tone(o, { type: 'triangle', f0: 98, f1: 392, dur: 0.44, bend: 0.4, attack: 0.03, vol: 0.22 });
    noise(o, { f0: 600, f1: 6000, q: 2, dur: 0.4, attack: 0.15, vol: 0.12 });
    tone(o, { f0: 120, f1: 50, dur: 0.12, vol: 0.6, at: 0.42 });
    metal(o, { f: 180, vol: 0.18, dur: 0.15, ratios: PLATE, strike: 0.6, at: 0.42 });
    metal(o, { f: 1568, vol: 0.13, dur: 0.5, ratios: [1, 2, 3.01], strike: 0, at: 0.45 });
  },
  // Your hull low: a heart, lub-dub, low and dull (main.js beats it faster the lower you get).
  heartbeat(o) {
    tone(o, { f0: 62, f1: 40, dur: 0.12, attack: 0.008, vol: 0.75 });
    noise(o, { filter: 'lowpass', f0: 220, dur: 0.08, vol: 0.25 });
    tone(o, { f0: 55, f1: 36, dur: 0.14, attack: 0.008, vol: 0.55, at: 0.17 });
  },
  // The moment your hull drops into the red: two falling warning tones.
  lowHull(o) {
    tone(o, { type: 'square', f0: 880, dur: 0.07, vol: 0.07 });
    tone(o, { type: 'square', f0: 660, dur: 0.1, vol: 0.07, at: 0.11 });
  },
  // Your own gun's mechanism, right beside you (others are too far off to hear it): the bolt cycling with a dry
  // clack, and a little kick of air in your chest under the shot.
  action(o) {
    tone(o, { f0: 72, f1: 34, dur: 0.08, vol: 0.5 });
    noise(o, { f0: rand(2600, 3400), q: 3, dur: 0.012, vol: 0.22, at: rand(0.035, 0.05) });
    tone(o, { type: 'square', f0: rand(1500, 1800), f1: 900, dur: 0.012, vol: 0.04, at: 0.04 });
  },
  // Under the announcer's voice: a hit of brass that climbs with the size of the call (`n`, 1..4).
  announce(o, ev) {
    const n = Math.max(1, Math.min(4, ev.n ?? 1)), root = 98 * Math.pow(2, (n - 1) / 6);
    tone(o, { f0: 70, f1: 30, dur: 0.5, vol: 0.9 });
    noise(o, { filter: 'lowpass', f0: 1400, f1: 120, dur: 0.4, vol: 0.5 });
    for (const [r, at] of [[1, 0], [1.5, 0.07], [2, 0.14]]) {
      tone(o, { type: 'sawtooth', f0: root * r, dur: 0.5, attack: 0.02, vol: 0.2, at });
      tone(o, { type: 'square', f0: root * r * 0.5, dur: 0.5, attack: 0.02, vol: 0.12, at });
    }
  },
  // You taking damage: a heavy body blow on your own hull. A low crunch you feel, a gritty tear of metal, and a
  // short distorted buzz like a warning, all of it bigger with the damage (`amount`).
  hurt(o, ev) {
    const n = clamp01((ev.amount ?? 10) / 40);
    tone(o, { f0: 95 - 25 * n, f1: 32, dur: 0.18 + 0.14 * n, vol: 0.85 + 0.15 * n });
    noise(o, { filter: 'lowpass', f0: 1800, f1: 160, q: 0.8, dur: 0.12 + 0.08 * n, vol: 0.65 + 0.25 * n });
    noise(o, { f0: rand(380, 520), q: 3, dur: 0.06, vol: 0.4 });
    tone(o, { type: 'square', f0: 110, f1: 70, dur: 0.09 + 0.05 * n, vol: 0.14 + 0.1 * n, at: 0.01 });
    metal(o, { f: rand(160, 200), vol: 0.12 + 0.12 * n, dur: 0.2 + 0.2 * n, ratios: PLATE, strike: 0.5 });
    if (ev.e) element(o, ev.e, n, 1.2);
  },
  // Your damage landing on an enemy, unmistakably different from every world sound, and with a voice for each way
  // it was dealt (`kind`, client.js 'dealt'): it climbs in pitch with the damage (`amount`), so a big hit rings higher.
  //   kinetic (rounds, rams)  a crisp, bright "tck" over a little knock
  //   energy  (bolts, plasma, lances)  an electric snap: a square chirp falling fast over a crackle of static
  //   beam    (beam, leech, flamer; every 100 ms while it holds)  a sizzle: hissing static, popping, a hot buzz
  //   fire    (flamer, incendiary rounds, burning)  a soft whump and crackling pops
  //   shock   (ball lightning and its zaps)  a dry crack and a gritty buzz
  //   plasma  (bolts, shards, the sine orb)  a wet falling tsew and a sizzle
  //   blast   a heavy tick on a short low punch
  //   melee   (sword, katana)  a satisfying cut: the edge's bright shing, a meaty thwack and a ring off the plate
  hitmark(o, ev) {
    const n = clamp01((ev.amount ?? 10) / 40);
    switch (ev.kind) {
      case 'beam': {
        const m = clamp01((ev.amount ?? 3) / 8), f = 1 + 0.25 * m;
        noise(o, { f0: 5200 * f, f1: 3600 * f, q: 0.9, dur: 0.13, attack: 0.008, vol: 0.3 });
        noise(o, { filter: 'highpass', f0: 7500, dur: 0.11, attack: 0.005, vol: 0.16 });
        for (let i = 0; i < 4; i++) noise(o, { f0: rand(2200, 6000), q: 5, dur: 0.008, vol: rand(0.18, 0.32), at: rand(0, 0.1) });
        tone(crunch(o, 5), { type: 'sawtooth', f0: 980 * f, f1: 900 * f, dur: 0.11, attack: 0.01, vol: 0.05 });
        break;
      }
      case 'energy': {
        const f = 1900 + 900 * n;
        tone(o, { type: 'square', f0: f, f1: f * 0.45, dur: 0.045, vol: 0.13 });
        tone(o, { type: 'triangle', f0: f * 1.5, f1: f * 0.9, dur: 0.035, vol: 0.18 });
        for (let i = 0; i < 3; i++) noise(o, { f0: rand(3000, 7000), q: 4, dur: 0.007, vol: 0.24, at: i * rand(0.008, 0.016) });
        tone(o, { f0: 240, f1: 110, dur: 0.05, vol: 0.28 });
        if (n > 0.5) metal(o, { f: 1500, vol: 0.1, dur: 0.14, strike: 0, at: 0.02 });
        break;
      }
      // fire (flamer, incendiary rounds, burning, a hot edge): a soft whump and a scatter of crackling pops
      case 'fire': {
        SOUNDS.hitFire(o, ev);   // (sound.play sends these to 'hitFire' itself, with its own slow, uneven beat)
        break;
      }
      // shock (ball lightning, its zaps, chain lightning): a dry crack and a short gritty buzz
      case 'shock': {
        const f = 2800 + 900 * n;
        noise(o, { filter: 'highpass', f0: 4200, dur: 0.015, vol: 0.42 });
        tone(o, { type: 'square', f0: f, f1: f * 0.28, dur: 0.035, vol: 0.11 });
        tone(crunch(o, 6), { type: 'sawtooth', f0: 120, f1: 95, dur: 0.08, vol: 0.13, at: 0.008 });
        for (let i = 0; i < 2; i++) noise(o, { filter: 'highpass', f0: rand(3000, 5000), dur: 0.008, vol: 0.25, at: 0.03 + i * rand(0.015, 0.03) });
        break;
      }
      // plasma (bolts, shards, the sine orb): a wet falling "tsew" and a sizzle
      case 'plasma': {
        const f = 2300 + 800 * n;
        tone(o, { f0: f, f1: f * 0.3, dur: 0.06, vol: 0.22 });
        noise(o, { f0: 3600, f1: 1500, q: 2, dur: 0.09, vol: 0.2 });
        tone(o, { f0: 230, f1: 100, dur: 0.05, vol: 0.26 });
        break;
      }
      case 'blast': {
        const f = 1100 + 600 * n;
        tone(crunch(o, 3), { f0: 170, f1: 48, dur: 0.14 + 0.08 * n, vol: 0.55 + 0.25 * n });
        tone(o, { type: 'triangle', f0: f, f1: f * 0.7, dur: 0.05, vol: 0.26 });
        noise(o, { filter: 'lowpass', f0: 1600, f1: 250, dur: 0.08, vol: 0.3 });
        break;
      }
      case 'melee': {
        const up = 1 + 0.2 * n;
        // the edge: a fast bright swish down into a clean ting
        noise(o, { filter: 'highpass', f0: 6500, f1: 2800, dur: 0.04, attack: 0.004, vol: 0.4 });
        tone(o, { type: 'triangle', f0: 2650 * up, dur: 0.16 + 0.1 * n, vol: 0.16, at: 0.006 });
        tone(o, { f0: 3980 * up, dur: 0.09, vol: 0.06, at: 0.006 });
        // the thwack: a body blow with some bite on it
        tone(crunch(o, 4 + Math.round(3 * n)), { f0: 210, f1: 55, dur: 0.15 + 0.08 * n, bend: 0.1, vol: 0.75 + 0.2 * n });
        noise(o, { filter: 'lowpass', f0: 2200, f1: 300, dur: 0.07, vol: 0.4 });
        // the plate rings off it
        metal(o, { f: rand(1250, 1400) * up, vol: 0.14 + 0.1 * n, dur: 0.3 + 0.2 * n, ratios: PLATE, strike: 0.4, at: 0.01 });
        break;
      }
      default: {
        const f = 1500 + 900 * n;
        tone(o, { type: 'triangle', f0: f, f1: f * 0.72, dur: 0.05, vol: 0.34 });
        tone(o, { f0: f * 2.01, dur: 0.03, vol: 0.12 });
        noise(o, { filter: 'highpass', f0: 3200, dur: 0.018, vol: 0.32 });
        tone(o, { f0: 260, f1: 120, dur: 0.05, vol: 0.32 });
        if (n > 0.5) metal(o, { f: 1180, vol: 0.12, dur: 0.16, strike: 0, at: 0.02 });
      }
    }
  },
  // The run is over: three notes stepping down onto a low, long one, and the reactor winding out under them.
  runOver(o) {
    [784, 659.3, 523.25].forEach((f, i) => tone(o, { type: 'triangle', f0: f, dur: 0.2, vol: 0.16, at: i * 0.16 }));
    tone(o, { type: 'triangle', f0: 392, dur: 0.9, attack: 0.01, vol: 0.2, at: 0.48 });
    tone(o, { f0: 196, dur: 1, attack: 0.02, vol: 0.2, at: 0.48 });
    tone(o, { type: 'sawtooth', f0: 180, f1: 36, dur: 1.1, bend: 1, vol: 0.06 });
    noise(o, { filter: 'lowpass', f0: 700, f1: 90, dur: 1.2, attack: 0.05, vol: 0.14 });
  },
  // Promoted to a new rank: a rising fanfare, brighter and longer than a reward's.
  promote(o) {
    const root = 392;
    [1, 1.25, 1.5, 2, 2.5].forEach((r, i) => {
      tone(o, { type: 'triangle', f0: root * r, dur: 0.3 + i * 0.07, vol: 0.18, at: i * 0.09 });
      tone(o, { type: 'sawtooth', f0: root * r * 0.5, dur: 0.25, attack: 0.02, vol: 0.05, at: i * 0.09 });
    });
    for (let i = 0; i < 5; i++) metal(o, { f: rand(2000, 3800), vol: 0.04, dur: rand(0.3, 0.7), ratios: [1, 2.76], strike: 0, at: 0.45 + i * rand(0.04, 0.08), p: rand(-0.7, 0.7) });
    tone(o, { f0: 98, dur: 1, attack: 0.1, vol: 0.2 });
  },
  click(o) {
    tone(o, { type: 'triangle', f0: 520, f1: 300, dur: 0.025, vol: 0.14 });
    noise(o, { f0: 1500, q: 1.5, dur: 0.015, vol: 0.12 });
  },
  deny(o) { tone(o, { type: 'square', f0: 170, f1: 140, dur: 0.09, vol: 0.12 }); },
  // A reward claimed (ui/cosmetics.js): a latch thrown, then a bright rising arpeggio (root, third, fifth, octave)
  // over a shimmer of struck bells, and a soft low swell under it so it lands with weight.
  claim(o) {
    tone(o, { f0: 140, f1: 60, dur: 0.1, vol: 0.45 });
    metal(o, { f: 220, vol: 0.16, dur: 0.12, ratios: PLATE, strike: 0.7 });
    const root = 523.25;
    [1, 1.26, 1.5, 2].forEach((r, i) => {
      tone(o, { type: 'triangle', f0: root * r, dur: 0.32 + i * 0.08, vol: 0.18, at: 0.05 + i * 0.07 });
      tone(o, { f0: root * r * 2, dur: 0.18, vol: 0.05, at: 0.05 + i * 0.07 });
    });
    for (let i = 0; i < 6; i++) metal(o, { f: rand(1800, 3600), vol: 0.045, dur: rand(0.3, 0.7), ratios: [1, 2.76], strike: 0, at: 0.3 + i * rand(0.04, 0.08), p: rand(-0.7, 0.7) });
    tone(o, { f0: 130.8, dur: 0.9, attack: 0.12, vol: 0.18, at: 0.05 });
  },
  // XP counting up on the run-over screen: a small bright tick.
  xpTick(o) { tone(o, { type: 'triangle', f0: 1320, f1: 1500, dur: 0.035, vol: 0.06 }); },
};

// Other names the game may use for the same sounds.
const ALIAS = {
  railgun: 'rail', beam: 'rail', laser: 'zap', shock: 'zap', arc: 'zap',
  explode: 'boom', explosion: 'boom', blast: 'boom', boomLine: 'boom',
  thud: 'hit', impact: 'hit', bump: 'land',
  whoosh: 'dash', boost: 'dash', blink: 'dash', slamLand: 'land',
  shieldOn: 'shieldUp', shieldOff: 'shieldDown', shieldHit: 'block', beamOn: 'zap', repairOn: 'repair', repairOff: 'tick', pulseBeam: 'lance', ballZap: 'crackle',
  slash: 'iaido', stab: 'swing', strike: 'flashCut',
  shatter: 'break', crack: 'break',
  ricochet: 'spark', sparks: 'spark',
  shield: 'block', parry: 'block', deflect: 'block',
  fire: 'shot', bolt: 'shot',
  rocket: 'launch', missile: 'launch', grenade: 'launch', mortar: 'launch', mine: 'launch',
  brace: 'block', mineArm: 'arm', full: 'chargeFull', propBreak: 'break', onFire: 'ignite', propFire: 'ignite', scram: 'flameout',
  // the actives (shared/parts/modules/actives.js, dashactives.js); Slam's landing is 'slam' itself, Afterimage's dash is 'dash'
  fieldBurst: 'pulse', overcharge: 'chargeFull', patch: 'repair', emp: 'shieldStun', jammed: 'crackle', sawRing: 'spinUp', sawCut: 'spark', sawParry: 'clang',
  slamDive: 'dash', recall: 'zap',
};
// How 'shot' events pick a voice from their weapon field (`w`).
const SHOT_BY_WEAPON = {
  rail: 'rail', railgun: 'railBlast', laser: 'zap', beam: 'rail', rocket: 'launch', launcher: 'launch', grenade: 'launch', missile: 'launch',
  mortar: 'launch', mine: 'launch', sticky: 'launch', shuriken: 'throw', buzzsaw: 'throw', ripper: 'throw', twinMiniguns: 'shotLight',
  plasma: 'zap', pulse: 'pulse', cannon: 'cannon', howitzer: 'cannon', sniper: 'rail', amr: 'rail',
  smg: 'shotLight', minigun: 'shotLight', vulcan: 'shotLight', akimbo: 'shotLight', dragonsBreath: 'shotgun', napalm: 'flameOn', infernoLance: 'flameOn',
  plasmaScatter: 'zap', plasmaBounce: 'zap', plasmaSine: 'sineShot', ballLightning: 'pulse', pulseLance: 'pulse', pulseAtomizer: 'pulse', pulseNova: 'pulse', pulseAuto: 'pulse',
  shotgun: 'shotgun', sawedOff: 'shotgun', ultraShotgun: 'shotgun', ultraUltraShotgun: 'shotgun', scrapCannon: 'shotgun', heavy: 'heavyShot',
};
const BIG_SHOTGUNS = new Set(['ultraShotgun', 'ultraUltraShotgun', 'scrapCannon']);

// Minimum milliseconds between two sounds of one type. Thrust and magnet repeat every few ticks while held.
const GAP = {
  swing: 90, spark: 45, clang: 40, hit: 35, tick: 120, hitmark: 40, click: 25, jump: 80, land: 80, charge: 200,
  thrust: 90, magnet: 120, arm: 150, stick: 50, vent: 400, shotLight: 30, napalmShot: 45, block: 45, boom: 40, shieldUp: 200, repair: 300,
  heartbeat: 300, lowHull: 1000, action: 30, xpTick: 45, shieldPing: 45, shieldDrain: 60, shieldShatter: 250, shieldZap: 50, shieldStun: 120, whizz: 35,
  cloakOn: 200, cloakOff: 200,
  flameOn: 250, ignite: 200, sear: 380, hitFire: 150, steam: 250, spinUp: 250, step: 110, thud: 70, hopper: 300, spawnIn: 250, emote: 200, dry: 180,
  runOver: 2000, promote: 2000,
};
// Sounds that must never fall into a beat (fire on you, your fire on them): up to this many ms more, at random,
// before the next of the kind.
const GAP_JITTER = { sear: 320, hitFire: 220 };
const DEFAULT_GAP = 28;
// How much of each sound goes into the room (0..1); far-off sounds get more on top (play()).
const WET = {
  boom: 0.5, kill: 0.55, confirm: 0.35, death: 0.55, announce: 0.4, cannon: 0.35, rail: 0.3, railBlast: 0.4, railSlam: 0.15, lance: 0.4, shieldBreak: 0.35,
  iaido: 0.18, flashCut: 0.3, respawn: 0.3, shotgun: 0.2, heavyShot: 0.2, clang: 0.18, break: 0.2, hurt: 0.1, hitmark: 0.04, action: 0, heartbeat: 0,
  click: 0, deny: 0, lowHull: 0.05, shieldPing: 0.1, shieldDrain: 0.05, shieldShatter: 0.3, shieldZap: 0.08, shieldStun: 0.2, whizz: 0.03,
  steam: 0.3, flameOn: 0.15, ignite: 0.2, sear: 0.04, hitFire: 0.03, thud: 0.2, hopper: 0.25, spawnIn: 0.2, runOver: 0.3, promote: 0.3, emote: 0.05, dry: 0, step: 0.1,
};
// Cues that go round the duck and the death field (front): your kill confirm, your death and respawn, the interface.
// (Your own kill's blast joins them while you are alive, so the duck does not swallow it: play().)
const FRONT = new Set(['confirm', 'death', 'respawn', 'click', 'deny', 'announce', 'claim', 'xpTick', 'runOver', 'promote']);
const DEFAULT_WET = 0.12;
// The sword emits 'swing' every 9 ticks (150 ms) while spinning fast. Per mech it plays at most every 300 ms, and
// the global 'swing' gap above keeps a crowd of spinning blades from stacking up.
const PER_PID_GAP = { swing: 300, step: 240, flameOn: 400 };

const MAX_GAIN = 2;   // the loudest one cue may be (your own heavy guns); the limiter keeps it clean

function play(name, ev = {}, vol = 1) {
  if (!Object.hasOwn(SOUNDS, name)) return;
  if (!ensure() || ctx.state !== 'running') return;
  // Dying drops the world away; coming back opens it again (even when the cue itself is not heard).
  if (name === 'death') fieldDown();
  else if (name === 'respawn') fieldUp();
  if (vol < 0.02 || settings.get('volume') <= 0) return;
  // Your own sounds always get a voice; others' give way. Above the soft cap only loud sounds get through; above the
  // hard cap nothing does.
  const mine = !!ev.mine, voices = voiceCount();
  if (!mine && (voices >= HARD_VOICES || (voices >= MAX_VOICES && vol < 0.5))) return;
  if (mine && voices >= MINE_VOICES) return;
  const now = performance.now();
  // Your own sounds are rate limited apart from everyone else's.
  const key = mine ? `${name}:me` : name;
  if (now - (lastAt.get(key) || 0) < (GAP[name] ?? DEFAULT_GAP)) return;
  const perPid = !mine && PER_PID_GAP[name] && ev.pid != null ? `${name}:${ev.pid}` : null;
  if (perPid && now - (lastAt.get(perPid) || 0) < PER_PID_GAP[name]) return;
  lastAt.set(key, GAP_JITTER[name] ? now + Math.random() * GAP_JITTER[name] : now);
  if (perPid) lastAt.set(perPid, now);
  const wet = (WET[name] ?? DEFAULT_WET) + (ev.muffle || 0) * 0.45;
  const dest = FRONT.has(name) || (name === 'kill' && mine && !fieldIsDown) ? front : bus;
  try { SOUNDS[name](cue(Math.min(MAX_GAIN, vol), ev.pan, ev.muffle, wet, dest), ev); } catch { /* a failed voice is not worth an error */ }
}

// Fields struck and broken, by whose they are (client.js marks byMe / onMe). Your blow on another player's field:
// the bright ping, or the shatter when it broke the field, heard clearly wherever it is. Your own field: the low
// thrum, and the break. Anyone else's: the old 'block' / 'pierce' / 'shieldBreak', quieter and by distance. Pings
// and thrums are capped per window and softened and varied inside a burst, so a minigun on a field is a stream.
const pingLimit = createLimiter({ max: SHIELD_PING.max, window: SHIELD_PING.window });
const drainLimit = createLimiter({ max: SHIELD_DRAIN.max, window: SHIELD_DRAIN.window });
let shieldSeq = 0;
// An energy weapon's blow on a field (shieldgen.js tags it 'energy', 'plasma' or 'shock'; fire stays a plain hit).
const zapped = (ev) => !!ev.e && ev.e !== 'fire';
function shieldCue(ev) {
  const now = performance.now(), vol = ev.vol ?? 1;
  if (ev.t === 'shieldOff' && ev.stun) {
    if (ev.byMe || ev.onMe) { ev.mine = 1; ev.muffle = 0; return ['shieldStun', Math.max(vol, 0.85)]; }
    return ['shieldStun', vol * OTHER_SHIELD_GAIN];
  }
  if (ev.t === 'shieldOff') {
    if (!ev.broke) return ['shieldDown', vol];
    if (ev.byMe) { ev.mine = 1; ev.muffle = 0; return ['shieldShatter', Math.max(vol, 0.9)]; }
    return ['shieldBreak', vol];
  }
  if (ev.byMe || ev.onMe) {
    const lim = ev.byMe ? pingLimit : drainLimit;
    if (!ev.through && !lim.allow(null, now)) return null;
    ev.mine = 1; ev.muffle = 0;
    ev.j = 1 + (((++shieldSeq * 0.618034) % 1) - 0.5) * 0.06;
    const soft = 1 / (1 + SHIELD_SOFTEN * Math.max(0, lim.recent(now) - 1));
    if (zapped(ev)) return ['shieldZap', Math.max(vol, 0.8) * soft];
    return ev.byMe ? ['shieldPing', Math.max(vol, 0.75) * soft] : ['shieldDrain', Math.max(vol, 0.85) * soft];
  }
  return [zapped(ev) ? 'shieldZap' : ev.through ? 'pierce' : 'block', vol * OTHER_SHIELD_GAIN];
}

export function playFx(ev) {
  if (!ev || typeof ev.t !== 'string') return;
  let name = ALIAS[ev.t] || ev.t, vol = ev.vol ?? 1;
  // Burning is the fire bed's (BEDS.fire: one continuous voice fed by scene.js soundscape), so a burn's pulses, a
  // flame's wash and the incinerator's sear make no cue of their own: six thuds a second was a ticking, not a fire.
  if (ev.t === 'hit' && ev.e === 'fire' && (ev.d ?? 0) < FIRE_HIT_CUE) return;
  // A booster, an afterburner, a rocket blade: its share of the jet bed for as long as its events keep coming.
  if (ev.t === 'burn' || ev.t === 'thrust' || ev.t === 'afterburner') { hold('jet', ev.pid ?? 'x', Math.min(1, vol), ev.pan || 0, 1, 0, JET_HOLD_MS); return; }
  // A flamethrower fires twenty times a second: the first puff after a pause is the jet lighting, the rest are the bed's.
  if (ev.t === 'shot' && FLAME_GUNS.has(ev.w)) {
    const k = `flame:${ev.pid ?? 'me'}`, now = performance.now(), was = lastAt.get(k) || 0;
    lastAt.set(k, now);
    if (now - was < FLAME_RELIGHT_MS) return;
  }
  // What is not metal knocks rather than rings (sim.js puts the kind's `sound` on a clang as ev.m).
  if (ev.t === 'clang' && ev.m) name = 'thud';
  if (name === 'shot' && typeof ev.w === 'string') { name = SHOT_BY_WEAPON[ev.w] || 'shot'; if (BIG_SHOTGUNS.has(ev.w)) ev.big = 1; }
  else if (ev.t === 'spark' && ev.w === 'rail') name = 'railSlam';
  else if (ev.t === 'shieldHit' || ev.t === 'shieldOff') { const c = shieldCue(ev); if (!c) return; [name, vol] = c; }
  // Event types without a voice (new parts add them freely) stay silent.
  if (!Object.hasOwn(SOUNDS, name)) return;
  vol = Math.max(0, Math.min(MAX_GAIN, vol));
  // An atomizer's chain arrives in one tick but goes off down the lance (scene.js atomize): a rolling crackle.
  if (ev.s === 'atom' && ev.end) { setTimeout(() => play(name, ev, vol), (ev.at || 0) / 0.14); return; }   // at the front's 140 m/s (scene.js)
  play(name, ev, vol);
  // Your own powder guns: the mechanism too, which only the one holding the gun is close enough to hear.
  if (ev.mine && ev.t === 'shot' && KINETIC.has(name)) play('action', { mine: 1 }, Math.min(1, vol));
}
const KINETIC = new Set(['shot', 'shotLight', 'shotgun', 'heavyShot', 'cannon', 'rail', 'railBlast']);
const FLAME_GUNS = new Set(['napalm', 'infernoLance']);
const FLAME_RELIGHT_MS = 300;    // a flamethrower silent this long lights again with a whoomph
const FIRE_HIT_CUE = 14;         // a fire hit under this much damage is the bed's to voice, not a cue's
const JET_HOLD_MS = 240;         // a jet's share lasts this long after its last event (they come every 2 to 5 ticks)

// ---- sustained sounds ------------------------------------------------------------------------------------
// Things that sound for as long as they last (a beam burning, a pulse charging). Call sustain() every frame
// while it is going; a voice nobody has asked for in the last 150 ms fades out and is torn down.

const SUSTAINS = {
  // A beam: a thick electric drone, a harsher layer over it, a sizzle, and a flutter on the lot.
  beam(out) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 2;
    const flutter = ctx.createGain(); flutter.gain.value = 0.8;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 31; const depth = ctx.createGain(); depth.gain.value = 0.2;
    lfo.connect(depth).connect(flutter.gain);
    const oscs = [['sawtooth', 55, 0.5], ['sawtooth', 110.7, 0.3], ['square', 165, 0.12]].map(([type, f, v]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = v; o.connect(g).connect(lp); return o;
    });
    const hiss = ctx.createBufferSource(); hiss.buffer = noiseBuf; hiss.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2200; bp.Q.value = 1.5;
    const hg = ctx.createGain(); hg.gain.value = 0.12;
    hiss.connect(bp).connect(hg).connect(flutter);
    lp.connect(flutter).connect(out);
    const all = [...oscs, lfo, hiss];
    for (const n of all) n.start();
    return { level: 0.5, stop: (t) => all.forEach((n) => n.stop(t)), set() {} };
  },
  // A railgun winding up: a motor and gear train, a low growl that climbs and ratchets faster with the charge (`k`, 0..1).
  railCharge(out) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400; lp.Q.value = 1.5;
    const flutter = ctx.createGain(); flutter.gain.value = 0.6;
    const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 9; const depth = ctx.createGain(); depth.gain.value = 0.3;
    lfo.connect(depth).connect(flutter.gain);
    const a = ctx.createOscillator(); a.type = 'sawtooth'; a.frequency.value = 45;
    const b = ctx.createOscillator(); b.type = 'triangle'; b.frequency.value = 90;
    const gb = ctx.createGain(); gb.gain.value = 0.5;
    a.connect(lp); b.connect(gb).connect(lp); lp.connect(flutter).connect(out);
    for (const n of [a, b, lfo]) n.start();
    return {
      level: 0.3, stop: (t) => { a.stop(t); b.stop(t); lfo.stop(t); },
      set(k) { const t = ctx.currentTime, c = clamp01(k); a.frequency.setTargetAtTime(45 + 110 * c, t, 0.05); b.frequency.setTargetAtTime(90 + 220 * c, t, 0.05); lfo.frequency.setTargetAtTime(9 + 22 * c, t, 0.05); lp.frequency.setTargetAtTime(400 + 1100 * c, t, 0.05); },
    };
  },
  // A pulse capacitor filling: a hum that climbs with the charge (`k`, 0..1).
  charging(out) {
    const a = ctx.createOscillator(); a.type = 'triangle';
    const b = ctx.createOscillator(); b.type = 'sawtooth';
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    const gb = ctx.createGain(); gb.gain.value = 0.3;
    a.connect(lp); b.connect(gb).connect(lp); lp.connect(out);
    a.start(); b.start();
    return {
      level: 0.3, stop: (t) => { a.stop(t); b.stop(t); },
      set(k) { const f = 70 + 260 * clamp01(k), t = ctx.currentTime; a.frequency.setTargetAtTime(f, t, 0.05); b.frequency.setTargetAtTime(f * 1.5, t, 0.05); lp.frequency.setTargetAtTime(600 + 1400 * clamp01(k), t, 0.05); },
    };
  },
};
// A ball of lightning gathering. Short of `arm` (the least charge that throws, 0..1) the hum is dark, sour and
// unsteady: two voices a semitone apart beating, a ragged tremble. Past it the second voice settles onto a clean
// fifth, the filter opens and the tremble steadies; full, an octave shimmer rides on top and it pulses slow and even.
SUSTAINS.ballCharging = (out) => {
  const a = ctx.createOscillator(); a.type = 'triangle';
  const b = ctx.createOscillator(); b.type = 'sawtooth';
  const c = ctx.createOscillator(); c.type = 'sine';
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; lp.Q.value = 3;
  const gb = ctx.createGain(); gb.gain.value = 0.28;
  const gc = ctx.createGain(); gc.gain.value = 0;
  const trem = ctx.createGain(); trem.gain.value = 0.75;
  const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 13;
  const depth = ctx.createGain(); depth.gain.value = 0.25;
  lfo.connect(depth).connect(trem.gain);
  a.connect(lp); b.connect(gb).connect(lp); c.connect(gc).connect(lp); lp.connect(trem).connect(out);
  const all = [a, b, c, lfo];
  for (const n of all) n.start();
  return {
    level: 0.32, stop: (t) => all.forEach((n) => n.stop(t)),
    set(k, arm = 0.5) {
      const t = ctx.currentTime, x = clamp01(k), live = x >= arm, full = x > 0.995, tc = live ? 0.02 : 0.05;
      const f = live ? 150 + 180 * (x - arm) / (1 - arm || 1) : 70 + 70 * x / (arm || 1);   // a step up at the threshold
      a.frequency.setTargetAtTime(f, t, tc);
      b.frequency.setTargetAtTime(f * (live ? 1.5 : 1.06), t, tc);   // beating semitone, then a fifth
      c.frequency.setTargetAtTime(f * 2, t, tc);
      gc.gain.setTargetAtTime(full ? 0.22 : live ? 0.08 : 0, t, 0.04);
      lp.frequency.setTargetAtTime(live ? 1500 + 1500 * x : 450 + 300 * x, t, 0.04);
      lfo.type = live ? 'sine' : 'square';
      lfo.frequency.setTargetAtTime(full ? 4 : live ? 7 : 11 + 6 * Math.random(), t, 0.03);
      depth.gain.setTargetAtTime(full ? 0.18 : live ? 0.08 : 0.3, t, 0.04);
    },
  };
};
const sustained = new Map();   // key -> { g, pan, voice, until }
let sweep = null;

function sustain(key, name, vol = 1, pan = 0, k = 0, arm) {
  if (!SUSTAINS[name] || !ensure() || ctx.state !== 'running' || settings.get('volume') <= 0) return;
  let s = sustained.get(key);
  if (!s) {
    if (vol < 0.03 || sustained.size >= 6) return;
    const g = ctx.createGain(); g.gain.value = 0.0001;
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) g.connect(p).connect(bus); else g.connect(bus);
    try { s = { g, pan: p, voice: SUSTAINS[name](g), until: 0 }; } catch { return; }
    sustained.set(key, s);
    sweep ??= setInterval(() => {
      const now = performance.now();
      for (const [id, v] of sustained) {
        if (now < v.until) continue;
        sustained.delete(id);
        v.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
        try { v.voice.stop(ctx.currentTime + 0.25); } catch { /* already stopped */ }
      }
      if (!sustained.size) { clearInterval(sweep); sweep = null; }
    }, 60);
  }
  s.until = performance.now() + 150;
  s.g.gain.setTargetAtTime(Math.max(0.0001, clamp01(vol) * s.voice.level), ctx.currentTime, 0.04);
  if (s.pan) s.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), ctx.currentTime, 0.05);
  s.voice.set(k, arm);
}

// ---- beds ------------------------------------------------------------------------------------------------
// The continuous sounds of the arena: ONE shared voice each, however many things feed it.
//   fire      everything that burns: flame jets, mechs and crates alight, the incinerators, the furnace. A roar (a
//             loop of low noise with the turbulence of a flame baked into it), a sub under a big fire, the hiss of a
//             pressurised jet, and crackle (two loops of random pops, sparse and dense). a: how near / bright
//             (0 a furnace across the hall, 1 a jet beside you); b: the share of it that is a thrower's jet.
//   jet       rocket boosters, afterburners, nitro, a rocket blade. a: 1.
//   machine   the foundry's machinery by how near it is. a: the share that is a belt's rollers; b: the share that is
//             the spinner's heavy rotor (the rest is a lift's motor).
//   drive     mechs under way, yours loudest. a: the share that is wheels and tracks (the rest hover); b: speed 0..1.
// hold(bed, key, vol, ...) is one source's share, good for `ms`; every BED_MS each bed's shares are added up: loudness
// 1 - exp(-sum) (two fires are louder than one, twenty are not ten times louder), pan / a / b their weighted means.
// A bed starts when the first share comes, follows smoothly (BED_ATTACK / BED_RELEASE, s) and is torn down once it
// has been silent for BED_IDLE_MS, so an idle arena costs the mixer nothing. Beds are not counted as voices: there
// are at most four, each a handful of nodes.
const BED_MS = 50, BED_IDLE_MS = 1500, BED_ATTACK = 0.09, BED_RELEASE = 0.32;
const BED_WET = { fire: 0.18, jet: 0.12, machine: 0.25, drive: 0.04 };

// The fire's loops, rendered once (about 15 s of samples): `roar` is low noise shaped by two random walks, a fast
// flutter and a slow breathing, made seamless by folding its tail into its head; `sparse` and `dense` are silence
// with pops scattered through it (many faint, few loud; each a few milliseconds of bright noise dying away). The two
// crackle loops are different lengths and play at different rates, so the pattern never comes round the same.
let fireBufs = null;
function fireBuffers() {
  if (fireBufs) return fireBufs;
  const sr = ctx.sampleRate, k = 48000 / sr;
  const make = (secs) => { const buf = ctx.createBuffer(1, Math.round(sr * secs), sr); return [buf, buf.getChannelData(0)]; };
  const [roar, rd] = make(6.3), fold = Math.round(sr * 0.35), len = rd.length;
  let lo = 0, mid = 0, m1 = 0, m2 = 0, t1 = 0.5, t2 = 0.5;
  const every1 = Math.round(512 / k), every2 = Math.round(4096 / k);
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    lo += (w - lo) * 0.06 * k; mid += (w - mid) * 0.35 * k;
    if (i % every1 === 0) t1 = Math.random();
    if (i % every2 === 0) t2 = Math.random();
    m1 += (t1 - m1) * 0.0012 * k; m2 += (t2 - m2) * 0.00015 * k;
    rd[i] = (lo * 3.2 + mid * 0.25) * (0.45 + 0.4 * m1 + 0.5 * m2);
  }
  for (let i = 0; i < fold; i++) { const a = i / fold; rd[i] = rd[i] * Math.sqrt(a) + rd[len - fold + i] * Math.sqrt(1 - a); }
  const pops = (d, perSec, big) => {
    const n = Math.round((d.length / sr) * perSec), room = d.length - Math.round(sr * 0.05);
    for (let j = 0; j < n; j++) {
      const at = Math.floor(Math.random() * room), amp = Math.pow(Math.random(), big ? 2.2 : 3) * (big ? 1 : 0.5) + 0.04;
      const dur = Math.max(8, Math.floor(sr * (0.0015 + Math.random() * Math.random() * (big ? 0.014 : 0.006))));
      let prev = 0;
      for (let i = 0; i < dur; i++) { const w = Math.random() * 2 - 1; d[at + i] += (w - prev) * 0.5 * amp * Math.exp(-i / (dur * 0.28)); prev = w; }
    }
  };
  const [sparse, sd] = make(4.7), [dense, dd] = make(3.1);
  pops(sd, 7, true); pops(dd, 34, false);
  return (fireBufs = { roar, roarEnd: (len - fold) / sr, sparse, dense });
}

const loopOf = (buffer, rate = 1, end = 0) => {
  const s = ctx.createBufferSource();
  s.buffer = buffer; s.loop = true; s.playbackRate.value = rate;
  if (end) s.loopEnd = end;
  return s;
};
const biquad = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
const gainOf = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
const oscOf = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
const startAll = (list) => { for (const n of list) n.start(ctx.currentTime, n.buffer ? Math.random() * Math.min(2, n.buffer.duration * 0.5) : 0); };
const stopAll = (list) => (t) => { for (const n of list) { try { n.stop(t); } catch { /* already stopped */ } } };

const BEDS = {
  fire(out) {
    const B = fireBuffers();
    const roar = loopOf(B.roar, 1, B.roarEnd), lp = biquad('lowpass', 500, 0.6), sub = biquad('lowpass', 120), sg = gainOf(0);
    roar.connect(lp).connect(out); roar.connect(sub).connect(sg).connect(out);
    const hiss = loopOf(noiseBuf), bp = biquad('bandpass', 3000, 0.5), hg = gainOf(0);
    hiss.connect(bp).connect(hg).connect(out);
    const ca = loopOf(B.sparse), cb = loopOf(B.dense, 1.07), hp = biquad('highpass', 500), cag = gainOf(0.4), cbg = gainOf(0);
    ca.connect(cag).connect(hp); cb.connect(cbg).connect(hp); hp.connect(out);
    const all = [roar, hiss, ca, cb];
    startAll(all);
    return {
      level: 0.62, stop: stopAll(all),
      set(a, b, vol) {
        const t = ctx.currentTime, tc = 0.15;
        lp.frequency.setTargetAtTime(260 + 1300 * a * (0.45 + 0.55 * vol) + 500 * b, t, tc);
        sg.gain.setTargetAtTime(vol * (0.8 - 0.3 * a), t, tc);
        hg.gain.setTargetAtTime(0.02 + 0.07 * a + 0.16 * b, t, tc);
        cag.gain.setTargetAtTime((0.25 + 0.75 * a) * (1 - 0.6 * b), t, tc);
        cbg.gain.setTargetAtTime(Math.max(0, vol - 0.3) * a * 0.9, t, tc);
      },
    };
  },
  jet(out) {
    const n = loopOf(noiseBuf), lp = biquad('lowpass', 700, 1.2), bp = biquad('bandpass', 1900, 0.7), bg = gainOf(0.12);
    const flutter = gainOf(0.85), lfo = oscOf('sine', 23), depth = gainOf(0.12);
    lfo.connect(depth).connect(flutter.gain);
    n.connect(lp).connect(flutter); n.connect(bp).connect(bg).connect(flutter);
    const body = oscOf('sawtooth', 52), blp = biquad('lowpass', 160), bodyG = gainOf(0.22);
    body.connect(blp).connect(bodyG).connect(flutter);
    flutter.connect(out);
    const all = [n, lfo, body];
    startAll(all);
    return { level: 0.42, stop: stopAll(all), set(a, b, vol) { lp.frequency.setTargetAtTime(560 + 700 * vol, ctx.currentTime, 0.1); } };
  },
  machine(out) {
    const h1 = oscOf('sawtooth', 49), h2 = oscOf('square', 98.5), hlp = biquad('lowpass', 260), h2g = gainOf(0.3), hg = gainOf(0.3);
    h1.connect(hlp); h2.connect(h2g).connect(hlp); hlp.connect(hg).connect(out);
    const B = fireBuffers();
    const rat = loopOf(B.dense, 0.6), rbp = biquad('bandpass', 1100, 1.2), rg = gainOf(0);
    rat.connect(rbp).connect(rg).connect(out);
    const n = loopOf(noiseBuf), dlp = biquad('lowpass', 300), dg = gainOf(0);
    n.connect(dlp).connect(dg).connect(out);
    const rlp = biquad('lowpass', 220), trem = gainOf(0.55), lfo = oscOf('sine', 1.4), depth = gainOf(0.45), rotG = gainOf(0);
    lfo.connect(depth).connect(trem.gain);
    n.connect(rlp).connect(trem).connect(rotG).connect(out);
    const all = [h1, h2, rat, n, lfo];
    startAll(all);
    return {
      level: 0.3, stop: stopAll(all),
      set(a, b) {
        const t = ctx.currentTime;
        rg.gain.setTargetAtTime(1.6 * a, t, 0.2); dg.gain.setTargetAtTime(0.5 * a, t, 0.2);
        rotG.gain.setTargetAtTime(1.4 * b, t, 0.2); hg.gain.setTargetAtTime(0.3 * (1 - 0.5 * b), t, 0.2);
      },
    };
  },
  drive(out) {
    // hover: a turbine's two-note whine and the air it moves; wheels and tracks: an engine's growl
    const t1 = oscOf('sine', 190), t2 = oscOf('sine', 286), tg = gainOf(0.1), n = loopOf(noiseBuf), nbp = biquad('bandpass', 900, 2), ng = gainOf(0.1), hov = gainOf(1);
    t1.connect(tg); t2.connect(tg); tg.connect(hov); n.connect(nbp).connect(ng).connect(hov); hov.connect(out);
    const e1 = oscOf('sawtooth', 38), e2 = oscOf('square', 19), e2g = gainOf(0.5), elp = biquad('lowpass', 300, 1.5), eng = gainOf(0);
    e1.connect(elp); e2.connect(e2g).connect(elp); elp.connect(eng).connect(out);
    const all = [t1, t2, n, e1, e2];
    startAll(all);
    return {
      level: 0.3, stop: stopAll(all),
      set(a, b) {
        const t = ctx.currentTime, tc = 0.12;
        t1.frequency.setTargetAtTime(170 + 170 * b, t, tc); t2.frequency.setTargetAtTime((170 + 170 * b) * 1.503, t, tc);
        nbp.frequency.setTargetAtTime(800 + 1500 * b, t, tc);
        hov.gain.setTargetAtTime((1 - a) * (0.5 + 0.5 * b), t, tc);
        e1.frequency.setTargetAtTime(36 + 74 * b, t, tc); e2.frequency.setTargetAtTime((36 + 74 * b) * 0.5, t, tc);
        elp.frequency.setTargetAtTime(260 + 520 * b, t, tc);
        eng.gain.setTargetAtTime(1.3 * a * (0.55 + 0.45 * b), t, tc);
      },
    };
  },
};

const beds = new Map();   // name -> { holds: Map(key -> { vol, pan, a, b, until }), node: null | { g, pan, voice, vol }, quietAt }
let bedTimer = null;

function hold(name, key, vol, pan = 0, a = 0, b = 0, ms = 200) {
  if (!Object.hasOwn(BEDS, name)) return;
  let bed = beds.get(name);
  if (!bed) beds.set(name, bed = { holds: new Map(), node: null, quietAt: 0 });
  let h = bed.holds.get(key);
  if (!h) {
    if (!(vol > 0.01) || bed.holds.size >= 24) return;
    bed.holds.set(key, h = { vol: 0, pan: 0, a: 0, b: 0, until: 0 });
  }
  h.vol = Math.max(0, vol); h.pan = pan; h.a = a; h.b = b; h.until = performance.now() + ms;
  bedTimer ??= setInterval(mixBeds, BED_MS);
}

function openBed(name) {
  const g = gainOf(0.0001), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (p) g.connect(p).connect(bus); else g.connect(bus);
  if (room && BED_WET[name]) g.connect(gainOf(BED_WET[name])).connect(room);
  return { g, pan: p, voice: BEDS[name](g), vol: 0 };
}

function mixBeds() {
  const now = performance.now(), live = !!ctx && ctx.state === 'running' && settings.get('volume') > 0;
  let busy = false;
  for (const [name, bed] of beds) {
    let sum = 0, pan = 0, a = 0, b = 0;
    for (const [key, h] of bed.holds) {
      if (now > h.until) { bed.holds.delete(key); continue; }
      sum += h.vol; pan += h.pan * h.vol; a += h.a * h.vol; b += h.b * h.vol;
    }
    const vol = live && sum > 0.01 ? 1 - Math.exp(-sum) : 0;
    if (vol > 0.01 && !bed.node) { try { bed.node = openBed(name); } catch { bed.node = null; } }
    const n = bed.node;
    if (n) {
      const t = ctx.currentTime;
      n.g.gain.setTargetAtTime(Math.max(0.0001, vol * n.voice.level), t, vol > n.vol ? BED_ATTACK : BED_RELEASE);
      n.vol = vol;
      if (vol > 0.01) {
        if (n.pan) n.pan.pan.setTargetAtTime(clampPan(pan / sum), t, 0.12);
        n.voice.set(clamp01(a / sum), clamp01(b / sum), vol);
        bed.quietAt = now;
      } else if (now - bed.quietAt > BED_IDLE_MS || !live) {
        bed.node = null;
        try { n.voice.stop(t + 0.05); } catch { /* already stopped */ }
        setTimeout(() => { try { n.g.disconnect(); } catch { /* gone */ } }, 300);
      }
    }
    if (bed.holds.size || bed.node) busy = true;
  }
  if (!busy) { clearInterval(bedTimer); bedTimer = null; }
}

// For judging a sound without playing it: renders `fn` (which may call play-side building blocks through `api`)
// into an offline context and resolves with its samples. Development only (the browser console, tests in a page).
async function render(secs, fn) {
  const OAC = globalThis.OfflineAudioContext;
  if (!OAC || !ensure()) return null;
  const live = { ctx, bus, front, room, noiseBuf }, off = new OAC(1, Math.round(live.ctx.sampleRate * secs), live.ctx.sampleRate);
  ctx = off; bus = front = off.destination; room = null;
  try {
    await fn({
      cue: (name, ev = {}) => { const g = gainOf(1); g.connect(off.destination); SOUNDS[name](g, ev); },
      cueAt: (name, at, ev = {}) => { const g = gainOf(1); g.connect(off.destination); const real = off.currentTime; Object.defineProperty(off, 'currentTime', { value: at, configurable: true }); try { SOUNDS[name](g, ev); } finally { delete off.currentTime; void real; } },
      bed: (name, steps) => {   // steps: [[t, vol, a, b], ...]
        const g = gainOf(0.0001); g.connect(off.destination);
        const v = BEDS[name](g);
        for (const [t, vol, a = 0, b = 0] of steps) {
          Object.defineProperty(off, 'currentTime', { value: t, configurable: true });
          g.gain.setTargetAtTime(Math.max(0.0001, vol * v.level), t, BED_ATTACK);
          v.set(a, b, vol);
        }
        delete off.currentTime;
      },
    });
    return (await off.startRendering()).getChannelData(0);
  } finally { ({ ctx, bus, front, room, noiseBuf } = live); }
}

export const sound = {
  sustain,
  hold,
  render,
  // Interface and personal cues (hitmark, hurt, confirm...) are always your own.
  play(name, ev = {}, vol) {
    if (name === 'hitmark' && ev.kind === 'fire') { name = 'hitFire'; vol = Math.min(vol ?? 1, 1); }
    else if (name === 'hurt' && ev.e === 'fire' && (ev.amount ?? 0) < FIRE_HIT_CUE) name = 'sear';
    play(name, { mine: 1, ...ev }, vol);
  },
  playFx,
  // Browsers only start audio from a user gesture.
  unlock() {
    if (!ensure()) return;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume().catch(() => {});
  },
  get voices() { return voiceCount(); },
  names: () => Object.keys(SOUNDS),
};

// Any first key or pointer press starts the audio clock, wherever it lands.
if (typeof window !== 'undefined') {
  const unlock = () => sound.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}
