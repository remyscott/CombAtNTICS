// Numbers both the server and the browser must agree on.

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2;          // ticks between snapshots (30 Hz)
export const GRAVITY = 24;                // m/s^2, +y is down

// Input button bits. FIRE1/FIRE2 fire weapon slots 0/1 (guns; mouse buttons by default), ABILITY drives the
// module. SPIN_CW/SPIN_CCW are the sword's own keys (arrows, Q/E); BRAKE is the steady key (Space, ↓, F): it brakes a sword, or with no sword slows the guns' aim for fine adjustment (scoped guns show a laser).
export const BTN = {
  LEFT: 1, RIGHT: 2, UP: 4, DOWN: 8, FIRE1: 16, FIRE2: 32, ABILITY: 64, JUMP: 128,
  SPIN_CW: 256, SPIN_CCW: 512, BRAKE: 1024,
  // PWR_MOVE and PWR_WPN are unused (the bits stay so saved inputs mean the same). OVERCLOCK is the boost key:
  // held, a rover burns nitro.
  PWR_MOVE: 2048, PWR_WPN: 4096, OVERCLOCK: 8192,
  // Reload every gun; toggle the shield generator; toggle the repair nanobots. (Buttons travel as a u32 and are
  // kept in a float32 snapshot var, so bits up to 2^23 are safe.)
  RELOAD: 32768, SHIELD: 65536, REPAIR: 131072,
  // The other module families' own keys: fire / reel the grappling hook, brace the Aegis Plate, hold the
  // electromagnet, burn the rocket booster.
  GRAPPLE: 262144, BRACE: 524288, MAGNET: 1048576, BURN: 2097152,
};

// Collision categories.
export const CAT = { MAP: 1, MECH: 2, PROP: 4, PROJ: 8 };

export const RESPAWN_SECONDS = 3;
export const SPAWN_PROTECTION_SECONDS = 2;
export const KILL_CREDIT_SECONDS = 6;

// Mech status flags sent with every snapshot (Mech.flags()), for what other players should see. They travel as a
// u8 (shared/protocol.js): MAGNET (an electromagnet pulling) is the last bit there is.
export const FLAG = { SHIELD: 1, REPAIR: 2, BEAM: 4, VENT: 8, RELOAD: 16, CHARGE: 32, NITRO: 64, MAGNET: 128 };

export const sec = (s) => Math.round(s * TICK_RATE);   // seconds -> ticks
