// Which mods each part offers in the hangar, in the order shown: part id -> mod ids (defined in the part's own
// meta.mods, with their names, costs and text). A list of its own for every part, never inherited: a mod stands here
// only where it does something for that very part. A part missing from the table offers none. (index.js reads it;
// test/offers.test.js holds every id here to a definition.)
//
// On offer are plain, always-on extras. A mod defined in a part but not listed here is parked: its code stays (and a
// Mech built directly with one still runs it), but no build in a game can fit one. Parked are the ones that bring a
// key or a charge of their own.
const HOVER = ['dampers', 'ramPlating', 'groundEffect'];
const ROVER = ['torque', 'bigWheels', 'nitroTank', 'suspension', 'momentum', 'dynamo'];
const SHIELD = ['capacitive', 'spiked'];
const REPAIR = ['fieldWeld', 'overplate'];

export const OFFERS = {
  // bodies
  hover: HOVER, hoverHO: HOVER, hoverOver: HOVER, hoverGravity: HOVER,
  walker: ['wallClaws', 'magBoots', 'glideFins', 'momentum'],
  springLegs: ['wallClaws', 'magBoots', 'glideFins', 'stiffSpring', 'momentum'],
  pogo: ['wallClaws', 'magBoots', 'glideFins', 'stiffSpring', 'momentum'],
  jumpJets: ['wallClaws', 'magBoots', 'glideFins', 'momentum'],
  jetpack: ['wallClaws', 'magBoots', 'leanJets', 'momentum'],
  spiderLegs: ['magBoots', 'glideFins', 'momentum'],
  rover: ROVER,
  roverMonster: [...ROVER, 'heavyLanding'], roverCrusher: [...ROVER, 'heavyLanding'],
  roverDragster: [...ROVER, 'flameExhaust'], roverTreads: [...ROVER, 'stickyTyres'], roverUnicycle: [...ROVER, 'rollCage'],
  // modules
  dash: ['secondCharge', 'groundRecharge'],
  blinkDash: ['secondCharge', 'groundRecharge', 'longBlink'],
  phaseBlink: ['secondCharge', 'groundRecharge', 'longBlink'],
  ramDash: ['secondCharge', 'groundRecharge', 'hardNose'],
  afterimage: ['quickCycle', 'longEcho'],
  slam: ['quickCycle', 'heavyImpact'],
  recall: ['quickCycle', 'deepRecall'],
  shield: SHIELD, shieldHard: SHIELD, shieldFortress: SHIELD, shieldMirror: SHIELD, shieldRiot: SHIELD,
  repair: REPAIR, repairSwarm: REPAIR, repairHive: REPAIR, repairScavenger: REPAIR, repairVampire: REPAIR,
  grapple: ['longCable', 'fastWinch'],
  harpoon: ['barbed', 'quickReload'],
  aegis: ['widePlate', 'lightBrace'],
  magnet: ['longCone', 'coolCoils'],
  afterburner: ['bigNozzle', 'leanFuel'],
  cloak: ['quickCloak', 'steadyCloak'],
  // actives (modules/actives.js)
  fieldBurst: ['quickCycle', 'wideBurst'],
  overcharge: ['quickCycle', 'longCharge'],
  emergencyPatch: ['quickCycle', 'deepPatch'],
  emp: ['quickCycle', 'longJam'],
  sawRing: ['quickCycle', 'fourthBlade'],
  // melee
  sword: ['counterweight', 'doubleBlade', 'serrated', 'energized', 'longBlade'],
  bigSword: ['counterweight', 'doubleBlade', 'serrated', 'energized', 'heavyTip'],
  greatsword: ['counterweight', 'serrated', 'energized', 'heavyTip', 'cleaver'],
  meteorBlade: ['counterweight', 'serrated', 'energized', 'cleaver'],
  katana: ['serrated', 'energized', 'longDraw', 'pursuit'],
  nodachi: ['serrated', 'energized', 'fastDraw', 'pursuit'],
  thousandCuts: ['serrated', 'energized', 'pursuit'],
  twinKatana: ['serrated', 'energized', 'thirdCut', 'cyclone'],
  armBlade: ['serrated', 'energized', 'longArm', 'fastServo', 'firmGuard'],
  armTitan: ['serrated', 'energized', 'firmGuard', 'heavyFist'],
  armPiston: ['serrated', 'energized', 'firmGuard'],
  // ballistic
  gun: ['extMag', 'fastReload', 'apRounds', 'ricochet'],
  smg: ['extMag', 'fastReload', 'tightBarrel', 'incendiary'],
  minigun: ['extMag', 'apRounds', 'beltFed', 'incendiary'],
  vulcan: ['apRounds', 'beltFed', 'stabiliser'],
  akimbo: ['extMag', 'fastReload', 'crossfire', 'ricochet'],
  twinMiniguns: ['apRounds', 'beltFed', 'stabiliser', 'incendiary'],
  shotgun: ['extMag', 'fastReload', 'choke'],
  sawedOff: ['fastReload', 'recoilBooster', 'longerBarrels'],
  ultraShotgun: ['extMag', 'fastReload', 'choke', 'recoilBrace'],
  ultraUltraShotgun: ['fastReload', 'choke', 'recoilBrace', 'recoilBooster'],
  dragonsBreath: ['extMag', 'fastReload', 'wideEmbers', 'hotLoad'],
  napalm: ['extMag', 'fastReload', 'highPressure', 'thickFuel'],
  infernoLance: ['extMag', 'fastReload', 'recoilBrace', 'thickFuel'],
  scrapCannon: ['extMag', 'fastReload', 'skippingScrap', 'wrecker'],
  heavy: ['extMag', 'fastReload', 'apRounds', 'explosiveTips'],
  cannon: ['fastReload', 'apRounds', 'recoilBrace', 'concussive'],
  howitzer: ['fastReload', 'wideBlast', 'proximityFuse'],
  buzzsaw: ['extMag', 'fastReload', 'extraBounces', 'deepTeeth'],
  ripper: ['fastReload', 'longThrow', 'keenReturn'],
  sniper: ['extMag', 'fastReload', 'apRounds', 'longBarrel', 'suppressor'],
  amr: ['fastReload', 'apRounds', 'longBarrel', 'recoilBrace'],
  railgun: ['fastReload', 'fastCapacitors', 'overpenetrate'],
  // energy
  plasma: ['focusLens', 'efficient', 'heavyBolts', 'overcharged'],
  plasmaScatter: ['efficient', 'tightFan', 'fourthBolt', 'overcharged'],
  plasmaGatling: ['efficient', 'tightFan', 'heavyBolts', 'overcharged'],
  plasmaBounce: ['efficient', 'extraBounces', 'hotRebound', 'overcharged'],
  plasmaSine: ['efficient', 'wideWave', 'flatWave', 'longWave', 'overcharged'],
  plasmaBall: ['efficient', 'thirdArc', 'longArcs', 'overcharged'],
  plasmaStorm: ['efficient', 'lingering', 'longArcs', 'overcharged'],
  plasmaChain: ['efficient', 'extraJumps', 'longArcs', 'overcharged'],
  plasmaGargantua: ['efficient', 'fastCharge', 'overcharged'],
  beam: ['efficient', 'hotLens'],
  beamAnnihilator: ['efficient', 'hotLens'],
  beamPrism: ['efficient', 'narrowSplit', 'wideSplit', 'overcharged'],
  beamTorch: ['efficient', 'longFlame', 'igniter', 'overcharged'],
  beamLeech: ['efficient', 'deepDrain', 'longLens', 'overcharged'],
  beamTractor: ['efficient', 'strongPull', 'longLens'],
  pulse: ['efficient', 'sealedCell', 'sixthCharge', 'overcharged'],
  pulseAuto: ['efficient', 'overclock', 'overcharged'],
  pulseLance: ['efficient', 'keenPoint', 'longLens', 'overcharged'],
  pulseAtomizer: ['efficient', 'sealedCell', 'fastCharge', 'overcharged'],
  pulseNova: ['efficient', 'wideNova', 'looseFooting', 'overcharged'],
};

/** The mods the part with this `meta` offers, as their definitions, in the table's order. */
export const offersOf = (meta) => (meta && Object.hasOwn(OFFERS, meta.id) ? OFFERS[meta.id] : []).map((id) => meta.mods?.find((m) => m.id === id)).filter(Boolean);
