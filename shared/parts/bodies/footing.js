// The share of its own speed a body has right now, 0..1: 1 unless a part slows the mech (Part.footing: the Nova with
// Loose Footing, while it charges). Every body scales its drive, its climbing and its jumps by it. It follows from the
// parts' vars, so the browser predicts it.
export function footing(mech) {
  let k = 1;
  for (const part of mech.parts) if (part.footing) k = Math.min(k, part.footing());
  return k;
}
