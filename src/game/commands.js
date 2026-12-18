// Chat commands: a line that starts with "/" lands here (game.js _command). One table; each entry is
//   { name, aliases, usage, help, admin?, hidden?, run(game, player, args) }
// run() returns nothing, or throws a string / Error whose message is shown to the player as an error line.
// `admin` commands need an admin account or a connection from this machine. Replies go through game.tell(p, text,
// role): 'system' for answers, 'error' for mistakes; whispers and the two console controls ('cmds', 'clear') are
// chat frames with their own role, which the HUD console (public/js/ui/hud.js) understands.
import { PARTS, normalizeLoadout, randomLoadout } from '../../shared/parts/index.js';
import { MATERIALS } from '../../shared/materials.js';
import { TICK_RATE } from '../../shared/constants.js';

const MAX_BOTS = 64;                   // game.js clamps to the same number
const GOD_TICKS = TICK_RATE * 86400;   // "until this mech dies": invulnerability counts down in ticks
const ROLES = ['player', 'admin'];

export const isTrusted = (p) => p.role === 'admin' || !!p.local;
const may = (p, c) => !c.admin || isTrusted(p);

const usage = (c) => `Usage: /${c.name}${c.usage ? ` ${c.usage}` : ''}`;
const frame = (p, msg) => { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(msg)); };
const label = (p) => `#${p.pid} ${p.name}${p.role === 'admin' ? ' [admin]' : ''}`;

// A player by "@s" / "me", "#pid" or pid, exact name, or an unambiguous start of a name. Throws when there is none.
export function findPlayer(game, me, ref) {
  if (!ref) throw 'Name a player (see /players).';
  if (ref === '@s' || ref === '@self' || ref.toLowerCase() === 'me') return me;
  const all = [...game.players.values()];
  const pid = /^#?\d+$/.test(ref) ? Number(ref.replace('#', '')) : null;
  const byPid = pid != null ? game.players.get(pid) : null;
  if (byPid) return byPid;
  const want = ref.toLowerCase();
  const exact = all.filter((p) => p.name.toLowerCase() === want);
  if (exact.length === 1) return exact[0];
  const starts = all.filter((p) => p.name.toLowerCase().startsWith(want));
  if (starts.length === 1) return starts[0];
  if (exact.length > 1 || starts.length > 1) throw `"${ref}" matches ${(exact.length > 1 ? exact : starts).map(label).join(', ')}. Use the #number.`;
  throw `No player "${ref}" here (see /players).`;
}

// The target named by args[0], or the caller when it is left out.
const targetOr = (game, me, ref) => (ref ? findPlayer(game, me, ref) : me);

function needMech(p) {
  if (!p.mech) throw `${p.name} is not in the arena right now.`;
  return p.mech;
}

// Moves a whole mech by moving every body the same distance, so its joints stay satisfied.
function moveMech(mech, x, y) {
  const dx = x - mech.x, dy = y - mech.y;
  for (const ent of mech.ents) {
    if (ent.gone) continue;
    const b = ent.body, pos = b.getPosition();
    b.setTransform({ x: pos.x + dx, y: pos.y + dy }, b.getAngle());
    b.setLinearVelocity({ x: 0, y: 0 });
    b.setAwake(true);
    ent.dirty = true;
  }
}

// Part and material ids, grouped the way a loadout uses them.
function partIds() {
  const out = { body: [], weapon: [], module: [], material: Object.keys(MATERIALS) };
  for (const [id, P] of Object.entries(PARTS)) if (out[P.meta.slot]) out[P.meta.slot].push(id);
  return out;
}

const buildText = (l) => [l.body, l.material, ...(l.weapons || []).filter((w) => w && w !== 'none'), ...(l.modules || [])].join(' ');

