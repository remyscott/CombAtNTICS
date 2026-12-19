// Whether a one-way deck (shared/sim/decks.js) will hold you, shown by how solid it looks. A deck that is nothing to
// your body (you float: the Hover Sphere) is see-through, more so the nearer it is to you; one your body stands on is
// solid, and thins out for the moment you are on your way through it, down or up. It is your own mech that decides:
// the same deck looks solid to the Platformer beside you. Read by the ground (render/driftfx.js) and by minimal
// graphics (render/flat.js).
//
//   const fade = createDeckFade();
//   every frame: fade.update(client.mech, client.sim.decks.runs, x, y, dt)     (x, y: your core as drawn, m)
//   fade.x    your core's x, as last told; fade.idle: nothing to show
//   fade.alpha(x, y) -> how much of a deck shows at that point of it, 0..1 (m)

const FAR = 0.26, NEAR = 0.66;      // the share of a deck that is gone: out of reach of you, and at you
const R0 = 1.5, R1 = 9;             // m: at you up to here, out of reach from here
const GOING = 0.7;                  // ...and of one you are going through, at you
const PLANK = 1;                    // m: you are through once your whole hull is under this much of it
const IN = 0.07, OUT = 0.35;        // s to thin out, and to firm up again

const smooth = (t) => t * t * (3 - 2 * t);

export function createDeckFade() {
  let ghost = 0, px = 0, py = 0;
  const going = [];                 // the decks you are, or just were, going through: { top, x0, x1, k }
  const ease = (k, on, dt) => (on ? Math.min(1, k + dt / IN) : Math.max(0, k - dt / OUT));
  const near = (x, y) => smooth(Math.max(0, Math.min(1, (R1 - Math.hypot(x - px, y - py)) / (R1 - R0))));
  return {
    // True while every deck is solid from end to end.
    get idle() { return !ghost && !going.length; },

    get x() { return px; },

    update(mech, runs, x, y, dt) {
      px = x; py = y;
      const drop = mech?.alive ? mech.drop : null;
      ghost = ease(ghost, !!drop?.passes, dt);
      for (const g of going) g.on = false;
      if (drop && !drop.passes) for (const run of runs) {
        if (!drop.through(run, PLANK)) continue;
        // (found by place, not by the run itself: the Drift makes its runs afresh when it steps on)
        let g = going.find((o) => o.top === run.top && o.x0 < run.x1 && o.x1 > run.x0);
        if (!g) going.push(g = { top: run.top, k: 0 });
        g.x0 = run.x0; g.x1 = run.x1; g.on = true;
      }
      for (let i = going.length - 1; i >= 0; i--) { const g = going[i]; if (!(g.k = ease(g.k, g.on, dt))) going.splice(i, 1); }
    },

    alpha(x, y) {
      let gone = ghost ? ghost * (FAR + (NEAR - FAR) * near(x, y)) : 0;
      for (const g of going) if (x > g.x0 - 0.2 && x < g.x1 + 0.2 && y > g.top - 0.6 && y < g.top + 1.4) gone = Math.max(gone, g.k * GOING * near(x, y));
      return 1 - gone;
    },
  };
}
