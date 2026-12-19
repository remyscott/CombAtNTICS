// Fittings many biomes share (each distinct material and tint is a set of tiles to bake and keep).
export const TIMBER = { metal: 'wood', rust: 0.3, moss: 0.22 };
export const DRY_TIMBER = { metal: 'wood', rust: 0.5, moss: 0.1 };
export const PAINTED = { metal: 'painted', rust: 0.22 };
export const IRON = { metal: 'tungsten', rust: 0.4 };
export const ZINC = { metal: 'galvanised', rust: 0.2 };
export const MESH = { metal: 'mesh', rust: 0.35 };
export const SHEET = { metal: 'corrugated', rust: 0.45 };
export const ICE = { metal: 'ice', rust: 0 };
export const SLICK = { metal: 'aluminium', rust: 0.04 };           // oiled plate: what is slick where nothing freezes
export const SAND = { metal: 'sand', rust: 0.15 };
export const ASH = { metal: 'sand', tint: 0x5c5754, rust: 0.3 };
export const FUNGUS = { metal: 'fungus', rust: 0.15 };
export const PAD = { metal: 'silicone', tint: 0x2f6f66, rust: 0.1 };   // a sprung rubber pad, the one teal thing wherever it is
export const cells = (ice, soft, grate, bounce, scaffold) => ({ ice: { finish: ice, friction: 0.2 }, soft: { finish: soft }, grate: { finish: grate }, bounce: { finish: bounce }, scaffold: { finish: scaffold } });
