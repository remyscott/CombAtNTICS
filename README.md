# Combantics

A server-authoritative 2D physics combat arena. Build a robot in the hangar (a body, a hull material, a
reactor and battery, up to two weapons and two modules, inside a points budget), queue into a lobby from the
lobby page, and hit things until they break. Damage comes from the physics: how hard a blade, a bullet, a crate or a
wrecking ball actually struck. Everything a mech does costs energy, movement included; guns run on ammunition
instead.

The lobby is a run: everyone starts with 2 points to build with. Every death sends you back to the hangar with
one more, up to 15. A mech's hull grows with its level for free: +8% of the whole build's hull for each level above 2
(`levelHull` in [upgrades.js](shared/upgrades.js)), so ×2.04 at 15. A kill adds the level of the mech you destroyed (the points it was built with) divided by
your own mech's level to your score, which is what the scoreboard ranks; it buys nothing. Dying in a level 15 mech ends the run: your score
is announced and you start over at 2.

Every screen says where the run stands ([runtrack.js](public/js/ui/runtrack.js)): the hangar between lives and the HUD
count the lives with a pip each, the final life is called out, and the death that ends a run says so. The
end of a run brings up the run report: the points going back to the start and what is kept, the totals, the rating before and after and why it moved that far, and every
life side by side ([debrief.js](public/js/ui/debrief.js)).

Node, Express, `ws`, SQLite (better-sqlite3), planck.js for physics, Phaser 4 for drawing.

### Cosmetics