export const COMMANDS = [
  {
    name: 'help', aliases: ['?', 'h'], usage: '[command]', help: 'List the commands, or show how one is used.',
    run(game, p, [name]) {
      if (name) {
        const c = lookup(name.replace(/^\//, ''));
        if (!c || c.hidden || !may(p, c)) throw `No command "/${name.replace(/^\//, '')}". Try /help.`;
        game.tell(p, `/${c.name}${c.usage ? ` ${c.usage}` : ''}  ${c.help}`);
        if (c.aliases?.length) game.tell(p, `Also: ${c.aliases.map((a) => `/${a}`).join(' ')}`);
        return;
      }
      const names = (admin) => COMMANDS.filter((c) => !c.hidden && !!c.admin === admin).map((c) => `/${c.name}`).join(' ');
      game.tell(p, `Commands: ${names(false)}`);
      if (isTrusted(p)) game.tell(p, `Admin: ${names(true)}`);
      game.tell(p, '/help <command> shows usage. Players can be named, #numbered, or @s for yourself. Tab completes.');
    },
  },
  {
    name: 'players', aliases: ['list', 'listplayers', 'who'], usage: '', help: 'Who is in the arena, with the #number each can be addressed by.',
    run(game, p) {
      const all = [...game.players.values()];
      const row = (x) => `${label(x)} ${x.kills}/${x.deaths}`;
      const people = all.filter((x) => !x.bot), bots = all.filter((x) => x.bot);
      game.tell(p, `Players (${people.length}): ${people.map(row).join(', ')}`);
      if (bots.length) game.tell(p, `Bots (${bots.length}): ${bots.map(row).join(', ')}`);
    },
  },
  {
    name: 'whisper', aliases: ['w', 'msg', 'tell'], usage: '<player> <message>', help: 'Send a private message.',
    run(game, p, [ref, ...words]) {
      const text = words.join(' ');
      if (!ref || !text) throw usage(this);
      if (p.user?.chatBanned) throw 'You are muted.';
      const to = findPlayer(game, p, ref);
      if (to.bot || !to.ws) throw `${to.name} cannot read whispers.`;
      const msg = { t: 'chat', role: 'whisper', from: p.name, pid: p.pid, to: to.name, toPid: to.pid, text };
      frame(to, msg);
      if (to !== p) frame(p, msg);
    },
  },
  {
    name: 'all', aliases: ['a', 'global', 'g'], usage: '<message>', help: 'Say something to everyone on the site, not just this arena.',
    run(game, p, words) {
      const text = words.join(' ');
      if (!text) throw usage(this);
      if (p.user?.chatBanned) throw 'You are muted.';
      game.sayAll(p, text);
    },
  },
  {
    name: 'info', aliases: ['whois'], usage: '[player]', help: 'A player\'s role, score and current build.',
    run(game, p, [ref]) {
      const t = targetOr(game, p, ref);
      const kind = t.bot ? 'bot' : t.guest ? 'guest' : t.role;
      game.tell(p, `${label(t)}: ${kind}, ${t.kills} kills, ${t.deaths} deaths, streak ${t.streak} (best ${t.bestStreak}), ${t.mech ? `hull ${Math.ceil(t.mech.hp)}/${t.mech.maxHp}` : 'down'}`);
      game.tell(p, `Build: ${buildText(t.loadout)}`);
    },
  },
  {
    name: 'parts', aliases: ['listparts', 'listcomps'], usage: '', help: 'The part ids /build accepts.',
    run(game, p) {
      const ids = partIds();
      game.tell(p, `Bodies: ${ids.body.join(' ')}`);
      game.tell(p, `Weapons: ${ids.weapon.join(' ')}`);
      game.tell(p, `Modules: ${ids.module.join(' ')}`);
      game.tell(p, `Materials: ${ids.material.join(' ')}`);
    },
  },
  {
    name: 'respawn', aliases: ['s', 'die', 'suicide'], usage: '', help: 'Scrap your mech and come back at a spawn point.',
    run(game, p) {
      if (!p.mech) throw 'You are already down.';
      game.sim.killMech(p.mech, 0, 'command');
    },
  },
  {
    name: 'leave', aliases: ['l', 'quit'], usage: '', help: 'Leave the match.',
    run(game, p) { game.removePlayer(p, 'You left the match.'); },
  },
  {
    name: 'clear', aliases: ['cls'], usage: '', help: 'Clear your console.',
    run(game, p) { frame(p, { t: 'chat', role: 'clear', from: '', text: '' }); },
  },
  // What the console's Tab completion and usage hints run on: asked for once by the HUD, never shown.
  {
    name: 'commands', hidden: true, usage: '', help: '',
    run(game, p) {
      const list = COMMANDS.filter((c) => !c.hidden && may(p, c)).map((c) => ({ name: c.name, aliases: c.aliases || [], usage: c.usage || '', help: c.help, admin: !!c.admin }));
      frame(p, { t: 'chat', role: 'cmds', from: '', text: '', list });
    },
  },

  // ---- admin ----
  {
    name: 'bots', admin: true, usage: `<0-${MAX_BOTS}>`, help: 'Set how many bots are in the arena at once (they queue in from the server\'s bots).',
    run(game, p, [arg]) {
      const n = parseInt(arg, 10);
      if (Number.isNaN(n) || n < 0 || n > MAX_BOTS) throw usage(this);
      game.botTarget = n + game.humans;
      game.system(`${p.name} set the bot count to ${n}.`);
    },
  },
  {
    name: 'kick', admin: true, usage: '<player> [reason]', help: 'Disconnect a player (or remove a bot).',
    run(game, p, [ref, ...why]) {
      if (!ref) throw usage(this);
      const t = findPlayer(game, p, ref);
      if (t === p) throw 'Use /leave to go yourself.';
      const reason = why.join(' ');
      if (t.bot) game.botTarget = Math.max(game.humans, game.botTarget - 1);   // or it would be replaced at once
      game.removePlayer(t, `Kicked by ${p.name}${reason ? `: ${reason}` : '.'}`);
      game.system(`${t.name} was kicked by ${p.name}${reason ? ` (${reason})` : ''}.`);
    },
  },
  {
    name: 'mute', admin: true, usage: '<player>', help: 'Stop a player chatting and whispering until they reconnect.',
    run(game, p, [ref]) { setMuted(game, p, ref, true, this); },
  },
  {
    name: 'unmute', admin: true, usage: '<player>', help: 'Let a muted player chat again.',
    run(game, p, [ref]) { setMuted(game, p, ref, false, this); },
  },
  {
    name: 'clearchat', aliases: ['wipechat'], admin: true, usage: '', help: 'Wipe the chat for everyone: every arena\'s console, the Chat page and the saved history.',
    run(game, p) {
      const chat = game.globalChat?.();
      // The global chat tells every arena (this one too) through Lobbies.sayGlobal; on its own, an arena clears itself.
      if (chat && p.user) chat.clear(p.user);
      else game.clearChat(`Chat was cleared by ${p.name}.`);
    },
  },
  {
    name: 'role', admin: true, usage: `<player> <${ROLES.join('|')}>`, help: 'Set an account\'s role. Saved to the account.',
    run(game, p, [ref, role]) {
      if (!ref || !ROLES.includes(role)) throw usage(this);
      const t = findPlayer(game, p, ref);
      if (t.bot || t.guest || t.user?.id == null) throw `${t.name} has no account; roles belong to accounts.`;
      if (game.accounts && !game.accounts.setRole(t.name, role)) throw `Could not save the role for ${t.name}.`;
      t.role = t.user.role = role;
      game._playersDirty = true;
      game.system(`${t.name} is now ${role === 'admin' ? 'an admin' : 'a player'} (set by ${p.name}).`);
    },
  },
  {
    name: 'kill', admin: true, usage: '<player>', help: 'Destroy a player\'s mech.',
    run(game, p, [ref]) {
      if (!ref) throw usage(this);
      const t = findPlayer(game, p, ref);
      game.sim.killMech(needMech(t), 0, 'command');
      if (t !== p) { game.tell(p, `Destroyed ${t.name}.`); game.tell(t, `${p.name} destroyed your mech.`); }
    },
  },
  {
    name: 'tp', aliases: ['teleport'], admin: true, usage: '<player> <to-player | x y>', help: 'Move a mech to another player or to map coordinates (metres).',
    run(game, p, [ref, a, b]) {
      if (!ref || a === undefined) throw usage(this);
      const t = findPlayer(game, p, ref);
      const mech = needMech(t);
      let x, y, where;
      if (b === undefined) {
        const dest = findPlayer(game, p, a);
        if (dest === t) throw `${t.name} is already there.`;
        const m = needMech(dest);
        x = m.x; y = m.y - 2.5; where = dest.name;   // a little above, not inside
      } else {
        x = Number(a); y = Number(b);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw usage(this);
        where = `${x}, ${y}`;
      }
      const bd = game.map.bounds;
      if (bd && (x < bd.x0 || x > bd.x1 || y < bd.y0 || y > bd.y1)) throw `That is outside the map (x ${bd.x0}-${bd.x1}, y ${bd.y0}-${bd.y1}).`;
      moveMech(mech, x, y);
      game.tell(p, `Teleported ${t.name} to ${where}.`);
      if (t !== p) game.tell(t, `${p.name} teleported you.`);
    },
  },
  {
    name: 'where', aliases: ['pos'], admin: true, usage: '[player]', help: 'A mech\'s map coordinates, for /tp.',
    run(game, p, [ref]) {
      const t = targetOr(game, p, ref);
      const m = needMech(t);
      game.tell(p, `${t.name} is at ${m.x.toFixed(1)}, ${m.y.toFixed(1)}.`);
    },
  },
  {
    name: 'heal', admin: true, usage: '[player]', help: 'Restore a mech\'s hull and energy.',
    run(game, p, [ref]) {
      const t = targetOr(game, p, ref);
      const m = needMech(t);
      m.hp = m.maxHp;
      m.energy = m.maxEnergy * (m.battery.blowAt <= 1 ? 0.5 : 1);   // a battery that explodes when full is only half filled
      game.tell(p, `Repaired ${t.name}.`);
      if (t !== p) game.tell(t, `${p.name} repaired your mech.`);
    },
  },
  {
    name: 'god', admin: true, usage: '[player]', help: 'Toggle invulnerability for a mech\'s current life (falling out of the map still kills).',
    run(game, p, [ref]) {
      const t = targetOr(game, p, ref);
      const m = needMech(t);
      const on = !(m.invuln > GOD_TICKS / 2);
      m.invuln = on ? GOD_TICKS : 0;
      game.tell(p, `${t.name} is ${on ? 'invulnerable until destroyed' : 'vulnerable again'}.`);
      if (t !== p) game.tell(t, `${p.name} made you ${on ? 'invulnerable' : 'vulnerable again'}.`);
    },
  },
  {
    name: 'build', aliases: ['give', 'setcomps', 'loadout'], admin: true, usage: '<player> [part ids...]',
    help: 'Rebuild a mech on the spot with the named parts (see /parts); no parts gives a random build.',
    run(game, p, [ref, ...ids]) {
      if (!ref) throw usage(this);
      const t = findPlayer(game, p, ref);
      if (t.bot) throw 'Bots pick their own builds.';
      let loadout;
      if (!ids.length) loadout = normalizeLoadout(randomLoadout());
      else {
        const known = partIds();
        const bad = ids.filter((id) => !PARTS[id] && !MATERIALS[id]);
        if (bad.length) throw `Unknown part${bad.length > 1 ? 's' : ''}: ${bad.join(', ')}. See /parts.`;
        const of = (slot) => ids.filter((id) => known[slot].includes(id));
        const body = of('body').pop(), material = of('material').pop(), weapons = of('weapon'), modules = of('module');
        const want = { ...t.loadout };
        if (body) want.body = body;
        if (material) want.material = material;
        if (weapons.length) want.weapons = [weapons[0], weapons[1] || 'none'];
        if (modules.length) want.modules = modules;
        loadout = normalizeLoadout(want);
      }
      if (t.mech) {
        // Same life, new parts: swap the mech where it stands (no death, no score).
        const x = t.mech.x, y = t.mech.y;
        t.mech.destroy();
        t.mech = null;
        t.nextLoadout = loadout;
        game._spawn(t);
        moveMech(t.mech, x, y);
      } else {
        t.loadout = loadout;
        t.nextLoadout = null;
        game._playersDirty = true;
      }
      game.tell(p, `${t.name} now runs: ${buildText(loadout)}`);
      if (t !== p) game.tell(t, `${p.name} changed your build to: ${buildText(loadout)}`);
    },
  },
];

function setMuted(game, p, ref, muted, cmd) {
  if (!ref) throw usage(cmd);
  const t = findPlayer(game, p, ref);
  if (t.bot || !t.user) throw 'Bots do not chat.';
  t.user.chatBanned = muted;
  game.tell(p, `${t.name} is ${muted ? 'muted' : 'no longer muted'}.`);
  if (t !== p) game.tell(t, muted ? `${p.name} muted you.` : `${p.name} unmuted you.`);
}

const BY_NAME = new Map();
for (const c of COMMANDS) for (const n of [c.name, ...(c.aliases || [])]) {
  if (BY_NAME.has(n)) throw new Error(`chat command "/${n}" listed twice`);
  BY_NAME.set(n, c);
}
export const lookup = (name) => BY_NAME.get(String(name || '').toLowerCase()) || null;

// parts: the line after the "/", split on spaces.
export function runCommand(game, p, parts) {
  const [name = '', ...args] = parts;
  const c = lookup(name);
  // An admin command looks like no command at all to someone who may not run it.
  if (!c || !may(p, c)) return game.tell(p, `Unknown command${name ? ` "/${name.slice(0, 24)}"` : ''}. Try /help.`, 'error');
  try {
    c.run(game, p, args);
  } catch (err) {
    if (typeof err !== 'string') console.warn(`/${c.name} from ${p.name} failed:`, err);
    game.tell(p, typeof err === 'string' ? err : `/${c.name} failed: ${err?.message || err}`, 'error');
  }
}
