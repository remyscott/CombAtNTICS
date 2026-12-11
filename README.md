# Combantics

A server-authoritative 2D physics combat arena. Build a robot from a body, a material, a module and up to two
weapons, drop into one shared lobby, and hit things until they break. Damage comes from the physics: how hard
a blade, a crate or a wrecking ball actually struck.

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

Chat commands: `/respawn`, and for admins or anyone connecting from the server's own machine, `/bots <0-16>`.
`npm run make-admin -- <username>` makes an account an admin.

## Controls

Defaults (all rebindable under Settings → Edit keys, saved per browser; Esc is fixed):
WASD move · Space jump (on floating bodies it brakes the sword) · Shift dash ·
sword clockwise → / E / left mouse · counter-clockwise ← / Q / right mouse · brake ↓ / F ·
Enter chat · Tab scoreboard · Esc hangar

For now only the sword and the dash are selectable; the other modules and weapons are parked
(their files are in `shared/parts/`, unlisted in `shared/parts/index.js`).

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
