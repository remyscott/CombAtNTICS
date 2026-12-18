---
name: weapon-mastery-skins
description: "Make or fix a weapon's kill-streak mastery skins (Blooded, Decorated, Ascendant) in Combantics. Use when adding a weapon or a new weapon kind, changing a weapon's shapes, or when a weapon's skin looks wrong (fittings in the wrong place, marks on the wrong piece, glow swallowing a part)."
---
# Weapon mastery skins

Every weapon has a three-tier skin earned with that weapon: 5, 10 and 25 kills in one life, in a ranked lobby, with at least 3 different pilots among the kills (`shared/cosmetics.js`: `MASTERY`, `MASTERY_RULES`, `masteryTier`).

A new weapon gets its track with no work: the track is one row per weapon part (`slot: 'weapon'` in `shared/parts/index.js`), and the skins are drawn by one rule from the weapon's own shapes. Your job is to **look at what the rule made of the weapon and correct it where it is wrong**.

## The rule

| Tier | Name | What the baker draws |
|---|---|---|
| 1 | Blooded | Gold trim along each piece's edge. On a blade (`finish.detail: 'blade'`): a gold line inside the bevel, the cutting edge left bare. A third of the rust. |
| 2 | Decorated | Trim, plus gold chevrons along each long piece (a whole number, swept back from its middle, pointing away from the core) or one gold diamond on a squat piece. No rust. |
| 3 | Ascendant | Every piece solid gold. The trim line, chevrons and diamonds are etched in and lit in the pilot's reactor colour. Gold fittings bolted on: horns at a blade's base; muzzle prongs and three back fins on a gun's barrel. |

A **piece** is the set of a kind's shapes that share a finish (the barrel and receiver; the magazine; a guard). Each is laid out on its own, so give a part its own `finish` when it should read as a separate piece.

Where it lives:

- `public/js/render/textures.js`, the `mastery` blocks: trim, marks, etching (per pixel, from each piece's outline and long axis).
- `shared/masterylook.js`: the gold of tier 3 and the fittings (`masteryFittings`), and the per-kind hints below.
- `public/js/scene.js` `viewLook`: applies it in the arena and the hangar.

## Look first

```powershell
node scripts/mastery-sheet.js --list
```

```powershell
node scripts/mastery-sheet.js <weapon id> --ppm 128
```

The second writes `mastery-sheets/<weapon id>.png`: the weapon as a mech carries it, four times across (stock, tiers 1, 2, 3). **Read the PNG** and judge it. `--ppm 64` is what the arena bakes at; check that too, because marks that read at 128 can turn to mush at 64. `--color ff6a5e` and `--paint paint-arctic` try other reactor colours and paints.

For the real renderer, with lighting and bloom, open `/dev/mastery.html?weapons=<kind names>` on a running dev server (kind names, from `--list`, not weapon ids).

## What to check

1. **Fittings sit on the weapon, not on its arm or mount.** Only the part that strikes or fires should carry horns, prongs or fins.
2. **Nothing is swallowed.** A small piece must not be all trim (tiers 1 and 2) or all glow (tier 3).
3. **Marks follow the piece.** Chevrons run along the barrel or blade and point away from the core; no chevrons across a magazine or a guard.
4. **It still reads as the same weapon** at `--ppm 64`, and tier 3 is clearly the grandest of the three.
5. **Fittings stay modest:** nothing more than about 0.25 m (times the weapon's scale) outside the weapon's own outline. They are drawn only; the hitbox does not change, so a big fitting lies about what the weapon can hit.

## Correcting a weapon

Per-kind hints go in the kind's own definition (`defineKind` in `shared/parts/weapons/*.js`), never in the rule:

```js
defineKind('armUpper', { ..., mastery: { fittings: false } });          // an arm: no fittings
defineKind('novaGun',  { ..., mastery: { fittings: [poly([...])] } });  // its own fittings, in the kind's frame
defineKind('oddGun',   { ..., mastery: { fittings: 'gun' } });          // force the gun rule (or 'blade')
defineKind('mount',    { ..., mastery: { plain: true } });              // no skin at all on this kind
```

- Kinds made by `dualKinds` / `bladeKind` copy the hint from the kind they are made from.
- A hand-made fitting is a convex polygon (`poly([[x, y], ...])`), in metres in the kind's frame (the weapon points along +x from the core's centre, +y is down). Overlap the weapon by a centimetre or two so no seam shows.
- A single shape opts out of trim and marks with `finish: { mastery: null }`.
- A long piece that should carry a diamond, not chevrons (a magazine), says `finish: { marks: 'stud' }`.
- `dualKinds` and `bladeKind` carry hand-made fittings to the paired kinds (`<name>A`/`B`, `<name>2`); in `guns.js`, `goldFittings(name, shapes)` sets them on a gun and its pair in one call, with small shape helpers beside it.
- To make a part its own piece (its own trim, its own mark), give its shape a `finish` that differs from the rest.

Change the rule itself (`textures.js`, `masterylook.js`) only for a fault that shows on many weapons, and then re-check every weapon: `node scripts/mastery-sheet.js --all`. Bump `MASTERY_LOOK` in `shared/masterylook.js` when the rule's output changes.

## Before you finish

```powershell
node --test test/mastery.test.js
```

It builds every weapon, bakes every tier of every kind it is made of, and checks that the fittings are convex and stay near the weapon. Then render the sheet once more and read it.
