// What a mech's modules look like on its hull. Plain data and pure functions (no Phaser): scene.js and the hangar's
// preview (ui/preview-stage.js, through scene.js ballastLook) draw them, and node can bake and test them.
//
// Modules with a body of their own already show (the dash fin, the Aegis Plate, the Riot Plate's slats, the grapple
// launcher). The others are bolted onto the core as fittings, baked with the core ballast into one metal texture
// that turns with the core: module slot 0 on its left flank, slot 1 on its right (mirrored), the ballast in the
// middle. Each family has its own silhouette and materials, so what an enemy carries can be read at a glance:
//   electromagnet   a horseshoe magnet: dark yoke, copper-wound arms, bright steel pole tips, open outwards
//   rocket booster  a rocket pod: titanium chamber, a heat-stained bell opening downwards, a brass fuel line
//   shield family   an emitter mast on a dark base topped with a glass orb (hardened: a deeper blue orb in a titanium
//                   collar; fortress: a big orb on a wide base with struts; mirror: a polished dish; riot: a hinge)
//   repair family   a green glass canister in copper caps (swarm: two; hive: brass honeycomb; scavenger: a steel
//                   hopper with claws; vampire: a blood-red canister with fangs)
//   grapple         a copper winch drum beside the launcher
//   cloak           a smoked-glass lens, pointed outwards, on a dark plate between two blade-steel fins
// Every look is in metres, the mech's own size (Mech.scale) applied, +x the core's forward (its eye's side).
import { sizeScale } from '/shared/upgrades.js';
import { PARTS } from '/shared/parts/index.js';

const poly = (pts, finish) => ({ t: 'poly', pts, ...(finish && { finish }) });
const box = (hw, hh, x, y, finish) => poly([[x - hw, y - hh], [x + hw, y - hh], [x + hw, y + hh], [x - hw, y + hh]], finish);
const circle = (r, x, y, finish) => ({ t: 'circle', r, x, y, ...(finish && { finish }) });
const ngon = (n, r, x, y, rot, finish) => poly(Array.from({ length: n }, (_, i) => [x + Math.cos(rot + (i / n) * Math.PI * 2) * r, y + Math.sin(rot + (i / n) * Math.PI * 2) * r]), finish);

const DARK = { metal: 'dark', detail: 'plain', rust: 0.05 };
const STEEL = { metal: 'steel', detail: 'plain', rust: 0 };
const EDGE = { metal: 'steel', detail: 'blade', rust: 0 };
const BRASS = { metal: 'brass', detail: 'plain', rust: 0 };
const COPPER = { metal: 'copper', detail: 'plain', rust: 0 };
const COIL = { metal: 'copper', detail: 'grip', rust: 0 };   // knurled: reads as wire wound round
const TITANIUM = { metal: 'titanium', detail: 'plain', rust: 0 };
const glass = (tint) => ({ metal: 'glass', detail: 'dome', tint, rust: 0 });

