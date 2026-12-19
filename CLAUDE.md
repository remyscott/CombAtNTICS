# Combantics

Server-authoritative 2D physics combat game: Node and planck.js in `src/`, Phaser in `public/js/`, the sim both sides run in `shared/`. [README.md](README.md) has the file map, the netcode, and what adding a part touches. `npm test` runs everything (about a minute).

## Reading the owner's messages

- Many are dictated, so expect sound-alikes: "whole armor" is hull armor, "Noida" is the game Noita. Read for the sense in this game, and say which reading you took when it changes the work.
- "Propose", "pitch" and "brainstorm" ask for ideas to pick from; build after the pick. Anything else is a request to build.
- A correction is about the one thing it names. Keep the rest as it was: "match the background to the foreground" did not mean "drop the parallax".

## Shared checkout

Several sessions often work in this folder on `remake` at once, so changes you did not make are someone's work in progress.

- When your work is finished and its tests pass, commit it without waiting to be asked, as one commit of your own files (`git commit -- <paths>`). Work left uncommitted here gets tangled with the next session's.
- If a file also holds another session's edits, stage only your hunks. If they cannot be separated, commit them together once the whole suite passes, and say so in the message.
- Do not stash, reset, switch branch or check files out here: it changes the folder under every other session. To test a commit on its own, use a temporary worktree.
- A failing test in a file you did not touch is probably another session's. Report it and leave their code alone.
- Push only when asked to push, and deploy only when asked to deploy; neither implies the other way round. The `deploy` skill has the steps.

## Splitting up work

- A long list of changes across the game (mods for every weapon, skins for every gun): write the shared contract first (ids, tables, rules), then split it by file over parallel agents, so no two write the same file. Use cheaper models for number changes and stronger ones for physics, prediction and drawing.
- A small, well-specified change (a restyle, a tweak to one feature, a contained fix): give it to an Opus agent with the files and what done looks like.
- Design and cross-cutting work stays in the main session, and so does judging the result: look at what agents drew yourself and send it back until it is right.

## Seeing it run

- Check visual and gameplay changes in the built-in browser pane, using the `combantics-scratch*` servers in `.claude/launch.json` (throwaway databases). Port 3000 is usually a mirror of the live site (`combantics-mirror`), and 3001 is the same for Empires: anything done there is real.
- Set the game's volume to 0 first (`volume` in the `combantics.settings` localStorage key), and put it back after.
- Headless browsers get killed on this machine.
- Finish visual work by showing a screenshot of it in the game; for a set of variants, one sheet of all of them.

## Look

This is the design direction for the game and the site.

- Physical and mechanical: lit metal, etched marks, real materials and machines. Effects belong to the thing that makes them (a wall is a boring machine, not a glowing line). Decals look etched in, not pasted on.
- A cosmetic, a rank or an upgrade should be obvious at a glance in play. Too subtle and too low-res are the usual complaints; higher tiers should look clearly grander.
- Keep what matters in a fight readable: a shield is drawn at the radius it deflects at, a charge shows when it will fire, backgrounds stay quieter than the play area.
- HUD and pages are compact and plain: short labels, few cards, nothing covering the mech or the preview.

The antislop skills are for the site's pages, the hangar and the HUD, not for art drawn in the arena. This section is the direction they ask for, so there is no need to ask for one or to label work a draft. Where the owner has asked for something they list as a pattern (the hangar's metre grid, monospace type, a glow), the owner's choice stands. Run their delivery gate, and report only what failed or could not be checked.

## When players will notice

Add an entry to `public/js/changelog.js` for a new or changed thing players will notice, in a sentence or two of plain words. Extend today's entry if it has not been deployed yet.
