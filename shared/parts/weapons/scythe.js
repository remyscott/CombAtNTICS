// Scythe: a long shaft and a long, swept-back blade whose hollow faces the way a clockwise swing travels, spun on
// the sword's pin with the sword's keys. Only the inner (hollow) edge is sharp: spin it clockwise and it reaps,
// the other way the spine merely shoves. The hooked head pulls what it cuts in towards you instead of knocking it
// away (meta.pull: Sword.hook), so the next turn comes round to it again.
import { box } from '../../kinds.js';
import { Sword, bladeKind } from './sword.js';

// The blade is an arc of radius R around (CX, CY), from the end of the shaft (A0) out to the point (A1). The centre
// lies on the side the blade sweeps towards, so the concave edge leads a clockwise (+angle) swing, and every part
// of the blade is further out than the shaft, so nothing shields it.
const CX = 4.56, CY = 0.86, R = 2.23, SEGS = 4, A0 = -2.75, A1 = -1.83;
const at = (r, a) => [CX + Math.cos(a) * r, CY + Math.sin(a) * r];
const blade = [];
for (let i = 0; i < SEGS; i++) {
  const a = A0 + ((A1 - A0) * i) / SEGS, b = A0 + ((A1 - A0) * (i + 1)) / SEGS;
  const w0 = 0.24 * (1 - i / SEGS) + 0.08, w1 = 0.24 * (1 - (i + 1) / SEGS) + 0.08;   // tapers to the point
  const mid0 = R - w0 * 0.45, mid1 = R - w1 * 0.45;
  // spine (outer, blunt) then edge (inner, sharp)
  blade.push({ t: 'poly', pts: [at(mid0, a), at(R, a), at(R, b), at(mid1, b)], dmg: 0, finish: { metal: 'dark', detail: 'plain' } });
  blade.push({ t: 'poly', pts: [at(R - w0, a), at(mid0, a), at(mid1, b), at(R - w1, b)], dmg: 5, min: 1.5 });
}

bladeKind('scythe', {
  cat: 'part', bullet: true, density: 0.8, friction: 0.4, restitution: 0,
  shapes: [
    box(0.95, 0.06, 1.55, 0, 0, { dmg: 0, density: 0.3, finish: { metal: 'dark', detail: 'grip' } }),
    ...blade,
  ],
  finish: { metal: 'steel', detail: 'blade', rust: 0.05 },
});

export class Scythe extends Sword {
  static meta = {
    ...Sword.meta, id: 'scythe', parent: 'sword', cost: 2, name: 'Scythe', kind: 'scythe', range: 4,
    desc: 'A long reach and a hooked blade, sharp only on its hollow edge: spun clockwise it reaps and drags what it cuts in towards you; the other way it only shoves.',
    tags: ['melee'],
    drag: 0.2,
    pull: 8,   // m/s towards this mech a hit leaves the victim moving at (Sword.hook)
  };
}