// The fittings, drawn for the left flank (outwards is -x), about their own origin. `focus`: where the module's light
// sits (the magnet's pole gap, the orb, the canister, the nozzle), for the scene's idle glows and jets.
const SHIELD_BASE = [box(0.09, 0.045, 0, 0.12, DARK), box(0.022, 0.09, 0, 0, STEEL)];
const CANISTER = (x, hw, tint) => [box(hw, 0.1, x, 0, glass(tint)), box(hw + 0.015, 0.028, x, -0.12, COPPER), box(hw + 0.015, 0.028, x, 0.12, COPPER)];
const FITTINGS = {
  magnet: {
    focus: [-0.2, 0],
    shapes: [
      box(0.045, 0.15, 0.06, 0, DARK),
      box(0.1, 0.055, -0.07, -0.095, COIL), box(0.1, 0.055, -0.07, 0.095, COIL),
      box(0.035, 0.06, -0.2, -0.095, EDGE), box(0.035, 0.06, -0.2, 0.095, EDGE),
    ],
  },
  afterburner: {
    focus: [-0.02, 0.2],
    shapes: [
      box(0.075, 0.09, -0.02, -0.07, TITANIUM),
      poly([[-0.07, 0.02], [0.03, 0.02], [0.08, 0.2], [-0.12, 0.2]], { metal: 'tungsten', detail: 'plain', tint: 0x6e5246, rust: 0 }),
      circle(0.035, -0.02, -0.17, { metal: 'steel', detail: 'dome', rust: 0 }),
      box(0.06, 0.018, 0.08, -0.1, BRASS),
    ],
  },
  shield: { focus: [0, -0.17], shapes: [...SHIELD_BASE, box(0.06, 0.02, 0, -0.07, BRASS), circle(0.085, 0, -0.17, glass(0x9fd8ff))] },
  shieldHard: { focus: [0, -0.17], shapes: [box(0.1, 0.05, 0, 0.12, DARK), box(0.026, 0.09, 0, 0, TITANIUM), box(0.075, 0.03, 0, -0.08, TITANIUM), circle(0.09, 0, -0.18, glass(0x7d96ff))] },
  shieldFortress: {
    focus: [0, -0.18],
    shapes: [
      box(0.14, 0.05, 0, 0.13, DARK), box(0.028, 0.09, 0, 0, TITANIUM),
      poly([[-0.13, 0.09], [-0.1, 0.09], [-0.03, -0.08], [-0.06, -0.08]], STEEL), poly([[0.1, 0.09], [0.13, 0.09], [0.06, -0.08], [0.03, -0.08]], STEEL),
      circle(0.115, 0, -0.18, glass(0x5f7dff)),
    ],
  },
  shieldMirror: {
    focus: [0, -0.12],
    shapes: [...SHIELD_BASE, poly([[-0.13, -0.1], [-0.09, -0.19], [0, -0.23], [0.09, -0.19], [0.13, -0.1]], { metal: 'aluminium', detail: 'blade', rust: 0 }), circle(0.032, 0, -0.1, glass(0xe2f2ff))],
  },
  shieldRiot: { focus: [0, 0.02], shapes: [box(0.08, 0.04, 0, 0.1, DARK), circle(0.05, 0, 0.02, { metal: 'steel', detail: 'dome', rust: 0 })] },
  repair: { focus: [0, 0], shapes: [...CANISTER(0, 0.055, 0x6fe39a), box(0.05, 0.015, 0.1, 0.02, DARK)] },
  repairSwarm: { focus: [0, 0], shapes: [...CANISTER(-0.055, 0.04, 0x6fe39a), ...CANISTER(0.055, 0.04, 0x6fe39a)] },
  repairHive: {
    focus: [0, -0.02],
    shapes: [ngon(6, 0.068, -0.062, 0.05, 0, BRASS), ngon(6, 0.068, 0.062, 0.05, 0, BRASS), ngon(6, 0.068, 0, -0.06, 0, glass(0x6fe39a)), ngon(6, 0.05, 0, 0.15, 0, BRASS)],
  },
  repairScavenger: {
    focus: [0, 0.04],
    shapes: [
      poly([[-0.12, -0.13], [0.12, -0.13], [0.07, 0.02], [-0.07, 0.02]], STEEL),
      box(0.045, 0.06, 0, 0.08, glass(0x6fe39a)),
      poly([[-0.12, -0.13], [-0.09, -0.13], [-0.16, -0.22]], EDGE), poly([[0.09, -0.13], [0.12, -0.13], [0.16, -0.22]], EDGE),
    ],
  },
  repairVampire: {
    focus: [0, 0],
    shapes: [box(0.055, 0.1, 0, 0, glass(0xb0182e)), box(0.07, 0.028, 0, -0.12, DARK), box(0.07, 0.028, 0, 0.12, DARK),
      poly([[-0.055, 0.148], [-0.02, 0.148], [-0.04, 0.22]], EDGE), poly([[0.02, 0.148], [0.055, 0.148], [0.04, 0.22]], EDGE)],
  },
  cloak: {
    focus: [-0.12, 0],
    shapes: [
      box(0.045, 0.13, 0.05, 0, DARK),
      poly([[-0.2, 0], [-0.14, -0.08], [-0.03, -0.1], [-0.03, 0.1], [-0.14, 0.08]], glass(0x7d8ea3)),
      box(0.05, 0.016, 0.02, -0.15, EDGE), box(0.05, 0.016, 0.02, 0.15, EDGE),
    ],
  },
  grapple: { focus: [0, 0], shapes: [circle(0.09, 0, 0, COIL), circle(0.032, 0, 0, { metal: 'dark', detail: 'dome', rust: 0 }), box(0.025, 0.07, 0.11, 0.05, DARK)] },
  // The actives (shared/parts/modules/actives.js, dashactives.js). Their light is lit while they are ready (modfx.js).
  // Field Burst: a copper field coil round a blue glass eye, on a dark yoke.
  fieldBurst: {
    focus: [-0.06, 0],
    shapes: [box(0.04, 0.13, 0.08, 0, DARK), circle(0.125, -0.06, 0, COIL), circle(0.075, -0.06, 0, { metal: 'dark', detail: 'dome', rust: 0 }), circle(0.045, -0.06, 0, glass(0x8fd8ff))],
  },
  // Overcharge: a bank of three capacitors with brass caps, tied by a copper bus bar.
  overcharge: {
    focus: [-0.05, -0.02],
    shapes: [
      box(0.035, 0.085, -0.15, 0.02, TITANIUM), box(0.035, 0.085, -0.05, 0.02, TITANIUM), box(0.035, 0.085, 0.05, 0.02, TITANIUM),
      box(0.03, 0.018, -0.15, -0.075, BRASS), box(0.03, 0.018, -0.05, -0.075, BRASS), box(0.03, 0.018, 0.05, -0.075, BRASS),
      box(0.13, 0.016, -0.05, -0.105, COPPER), box(0.03, 0.05, 0.1, 0.06, DARK),
    ],
  },
  // Emergency Patch: a red gas bottle with a brass valve and a welding torch on a steel arm.
  emergencyPatch: {
    focus: [-0.2, -0.1],
    shapes: [
      box(0.055, 0.1, -0.02, 0.04, { metal: 'enamel', tint: 0xb4392a, detail: 'plain', rust: 0.05 }), box(0.03, 0.02, -0.02, -0.075, BRASS),
      poly([[-0.04, -0.09], [-0.02, -0.07], [-0.17, -0.09], [-0.18, -0.11]], STEEL), poly([[-0.17, -0.12], [-0.22, -0.1], [-0.17, -0.08]], COPPER),
      box(0.03, 0.06, 0.07, 0.03, DARK),
    ],
  },
  // EMP: a mast wound with copper and two steel prongs either side of a violet glass tip.
  emp: {
    focus: [0, -0.2],
    shapes: [
      box(0.09, 0.04, 0, 0.13, DARK), box(0.02, 0.12, 0, -0.02, STEEL), box(0.045, 0.05, 0, 0.02, COIL),
      poly([[-0.09, -0.06], [-0.07, -0.06], [-0.05, -0.2], [-0.065, -0.2]], EDGE), poly([[0.07, -0.06], [0.09, -0.06], [0.065, -0.2], [0.05, -0.2]], EDGE),
      circle(0.04, 0, -0.18, glass(0xb89cff)),
    ],
  },
  // Saw Ring: the dark arbor plate the folded blades sit on (the blades are bodies of their own).
  sawRing: { focus: [0, 0], shapes: [ngon(6, 0.13, -0.02, 0, 0, DARK), circle(0.045, -0.02, 0, { metal: 'steel', detail: 'dome', rust: 0 })] },
  // Slam: a short steel piston driving a tungsten foot downwards.
  slam: {
    focus: [0, 0.14],
    shapes: [box(0.075, 0.035, 0, -0.1, DARK), box(0.035, 0.08, 0, -0.01, STEEL), box(0.11, 0.04, 0, 0.1, { metal: 'tungsten', detail: 'plate', rust: 0.05 }), box(0.05, 0.015, 0, 0.155, EDGE)],
  },
  // Recall: a brass-cased dial under cyan glass, one dark hand on it.
  recall: {
    focus: [-0.03, 0],
    shapes: [box(0.035, 0.08, 0.09, 0, DARK), circle(0.11, -0.03, 0, BRASS), circle(0.085, -0.03, 0, glass(0x7fe8ff)), poly([[-0.035, -0.01], [-0.025, 0.005], [-0.09, -0.05]], DARK)],
  },
};
// Where each slot's fitting goes on the core (its origin), which way it faces (-1: outwards is -x), and how much
// bigger than drawn above it is put on (a 30 m tall view gives a metre some 35 px: the fittings must still read).
const MOUNTS = [{ x: -0.4, y: 0.06, side: -1, k: 1.2 }, { x: 0.4, y: 0.12, side: 1, k: 1.2 }];
// The ballast sits low and a little back of the middle, where the eye does not cover it.
const BALLAST_MOUNT = { x: -0.05, y: 0.12, side: -1, k: 1 };


