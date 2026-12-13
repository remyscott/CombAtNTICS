# Combantics

A server-authoritative 2D physics combat arena. Build a robot in the hangar (a body, a hull material, a
reactor and battery, up to two weapons and two modules, inside a points budget), drop into one shared
lobby, and hit things until they break. Damage comes from the physics: how hard a blade, a bullet, a crate or a
wrecking ball actually struck. Everything a mech does costs energy, movement included; guns run on ammunition
instead.

The lobby is a run: everyone starts with 2 points to build with. Every death sends you back to the hangar with
one more, up to 15. A kill adds the level of the mech you destroyed (the points it was built with) divided by
your own mech's level to your score, which is what the scoreboard ranks; it buys nothing. Dying in a level 15 mech ends the run: your score
is announced and you start over at 2.

After every death the hangar opens under a band saying which life is next, how many are left, a pip per life of
the run (its kills, filled by what it scored), how the last life went and the run's pace against your rating. The
end of a run brings up the run report: the totals, the rating before and after and why it moved that far, and every
life side by side ([debrief.js](public/js/ui/debrief.js)).

Node, Express, `ws`, SQLite (better-sqlite3), planck.js for physics, Phaser 4 for drawing.

## Run

    npm install
    npm start            # http://localhost:3000   (PORT to change)
    npm run dev          # same, restarting on file changes
    npm test

Open the page, play as a guest or make an account, pick a loadout, drop in. Bots fill the lobby to 8 players.
Settings → Hitboxes draws every physics shape over the game.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000). |
| `DB_FILE` | SQLite file (default `data/game.db`). |
| `BOTS` | Population the bots fill up to (default 7 bots alongside you; `0` for none). |
| `TRUST_PROXY` | Proxy hops to trust for client IPs when behind a reverse proxy. |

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
WASD move · W also jumps (bodies that can) · Space steady: brakes a sword, or with no sword slows the guns' aim for fine adjustment; scoped guns (Heavy, Cannon, Howitzer, Sniper, Anti-Materiel Rifle, Pulse) show a laser sight and the camera slides out towards the cursor, further the further it is from you · Shift dash · C shield · V repair nanobots ·
left / right mouse fire weapon 1 / 2 · R reload ·
sword clockwise → / E · counter-clockwise ← / Q · brake Space / ↓ / F · hold X boost (a rover's nitro) ·
Enter or / chat · Tab scoreboard · Esc hangar

Parts (`shared/parts/index.js` is the registry; other files in `shared/parts/` are parked):
Every tree has variants (own one node) and mods (`meta.mods`: fit any number, stored in `loadout.mods`). Only a short list of plain, always-on mods is on offer (`OFFERED_MODS` in `shared/parts/index.js`); the rest are parked: their code and tests stay, but no build can fit one.

Power has nothing to set. A powered part (thrusters, blades, beams) runs at a level that follows the battery's charge: full output with the battery full, down to half for movement and 15% for weapons when it is empty, and what it draws falls with the square of that level. With the battery empty, movement is fed from the reactor first. Only an Unstable Battery charges past full, and it runs everything above its rating as it does, until it blows at 150%.

- Bodies: Hover Sphere → High-Output → Overthrusters, → Gravity Anchor (falls the way you point it). Platformer → Spring Leg → Pogo, → Jump Jets → Jetpack, → Spider Legs (walls and ceilings). Rover (hold boost for nitro) → Monster Truck → Crusher, → Dragster, → Treads, → Unicycle.
- Melee: Sword → Big Sword → Greatsword.
- Ballistic: Gun → SMG → Minigun → Vulcan, SMG → Akimbo, → Shotgun → Sawed-Off, Dragon's Breath or Ultra Shotgun → Ultra Ultra Shotgun, → Heavy → Cannon → Howitzer → Mortar, → Sniper → Anti-Materiel Rifle → Railgun.
- Energy: Plasma Pistol → Scatter, Bouncing, → Beam → Prism, Cutting Torch, Leech, Tractor, → Pulse (a charged lance) → Pulse Repeater, Lance, Atomizer, Nova.
- Modules (two slots, one per family): Dash → Blink → Phase Blink, → Ram Dash. Shield Generator (a deflector field) → Hardened → Fortress, → Mirror Field, → Riot Plate. Repair Nanobots → Swarm → Hive, → Scavenger, → Vampire Nanites. Titanium Core → Tungsten → Depleted Uranium, → Gyro, Hollow, Reactive, Magnetic.
- Systems: reactors Thorium → Plutonium → Cesium or Fusion, → Dynamo, → Astrophage; batteries Cell → Capacitor → Supercapacitor, → Leaky, → Unstable → Extremely Unstable, → Flywheel. Materials: steel, aluminium, silicone, titanium, tungsten, gold, plastic, glass.
- Size: 2 points a step up (1.25× in every dimension, hull as the square); the Small Frame (0.8×) gives a point back.

Each family's mods and measured numbers are in its part file's header and in `test/mods-*.test.js`.

## How it fits together

    shared/          runs on the server AND in the browser
      sim/sim.js       planck world, entities, contact damage, explosions, kill credit
      sim/mech.js      a robot assembled from a loadout
      parts/           every body, module and weapon; parts/index.js is the registry
      kinds.js         entity kinds: one kind = one rigid body's shapes, physics and look
      materials.js     body materials
      maps.js props.js arena geometry and furniture
      protocol.js      the wire format (documented at the top of the file)
    src/             server
      server.js        HTTP + WebSocket entry point
      game/game.js     the lobby: tick loop, players, respawns, scoring, snapshots
      game/bots.js     bot brains
      accounts.js http.js passwords.js db.js   accounts, guests, sessions
    public/          browser
      js/client.js     socket, interpolation, client-side prediction
      js/scene.js      Phaser scene
      js/render/       procedural metal textures, lighting, live reflections
      js/ui/           gate, hangar, HUD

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

The hangar, the bots, the renderer and the protocol all read the registry, so nothing else needs editing.
`test/parts.test.js` exercises every registered part automatically.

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
