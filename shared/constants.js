// Numbers both the server and the browser must agree on.

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2;          // ticks between snapshots (30 Hz)
export const GRAVITY = 24;                // m/s^2, +y is down

// Input button bits. FIRE1/FIRE2 fire weapon slots 0/1 (guns; mouse buttons by default), ABILITY drives the
// module. SPIN_CW/SPIN_CCW/BRAKE are the sword's own keys (arrows, Q/E, F).
export const BTN = {
  LEFT: 1, RIGHT: 2, UP: 4, DOWN: 8, FIRE1: 16, FIRE2: 32, ABILITY: 64, JUMP: 128,
  SPIN_CW: 256, SPIN_CCW: 512, BRAKE: 1024,
  // Raise / lower the power setting of the body (movement) and of the weapons, one step per press.
  PWR_MOVE_UP: 2048, PWR_MOVE_DOWN: 4096, PWR_WPN_UP: 8192, PWR_WPN_DOWN: 16384,
};

// Collision categories.
export const CAT = { MAP: 1, MECH: 2, PROP: 4, PROJ: 8 };

export const RESPAWN_SECONDS = 3;
export const SPAWN_PROTECTION_SECONDS = 2;
export const KILL_CREDIT_SECONDS = 6;

export const sec = (s) => Math.round(s * TICK_RATE);   // seconds -> ticks
