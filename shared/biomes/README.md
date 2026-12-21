# A biome of the Drift

Each biome is four files, and everything peculiar to it belongs in them:

| File | What |
|---|---|
| `shared/biomes/<id>.js` | `biome`: how it generates. `look`: finishes, lamps, air. Pure: imports only `cells.js` and `finishes.js` |
| `shared/biomes/<id>.parts.js` | its own entity kinds (`defineKind`), `makers`, `props`. Imports `partkit.js`, `../kinds.js`, planck |
| `public/js/render/biomes/<id>.js` | what the browser draws beyond its kinds |
| `test/biomes/<id>.test.js` | its tests |

`node scripts/drift-sheet.js <id> out.png` draws it from the real sim (`all`: every biome, to compare outlines).
`combantics-drift-biome` in `.claude/launch.json` runs a lobby of nothing but each biome; `DRIFT_ONLY=<id>` makes any server's Drift
all that biome.

## Generation (`biome`)

The plain fields are at the foot of [drift.js](../drift.js). Beyond them:

- `relief` 0 to 1: how hilly its road is. `cutters`: which shared landforms run through it, of `bore` `fault` `duct`
  `tube` `crater` `wedge` `fall`. Every biome taking all seven is what made them look alike: take few.
- `tile(t)` draws one 14 by 28 or 28 by 14 cell tile in place of `arch`. `t`: `w h`, `a` (row by row: 1 rock, 0 air, or a
  cell of `cells.js`), `put(x, y, v)` `rect(x0, y0, x1, y1, v)` `disc(cx, cy, r2)` (all keep off the rim), `doors`
  `[x, y]` (each must be joined to the rest), `hubs` (two points; the road runs by them when `onRoad`), `link(fn)`,
  `worm(x, y, tx, ty, r2)` `ortho(x, y, tx, ty, half)`, `bay()`, `build(arch)` (draw a shared one to start from),
  `r()` `r.int(a, b)` `r.pick(list)`.
- `hallCell(g, x, y, ry, kit)` is its wide open hall in place of the shared one for `hall`: a cell, or -1 to leave what
  is there. `g`: `x0 x1 top fy mid i`; `ry` the road's height. At least half open, and over the road.
- `pieces: { name: (p, x, y, cur, kit) => cell | -1 }`, named in `sets`: set pieces, within 23 cells of `p.cx`; `p.fl` is
  the road's floor. Walls should replace rock only.
- `cut(x, y, cur, c, kit)` its own landform, after the shared cutters: returns the cell (`cur` to leave it). `c.ry` is
  the road's height, `c.k` the square.
- `dress(d, kit)` its ground, one square at a time: `d.k X0 wet` (the flood's row) `at(x, y)` (undressed, neighbours too) `get` `set(x, y, m)`
  (refuses anything that would open, shut or endanger a way through).
- `features(f, kit)` its own things, with first pick of the square: `put(feature, x, y)`, `floors` `ceils` (`[x, y]` of the
  solid cell, off the road), `clear(xa, ya, xb, yb)` `offRoad(...)` `apart(x, y)` `rise(x, y, most)` `gaps(most)`
  `runs(min, test)` `detour(x, ya, yb)` `at` `pick(list, i)` `u(i)` `M(cells)` (to metres) `hall` `piece` `machine`.
- `kit`: `seed H N roadY(x) floorAt(x) road(k) biomeAt(k) h(a, b, salt) noise(x, y, salt) event(name, i, span, make)`
  (make(i) once for every `span` squares, remembered; begin the name with the biome's id).

Everything is a pure function of (seed, x, y) and of nothing else: no `Math.random`, no state of its own, no order of
calls. The server and every browser build it separately and must agree. Asking for `strip.cell` is not possible here; use
what the hook is given. The road stays clear: five rows of air over its floor.

A square is worked out as the arena steps on, while the game runs: keep it cheap.

## Things (`<id>.parts.js`)

`makers: { type: (sim, f) => [entities] }` puts a feature in the sim. A biome's own feature is `{ type, x, y, box, ... }` in
metres, `type` beginning with the biome's id (`geodeSpike`), kinds named the same way:

- `box: [x0, y0, x1, y1]` the open air it takes up, within its square, off the road.
- `danger: [x0, y0, x1, y1]` where it hurts: bots keep out, and the road must not be in it.
- `road: true` for something harmless that may stand on the road.
- At most 8 a square, one or more a square on average.

`props` names loose things the biome's `props` list may then use.

`kind.tick` `hit` `death` run on the server only; the browser predicts plain shapes and gets the rest by snapshot and by
`sim.emit`. `partkit.js` has `touching` `hurtOnce` `hurtTouching` (damage credited to whoever shoved the victim in)
`fling` `driveTo` `cycle` `loose` `liftOf`. Mechs have about 100 to 400 hull: a brush with a hazard costs about 8 to 20,
the worst thing in a biome about 40. What is about to hurt shows it first (a crack, a glow, a tremble) for half a second or
more.

## Drawing (`public/js/render/biomes/<id>.js`)

Kinds draw themselves from their shapes, `look`, `finish` and `glow`. For more, default-export `create(ctx)` returning
`{ update(now, dt), event(ev), stand(map), setVisible(v), destroy() }`, all optional. `ctx`: `scene metal client PPM DEPTH
quality() flat() still() cue shake map() view() hull() squares() things(kindName) part(tex, config, depth)`. `event` gets what
the biome emits as `sim.emit({ t: 'biome', b: '<id>', k: 'what', x, y, ... })`. `boom` is the arena's own explosions (scene.js: `blast flash puff
sparkSpray fragment keyed later scorch`): use it for anything that goes up, rather than drawing circles. Redraw into one Graphics or pooled emitter;
make nothing per frame, and let `destroy` take everything away.

### Motion and graphics quality

`tier()` is the pilot's graphics setting: 0 Minimal (flat shapes: nothing of this runs, `setVisible(false)`), 1 Low,
2 High, 3 Ultra. `quality()` (0.4 or 1) is the older, coarser form of it. Everything that moves goes on at every tier
from Low up, and only gets richer higher up:

- **Low:** the motion that tells you something (a flame's length, a hammer's tell, a crust about to give) at about half
  the particles of High, with no extra glow layers.
- **High:** the full look. Fire is never one still shape: it flickers, licks and throws embers.
- **Ultra:** more of everything that sells it: heat shimmer, embers that drift farther, sparks that bounce, a second
  light, longer smoke. Ultra may cost about twice what High does for the same effect.

`still()` (reduced motion): keep what warns of danger, drop shake and most drift. Particles come out of pooled emitters
made once (`part`), each with a `maxAliveParticles` cap scaled by the tier. Things a fight depends on (where a jet
burns, when a hammer drops) stay as readable at Low as at Ultra.