Every run earns account XP (`shared/cosmetics.js` xpForRun: 100 for finishing it, 15 a kill, 25 a point of score; a
run left part way keeps its kills and score). XP climbs a track of 55 named tiers and then pack tiers (`PACKS`: a claim draws one item of the pack's pool that the pilot does not own, at random; migration 012 keeps the draw); the first comes with the first finished
run. A tier reached is claimed on the Cosmetics page ([cosmetics.js](public/js/ui/cosmetics.js)), which puts its
items in the inventory; a service record does the same for runs finished and lifetime kills. One item is worn per
slot: the **account colour** (the mech's reactor light, its light and name tag, and the site's accent: the `--cold`
tokens are rewritten from it; the last tier's Reactor Cycle runs round the colour wheel in the arena), **weapon paint**
(a finish over the weapons), **hull finish** (no rust, polished, or battle-worn, over the whole mech), **name style**
(the name over the mech, in chat, on the scoreboard, in the kill feed and on the leaderboard: [nametag.js](public/js/ui/nametag.js)),
**kill-feed tag** (a sigil before the name in the feed), **light colour** (the indicator lights on guns and fittings),
**trail**, **wreck effect**, **kill mark** (on the wrecks the pilot makes), **decal** (a sigil on the core), **pattern**
(hex plating, camo, carbon, stripes, tread plate over every part) and **level badge** (how the level number is drawn). **Emotes** are owned, not worn: the Emote key (T) opens a picker
of every one the pilot has, said over their mech (`emote` messages, one every 1.5 s). The end of a run opens the run-over screen: the XP it earned
counting up the track, any reward it reached, the run's report, then Back to lobby or Run again.
`GET /api/cosmetics`, `POST /api/cosmetics/claim { reward }`, `PUT /api/cosmetics/equip { slot, item }` (accounts only;
migration 006). Guests see their XP but do not keep it.

## Run

    npm install
    npm start            # http://localhost:3000   (PORT to change)
    npm run dev          # same, restarting on file changes
    npm test

Open the page, play as a guest or make an account, queue into a lobby, pick a loadout, drop in. Bots fill the lobby to 7 pilots.
Settings → Hitboxes draws every physics shape over the game.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000). |
| `DB_FILE` | SQLite file (default `data/game.db`). |
| `BOTS` | Population the bots fill the default lobby up to (default 7, counting you; `0` for none): how many bots are in the arena at once. |
| `BOT_ROSTER` | How many distinct bots there are, server-wide (default 24; never fewer than `BOTS`). The owner can change it live from the Play page (Bots, under the lobby list); that number is kept and wins over this. Each has a fixed name, personality and build; the ones not playing wait on a bench and come in, the one out longest first, as others finish their runs. |
| `CAPACITY` | Most people at once in the default lobby (default 16; bots do not count). |
| `EVENTS` | Event lobbies to switch on, by id (`EVENTS=heavy-metal,scrap-rush`, or `all`). None by default. |
| `LOBBY_CONFIG` | A JSON file `{ "events": [...] }` that replaces the declared events (see below). |
| `TRUST_PROXY` | Proxy hops to trust for client IPs when behind a reverse proxy. |

### Chat and presence

One global chat ([chatpage.js](public/js/ui/chatpage.js), [src/chat.js](src/chat.js)), on the Chat page and docked beside
the lobbies on Play. Its toolbar counts who is on the site and how many are playing, and opens the list; beside a name,
the arena that pilot is in now, as a key that joins it. The global chat is heard in every arena too: the match console
shows it as `All` lines, and its prompt switches between `Lobby` (this arena) and `All` (everyone) with Tab or a click,
or `/all <message>`. Between lives the console comes along into the hangar (a click on its prompt opens it). The arena
console keeps to people: bots joining, leaving, changing builds or ranks are not said, nor are streaks (the announcer
and banners call those); talk stays up 25 s, notices 7 s.

### Lobbies and events

The page goes gate → site shell → game. The shell ([shell.js](public/js/ui/shell.js)) is a sidebar (Play, Hangar,
Leaderboard; at its foot the pilot's rank card, which opens their profile, and Settings; it narrows to an icon rail,
and is a drawer under a top bar on narrow screens) beside one page. Pages carry no headings: the lit nav item says
where you are. Play ([lobby.js](public/js/ui/lobby.js)) has a compact row per running lobby (its map drawn small from
`shared/maps.js`, people online out of its capacity and the bots beside them, the run's rules, who leads, a Queue key)
in a column narrow enough that each Queue key stays beside its lobby. Event lobbies, when one is switched on, are rows
like any other. Leaderboard ([leaderboard.js](public/js/ui/leaderboard.js)) is one table the width and height of the
page with every ranked pilot (bots too): place, pilot, rating, runs, best run and the build it ended with, sortable by
rating or best run; your own row is lit and pinned under the table while it is out of view; a row opens that pilot's
profile. Only the rows in view are drawn, so thousands stay smooth. The profile ([profile.js](public/js/ui/profile.js))
shows the rank, the numbers, the best run with its build, and the recent runs; the account itself (change password,
sign out everywhere else, sign out, delete) is the Account group of Settings ([overlays.js](public/js/ui/overlays.js)),
where a guest finds Create account. Queue takes you to the hangar for that lobby, beside the sidebar on its rail;
Drop in joins it and the shell goes. Leave match comes back to Play; between lives you stay in the hangar as before.
`GET /api/lobbies` is polled every 5 s while Play is on screen.

The boards are served a page at a time: `GET /api/ranks?limit=&offset=` (limit 1 to 500, default 10) answers
`{ ranks: [{ place, name, rating, runs, bot, best: { score, kills, at, loadout } | null }], offset, total }`, and
`GET /api/runs?limit=&offset=` answers `{ runs: [{ name, score, kills, bot, loadout }], offset, total }`. A run keeps
the build it ended with (`runs.loadout`, migration 005, JSON of at most 2 KB; older runs have none).

The server runs one Game per lobby behind an id ([lobbies.js](src/game/lobbies.js)): each has its own sim, players,
bots, snapshots and commands; the best-runs board is one board for the server, and an account is in one lobby at a time.
By default there is exactly one, `main`, running exactly as the single arena always did. Events are extra lobbies
declared in [lobby-config.js](src/game/lobby-config.js) (two examples are there, both off): an id and name, a map, bots,
capacity, the run's `startPoints` / `maxPoints`, `ranked` (false keeps its runs off the rating and the board), and an
`event` with a title, blurb, modifier chips and either `startsAt` / `endsAt` or a weekly UTC `schedule`. Before its
window an event is listed (on Play) as not open yet and cannot be joined; while it is open it has its own arena; when it closes,
everyone in it is sent back to the lobby page. Switch one on with `enabled: true`, the `EVENTS` variable, or a
`LOBBY_CONFIG` file.

The browser joins with `/ws?lobby=<id>` (no id: the default lobby); a lobby that is closed, not open yet or full
answers with `kicked` and the reason. `welcome` names the lobby and its rules (`shared/protocol.js`).

Chat is a console: Enter (or `/` to start a command) opens it, Up/Down recall history, Tab completes.
`/help` lists the commands you may run (`src/game/commands.js`); admins and anyone connecting from the server's
own machine get the rest (`/bots`, `/kick`, `/tp`, `/heal`, `/build` ...).
`npm run make-admin -- <username>` makes an account an admin.

## Controls

The Foundry is dressed in more than rusty plate: a poured-concrete shell with moss on its ledges, timber scaffold
decks for the outer towers (with galvanised poles and braces behind them), painted steel in the centre, wooden
crates and a few heavier steel ones. Finishes are a `finish` on a map solid or prop kind (`metal`: steel, wood,
concrete, painted, galvanised…; `rust`; `moss`), baked by [textures.js](public/js/render/textures.js).

The Foundry has machinery too. On each side a hopper drops crates onto a conveyor belt along the floor (a map solid
with `conveyor`: m/s, run by both sims so prediction agrees); the belt tips them, and anyone who rides it too far,
through a slot into a tunnel under the floor, where a second belt feeds the incinerator (it sears whatever is inside
it four times a second). Steam vents on the first terrace and the long low deck blast everything over them up through
the holes in the road every few seconds. Tyres, ingots, pipes, gas bottles and mine carts lie about, and pipes, a
silo, gears, scaffold legs, railings and hanging chains fill the background (`decor`, each piece with its own finish;
`ambient` keeps the furnace sparking and the chimney smoking).

A destroyed mech leaves its pieces behind: every part becomes a loose, rusted prop of the same shape
([wrecks.js](shared/wrecks.js)), thrown apart from the hull, breakable, and cleared after 50 s (at most 90 lie about).

Defaults (all rebindable under Settings → Edit keys, saved per browser; Esc is fixed):
WASD move · W also jumps (bodies that can) · Space steady: brakes a sword, or with no sword slows the guns' aim for fine adjustment, holds them still however the mech is thrown about and brakes a rover; scoped guns (Heavy, Cannon, Howitzer, Sniper, Anti-Materiel Rifle, Railgun, Pulse, Lance, Atomizer) show a laser sight down the path the shot will take (it curves down as the round falls; [ballistics.js](shared/ballistics.js), [sights.js](public/js/sights.js)), yours green and everyone else's red, so you can see yourself being aimed at, and the camera slides out towards the cursor, further the further it is from you ·
action keys Shift / F / V / Q (Action 1 to 4) for the modules · N cycles which module is on which action key ·
left / right mouse fire weapon 1 / 2 · R reload ·
sword clockwise → / E · counter-clockwise ← / Z · brake Space / ↓ · hold X boost (a rover's nitro) ·
Enter or / chat · Tab scoreboard · Esc hangar

Modules have no keys of their own. The modules a build carries that need a key (every one but
Vampire Nanites, which is passive) take the action keys in slot order: the first gets Action 1, the second Action 2.
N moves each one to the next action key (with two modules it swaps them); every build remembers its own order, in
this browser by the build's name. The HUD's keycaps, the hangar's control list and the controls editor all follow it.
The input sent to the server is unchanged: the browser turns "Action n held" into the button bit of the module on
Action n ([shared/actionkeys.js](shared/actionkeys.js)), so the server, the bots and prediction read the same bits
as before.

Parts (`shared/parts/index.js` is the registry; other files in `shared/parts/` are parked):
Every tree has variants (own one node) and mods (`meta.mods`: fit any number, stored in `loadout.mods`). What each part offers is a list of its own (`OFFERS` in `shared/parts/offers.js`): plain, always-on mods that do something for that very part. A variant defines its parent's mods too but offers only what is on its own list; a mod on no list is parked: its code and tests stay, but no build can fit one.

Power has nothing to set. A powered part (thrusters, blades, beams) runs at a level that follows the battery's charge: full output with the battery full, down to half for movement and 15% for weapons when it is empty, and what it draws falls with the square of that level. With the battery empty, movement is fed from the reactor first. Only an Unstable Battery charges past full, and it runs everything above its rating as it does, until it blows at 150%.

- Bodies: Hover Sphere → High-Output → Overthrusters, → Gravity Anchor (falls the way you point it). Platformer → Spring Leg → Pogo, → Jump Jets → Jetpack, → Spider Monkey (id spiderLegs: four arms that throw it off walls and ceilings). Rover (hold boost for nitro) → Monster Truck → Crusher, → Dragster, → Treads, → Unicycle.
- Melee: Sword → Big Sword → Greatsword → Meteor Blade, → Katana → Nodachi → Thousand Cuts, Katana → Twin Katana, → Arm Blade → Titan Arm → Piston Arm.
- Ballistic: Gun → SMG → Minigun → Vulcan, SMG → Akimbo → Twin Miniguns, → Shotgun → Sawed-Off, Scrap Cannon, Dragon's Breath (→ Flamethrower → Inferno Lance) or Ultra Shotgun → Ultra Ultra Shotgun, → Heavy → Cannon → Howitzer, Heavy → Buzzsaw Launcher → Ripper, → Sniper → Anti-Materiel Rifle → Railgun.
- Energy: Plasma Pistol → Scatter → Plasma Gatling, → Bouncing, → Sine Wave, → Ball Lightning → Storm Cell, Chain Lightning, Gargantua, → Beam → Annihilator, Prism, Cutting Torch, Leech, Tractor, → Pulse (a charged lance) → Pulse Repeater, Lance, Atomizer, Nova.
- Modules (two slots, one per family): Dash → Blink → Phase Blink, → Ram Dash. Shield Generator (a deflector field) → Hardened → Fortress, → Mirror Field, → Riot Plate. Repair Nanobots → Swarm → Hive, → Scavenger, → Vampire Nanites. Grappling Hook (hook the map, a crate or a mech; reel in, swing, leash) → Harpoon. Aegis Plate (a physical plate that follows the cursor and stops rounds, bolts and beams; hold to brace). Electromagnet (hold: hauls what is in front of you in). Rocket Booster (hold: thrust at the cursor). Cloak.
  Actives ([modules/actives.js](shared/parts/modules/actives.js), [dashactives.js](shared/parts/modules/dashactives.js); effects in [activefx.js](public/js/activefx.js)): no energy, only a cooldown, on the key of the slot they sit in (`BTN.ACT0/ACT1`). Dash slot: Afterimage, Slam, Recall. Module slot: Field Burst, Overcharge (`Mech.dealtK`), Emergency Patch, EMP (`Mech.jam`), Saw Ring.
  How they look ([render/modlooks.js](public/js/render/modlooks.js), [modfx.js](public/js/modfx.js)): modules without a body of their own are fittings bolted onto the core (slot 0 on its left flank, slot 1 mirrored on its right, the armor plate low in the middle), one silhouette and material per family (a horseshoe magnet, a rocket pod, an emitter mast with an orb, a nanobot canister, a winch drum); each dash variant has its own fin. What they do is textured: a shield bubble at the field's true radius, nanobots orbiting and diving into the hull, the electromagnet's cone fading out at its true range with light running inwards and a tether to each thing it holds (FLAG.MAGNET while it pulls), the booster's jet, a flame kick for a dash and a streak for a blink.
- Systems: reactors Thorium → Plutonium → Cesium or Fusion, → Astrophage; batteries Cell → Capacitor → Supercapacitor, → Unstable → Extremely Unstable. Hull materials, one tree: Steel → Aluminium → Titanium, → Gold, → Glass. Armor Plating: up to 6 steps of +15% hull and +0.35 kg each, a point a step (the +8% hull a level multiplies on top).
- Size: 2 points a step up (1.25× in every dimension, hull as the square); the Small Frame (0.8×) gives a point back.

Each family's mods and measured numbers are in its part file's header and in `test/mods-*.test.js`.

## How it fits together

    shared/          runs on the server AND in the browser
      sim/sim.js       planck world, entities, contact damage, explosions, kill credit
      sim/mech.js      a robot assembled from a loadout
      sim/decks.js     platforms you can drop through: what holds a mech up and what lets it by
      parts/           every body, module and weapon; parts/index.js is the registry
      kinds.js         entity kinds: one kind = one rigid body's shapes, physics and look
      materials.js     body materials
      maps.js props.js arena geometry and furniture
      terrain/         the Drift's rock as a density field: marching-squares meshing in chunks, and digs (map.drift.dig; the `dig` message in protocol.js)
      drift.js         the Drift's endless strip; biomes/ has a file to a biome (its ground, its things), and a README on adding one
      protocol.js      the wire format (documented at the top of the file)
    src/             server
      server.js        entry point; app.js: the HTTP routes and the WebSocket endpoint
      game/lobbies.js  the lobby registry (lobby-config.js declares the events)
      game/game.js     one lobby's arena: tick loop, players, respawns, scoring, snapshots
      game/bots.js     bot brains
      accounts.js http.js passwords.js db.js   accounts, guests, sessions
      weapon-stats.js  per-weapon telemetry (damage, kills, deaths, time alive by level band): GET /api/weapon-stats
    public/          browser
      js/client.js     socket, interpolation, client-side prediction
      js/scene.js      Phaser scene
      js/warm.js       from the first shell page on: boots Phaser hidden, bakes the picked lobby's map and the fitted build ahead (?perf logs it)
      js/render/       procedural metal textures, lighting, live reflections; store.js keeps them all session
      js/ui/           gate, shell (sidebar + pages), lobby, leaderboard, hangar, HUD, settings and profile

**Netcode.** The server steps physics at 60 Hz and sends a snapshot of everything that moved at 30 Hz. Other
players and objects are drawn 100 ms in the past, interpolated between snapshots. Your own robot is drawn in
the present: the browser runs the same part code on your inputs, and each snapshot rewinds it to the server's
state and replays the inputs the server had not yet seen. Nearby objects exist in that local simulation as
ghosts, so hitting a crate is predicted too. `test/netcode.test.js` runs the real server and the real client
against each other with simulated latency.

## Adding a part

1. Make a file in `shared/parts/bodies/`, `modules/` or `weapons/`. Start from `weapons/sword.js` (melee),
   `weapons/boltgun.js` (ranged) or `modules/dash.js`.
2. Define the rigid bodies it needs with `defineKind()`. Shapes carry their own damage multiplier and finish.
3. Export a class extending `Part` with a static `meta`, a `build()` that creates its bodies and joints, and a
   `step()` that turns input into forces. The rules that keep prediction honest are at the top of
   `shared/parts/part.js`.
4. Add it to the list in `shared/parts/index.js`.
5. Give it a row in `shared/parts/offers.js` with the mods that do something for it. A part with no row offers none.
6. Draw its icon in `public/js/ui/icons.js` (`test/icons.test.js` wants a different one for every part).
7. A gun: pick the voice of its shot in `SHOT_BY_WEAPON` in `public/js/sound.js`, or it gets the plain one.
8. Put it in a bot build (`_archetypes` in `src/game/bots.js`), or no bot will ever carry it.
9. A weapon: look at its mastery skins and correct them (the `weapon-mastery-skins` skill).
10. Add it to the trees under Controls above, and to `public/js/changelog.js`.

The hangar, the renderer and the protocol read the registry. `test/parts.test.js` exercises every registered part
automatically.

## Deploying on Render

Create a Web Service from this repo with:

| Setting | Value |
|---|---|
| Branch | `remake` |
| Runtime | Node |
| Build command | `npm ci --omit=dev` |
| Start command | `npm start` |
| Health check path | `/` |
| Environment | `NODE_VERSION=22`, `TRUST_PROXY=1`, optionally `BOTS=7` |

Pick the region nearest the players; it cannot be changed later. Accounts live in a SQLite file, which the free
plan wipes on every deploy and restart: to keep them, use a paid plan, add a disk mounted at `/var/data` and set
`DB_FILE=/var/data/game.db`.

## Credits

Announcer voice lines (`public/audio/announcer/`): "Announcer kill sounds" by TripleSnail, recorded by Antti Saari
and edited by TripleSnail, licensed [CC-BY 3.0](https://creativecommons.org/licenses/by/3.0/), from
[OpenGameArt](https://opengameart.org/content/announcer-kill-sounds). Trimmed and converted to Ogg; the game plays
them slightly sped up.