// Armor Plating's block, by step: a square plate that grows, a hexagon of tungsten from the fourth step.
const armorShapes = (n) => (n >= 4
  ? [ngon(6, 0.12 + 0.015 * n, 0, 0, Math.PI / 6, { metal: 'tungsten', detail: 'plate', rust: 0 })]
  : [box(0.08 + 0.02 * n, 0.08 + 0.02 * n, 0, 0, { metal: 'titanium', detail: 'plate', rust: 0 })]);

const FAMILY_LOOK = { shield: 'shield', repair: 'repair', magnet: 'magnet', afterburner: 'afterburner', grapple: 'grapple', cloak: 'cloak' };
/** The fitting a module id is drawn with (null for none: it has a body of its own, or it is a core ballast). */
export function fittingOf(id) {
  if (FITTINGS[id]) return FITTINGS[id];
  const fam = FAMILY_LOOK[PARTS[id]?.meta.family];
  return fam ? FITTINGS[fam] : null;
}

const place = (s, m, k) => {
  const at = ([x, y]) => [(m.x + x * m.k * -m.side) * k, (m.y + y * m.k) * k];
  if (s.t === 'circle') { const [x, y] = at([s.x, s.y]); return { ...s, x, y, r: s.r * m.k * k }; }
  const pts = s.pts.map(at);
  return { ...s, pts: m.side > 0 ? pts.reverse() : pts };
};

/**
 * Everything bolted onto a loadout's core, as one look: { key, shapes, finish } (null when there is nothing): the
 * ballast in the middle and each module's fitting on its flank, at the mech's size.
 */
export function coreLook(loadout) {
  const k = sizeScale(loadout?.size), mods = Array.isArray(loadout?.modules) ? loadout.modules : [];
  const shapes = [], key = [];
  // Armor Plating: a plate block in the middle, titanium-grey and growing for light plating, tungsten for heavy.
  const armor = Math.max(0, loadout?.armor | 0);
  if (armor) { const look = armorShapes(armor); shapes.push(...look.map((s) => place(s, BALLAST_MOUNT, k))); key.push(`armor${armor}`); }
  mods.slice(0, MOUNTS.length).forEach((id, i) => {
    const f = fittingOf(id);
    if (!f) return;
    shapes.push(...f.shapes.map((s) => place(s, MOUNTS[i], k)));
    key.push(`${i}${id}`);
  });
  if (!shapes.length) return null;
  return { key: `core|${k.toFixed(3)}|${key.join(',')}`, shapes, finish: { metal: 'steel', detail: 'plain', rust: 0 } };
}

/**
 * The lit point of each module's fitting, in the core's frame and the mech's size: [{ index, id, family, x, y }].
 * For the scene's idle glows and the jets and fields that come out of them.
 */
export function fittingLights(loadout) {
  const k = sizeScale(loadout?.size), mods = Array.isArray(loadout?.modules) ? loadout.modules : [], out = [];
  mods.slice(0, MOUNTS.length).forEach((id, i) => {
    const f = fittingOf(id);
    if (!f) return;
    const m = MOUNTS[i];
    out.push({ index: i, id, family: PARTS[id]?.meta.family, x: (m.x + f.focus[0] * m.k * -m.side) * k, y: (m.y + f.focus[1] * m.k) * k });
  });
  return out;
}
