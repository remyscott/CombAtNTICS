// What changed, newest first. ui/changelog.js shows the entries a pilot has not seen yet when they reach the shell,
// and all of them from "What's new" at the sidebar's foot. An entry's id is its date (YYYY-MM-DD, a suffix such as
// '-b' for a second one that day): ids only grow, and the newest one seen is kept in localStorage.
//
//   { id, title, items: [[heading, text], ...] }   a short heading, then one or two plain sentences for players
export const CHANGELOG = [
  {
    id: '2026-12-26-b',
    title: 'Sharper bots',
    items: [
      ['Bots get around', 'Bots rarely get stuck now. Hovers fly through narrow caves, nobody waits under a lift as it comes down, and a bot that is wedged works itself loose or picks another fight.'],
      ['Bots pick their shots', 'They fire into rock about half as often and go for someone they can see before someone behind a wall. Their aim and reactions are the same, but expect livelier fights.'],
    ],
  },
  {
    id: '2026-12-26',
    title: 'Smoother and sturdier',
    items: [
      ['Lag spikes', 'A lag spike no longer jumps the fight backward, and your controls catch up afterward instead of staying slightly behind for the rest of the run.'],
      ['Stuck keys', 'Letting go of a key while you type in chat now lets go of it in the arena. Switching tabs no longer leaves your mech driving and firing.'],
      ['Less stutter', 'The Drift no longer hitches when a new stretch opens, and big arenas ask less of your computer.'],
      ['Railgun shove', 'A railgun volley that partly missed could save up its push and launch a later target absurdly far. Every volley now shoves on its own. Damage is unchanged.'],
      ['Runs keep their XP', 'A server restart or a closing lobby no longer costs you the XP from the run you were in.'],
      ['Chat', 'The Chat page keeps your place and your selected text as new messages come in, and says when it is reconnecting.'],
    ],
  },
  {
    id: '2026-12-20-s',
    title: 'Hover costs more',
    items: [
      ['Hover Sphere energy', 'Every Hover Sphere now uses twice the energy to fly: 20 a second at full thrust, up from 10. Thrust is the same, but flying nonstop on the first reactor now drains your battery to about half. Coast, or fit a bigger reactor, to keep energy for your weapons.'],
    ],
  },
  {
    id: '2026-12-20-r',
    title: 'Steadier aim',
    items: [
      ['Steady holds the gun still', 'While you hold Steady (Space), your guns keep their angle however hard you fall, dash or get thrown, and still creep toward the cursor.'],
      ['Steady brakes rovers', 'With guns and no blade, Steady also hits a rover\'s brakes, even with the throttle held. From top speed it stops in about a second.'],
    ],
  },
  {
    id: '2026-12-20-q',
    title: 'One set of rules for lightning balls',
    items: [
      ['Every ball brakes', 'Storm Cell and Gargantua balls now slow down beside an enemy, as Ball Lightning and Chain Lightning already did. The Storm Cell still stops at your cursor and hangs its full time.'],
      ['Same burst, same mods', 'The Storm Cell\'s burst is 50, like the other two small balls (was 55). Long Arcs makes every arc 30% longer on any ball gun, so on Chain Lightning it now stretches the zaps and the burst as well as the leaps (5.2 m a leap, was 5.5).'],
    ],
  },
  {
    id: '2026-12-20-o',
    title: 'Meltdown',
    items: [
      ['Reactor cores go up properly', 'Shoot the casing off a core in the Reactor Hall and it now ends in a rolling fireball that stops at the walls, with burning casing thrown across the hall, a second detonation and black smoke. Its reach, timing and damage are the same.'],
    ],
  },
  {
    id: '2026-12-20-n',
    title: 'Straighter shots',
    items: [
      ['Aiming on the move', 'Bullets and shells now leave along the barrel instead of drifting the way your mech is moving, and laser sights no longer veer with you. The cannon and other slow guns gain the most.'],
    ],
  },
  {
    id: '2026-12-20-m',
    title: 'Saws fall',
    items: [
      ['Buzzsaw gravity', 'Buzzsaw blades now fall as they fly, so they arc and skip along the floor instead of flying flat. Aim above a distant target. The Ripper\'s saw flies as before.'],
    ],
  },
  {
    id: '2026-12-20-l',
    title: 'Smoother play',
    items: [
      ['Fewer stutters', 'Fewer dropped frames when your ping spikes, and the server and your browser both spend less time on pools of water and slag each tick.'],
    ],
  },
  {
    id: '2026-12-20-k',
    title: 'Dynamo Hubs',
    items: [
      ['Dynamo Hubs', 'A new rover mod (2 points): from 12 m/s, rising to full at 24 m/s, the rover mends up to 6 hp a second and deals up to 35% more damage. Its wheel hubs glow blue and crackle as the charge builds.'],
    ],
  },
  {
    id: '2026-12-20-j',
    title: 'Rooted mushrooms',
    items: [
      ['Roots that hold on', 'The roots under the Mycelium\'s giant mushrooms now grow out of the cap above and spread into the ground below, instead of stopping short of both.'],
    ],
  },
  {
    id: '2026-12-20-j',
    title: 'Shots in the water',
    items: [
      ['Liquid slows shots', 'Bullets, bolts and other shots slow hard in water, coolant, rot and slag: water about halves a round\'s speed each meter, and slag stops it in a couple. A slowed round hits for less, so ducking under is cover.'],
    ],
  },
  {
    id: '2026-12-20-i',
    title: 'Ground that breaks',
    items: [
      ['Blasts dig', 'Explosions on the Drift now take bites out of the rock. Small ones only scuff it, a mine or a barrel leaves a crater, and the biggest charges blow clean through. Decks, steel and ice stay put.'],
      ['Softer lightning', 'Ball Lightning and Chain Lightning burst for 50 instead of 70 over a slightly smaller area, and every lightning ball (Storm Cell and Gargantua too) barely scratches walls and rock.'],
      ['Rounder rock', 'The Drift\'s rock has rounded corners and rougher walls and ceilings instead of square blocks. Floors and ramps are where they were.'],
      ['Far walls blend', 'Where one biome of the Drift meets the next, the wall far behind now fades from one into the other instead of changing at a line.'],
      ['Rover wall jumps', 'Every rover can now drive a little way up a wall, and pressing jump while it clings kicks it off and up, so a crater is no longer a trap. Sticky Tires still climb much further. Bots in rovers use it too.'],
    ],
  },
  {
    id: '2026-12-20-h',
    title: 'Spider Monkey on Shift',
    items: [
      ['Shift jumps', 'The Spider Monkey jumps and throws with Shift by default, so W only moves up and WASD all scramble. Its modules move along to the next action keys. If you set your own jump key, it keeps it.'],
      ['Longer limbs', 'The Spider Monkey\'s arms are much longer, bend high over its body, reach further and move hand over hand smoothly. You can hang meters off a ceiling or a wall, and rounding a corner no longer drops you.'],
      ['Climb the background', 'The Spider Monkey can grab and climb background girders, scaffold legs, poles and chains.'],
    ],
  },
  {
    id: '2026-12-20-g',
    title: 'Spider Monkey',
    items: [
      ['Spider Legs are now the Spider Monkey', 'Four long arms instead of eight legs, and you throw yourself around with them. Hold WASD on a wall or ceiling to scramble along it fast, let go to grip, and jump to hurl yourself the way you point, on top of your speed. Walk into a wall to climb it.'],
      ['No more sticking by accident', 'The arms only grab when you press a key, so a plain jump past a wall or under a low ceiling no longer catches. Swinging now takes a second press of jump in the air, so a held jump is always a full jump.'],
    ],
  },
  {
    id: '2026-12-20-f',
    title: 'New ground after a restart',
    items: [
      ['The Drift starts somewhere new', 'When a Drift lobby is set up again or the server restarts, it sets off on a fresh stretch of the strip instead of the same opening squares as last time.'],
    ],
  },
  {
    id: '2026-12-20-e',
    title: 'Sound keeps up',
    items: [
      ['No more going quiet', 'Sound effects no longer cut out for good after a big pile-up of explosions and gunfire, and sound comes back by itself if your audio device drops out mid-game.'],
    ],
  },
  {
    id: '2026-12-20-d',
    title: 'Fast on the ground',
    items: [
      ['Ground builds keep their speed', 'Walkers, Spider Legs and rovers no longer brake back to their top speed after a dash, a slope or a jump: the extra speed carries. Hold a run at top speed and it builds to 15% faster.'],
      ['Momentum', 'A new mod for every walker and rover keeps nearly all the speed you gather, and builds a held run to 35% over your base.'],
      ['Spider Legs swing', 'Spider Legs run 30% faster and climb much faster. Jump while clinging flings you the way you point, on top of your speed, so catches and flings chain. Hold jump under a high ceiling to swing from it, pump with A and D, and let go to fly.'],
      ['Planted on the ground', 'Standing or driving on the ground, your guns kick half as hard and you take 10% less damage. Running or driving into something fast hits it harder.'],
      ['Walkers climb ledges', 'A walker pressing into a ledge a little over its head pulls itself up onto it.'],
    ],
  },
  {
    id: '2026-12-20-c',
    title: 'Actives and a weapon pass',
    items: [
      ['Eight active abilities', 'Afterimage, Slam and Recall go in the dash slot; Field Burst, Overcharge, Emergency Patch, EMP and Saw Ring are modules. They cost no energy, only a cooldown, and the HUD counts the seconds until each is ready.'],
      ['Saws hunt', 'Buzzsaw blades bounce up to 8 times and turn toward the next enemy after each cut, and a blade held up knocks them aside instead of breaking them. The Ripper\'s saw circles nearby enemies before it flies home.'],
      ['Plasma Gatling runs on heat', 'The Gatling costs little energy now. Its bolts hit harder as the barrels heat up and glow, until it has to vent.'],
      ['Annihilator holds on', 'The Annihilator turns almost as fast as a Beam, sets what it holds on fire as it builds, and only cools off slowly when you let go.'],
      ['Energy weapons scale', 'Beams now hit harder on bigger mechs, and plasma hits harder from a fuller battery. A new Overcharged Coils mod adds 20% damage to energy weapons for 20% more energy.'],
      ['Toned down', 'Dragon\'s Breath does 30% less damage, and Gold now cuts energy damage by 30% instead of half.'],
      ['Bots fire properly', 'Bots now use the Pulse Repeater, Plasma Gatling, Annihilator and Pulse Nova properly instead of letting go too soon.'],
    ],
  },
  {
    id: '2026-12-20-b',
    title: 'The Drift comes alive',
    items: [
      ['Fire that moves', 'A broken gas valve in the Foundry Works now roars out a flickering jet of flame instead of a still picture, and it is drawn exactly as far as it burns.'],
      ['Lava gives off heat', 'Lava throws embers, bubbles and spatter, and coolant, sludge and water stir too. Slag falls run and glow like molten rock.'],
      ['Pistons are machines now', 'Pistons hang from a cylinder in the ceiling on a sliding ram and hiss before they slam. They can no longer drag you into a wall or push you through the floor.'],
      ['Every hazard warns you', 'Across all twelve biomes, hazards show where and when they will hurt: a ring for a blast, a glow that builds before a strike, dust under a stone about to fall.'],
      ['Graphics settings matter more', 'Low keeps the warnings and drops extras. High is the full look, and Ultra adds heat shimmer, more light and more smoke.'],
      ['Railgun slugs show', 'Railgun slugs leave the rails white-hot: a bright orange streak and a thicker vapor trail, so you can see where the shot went.'],
      ['Bots crack when hurt', 'A badly hurt bot breaks its own way: some panic and spray wildly, emptying their battery, cowards run and hop away, and the bold ones charge you with everything firing.'],
    ],
  },
  {
    id: '2026-12-20',
    title: 'Twelve places in the Drift',
    items: [
      ['Every biome is its own place', 'All twelve stretches of the Drift are rebuilt, each with its own ground: giant mushrooms, a foundry, wrecked ships, storm drains, a running subway, open sky over sandstone, and more.'],
      ['Pools that fit the rock', 'Water, lava and sludge in the Drift now fill the rock they lie in instead of sitting on it as flat blocks. Posts, girders and worn rock match the place they are in, and one kind of rock runs unevenly into the next.'],
      ['Things that bite', 'Amethyst spikes hurt, snap off and fall. Look out for stalactites, slag falls, quicksand, lightning, control rods and trains, and watch for the warning each one gives.'],
      ['Use them on each other', 'Shoot down an anchor, tip a ladle of melt, cut a rope bridge or lean on a dynamite plunger, and the kill is yours. Anything you throw at a pilot now counts as your hit too.'],
      ['Burns that fit the ground', 'With Ultra graphics, explosions char the terrain in a burst of rays and fire leaves brown, blotchy burns that climb walls. Both follow the shape of the rock.'],
      ['Arm blades hold their guard', 'A hit on a guarding Arm Blade, Titan Arm or Piston Arm no longer sends the blade spinning round to the other side. It springs straight back to where you were holding it.'],
      ['Back and Forward work', 'Your browser\'s Back and Forward buttons now move between Play, the Hangar and the other pages instead of leaving the site.'],
      ['Boards fixed', 'The Best runs board in a match shows each run on one line again, and on a phone the Leaderboard\'s column names no longer sit on top of the first rows.'],
      ['More hull as you level', 'Your hull grows 8% with every level, for free. A level 15 mech has about twice the hull it used to.'],
      ['You can see who is aiming at you', 'When another pilot steadies a scoped gun, you see its red laser. It turns thick and bright when it rests on you. Your own laser is now green.'],
      ['Scopes show the drop', 'Laser sights curve with the shot and end where it will land, most clearly on the Cannon and Howitzer.'],
      ['Bots aim like people', 'Bots take a moment to notice you, bring their aim over, follow you and hold before they fire. Dash or break their line of sight and they have to start again.'],
      ['Bots keep their scopes up', 'A bot with a scoped gun now holds its laser on you while it lines up a shot, instead of flicking it on for a moment. It shows on crates before it shoots them too.'],
      ['Hull bar warns you', 'The hull bar at the bottom of the screen is now the same green as the one over your mech. When your hull is low it flashes, glows red and throws sparks with your heartbeat, faster as you near zero.'],
      ['Signing in during an update', 'Signing in while an update deploys now says so instead of showing an error number, and if the server has signed you out, the site takes you back to the sign-in page instead of still showing your name.'],
      ['Catwalks you can shoot through', 'The platforms you jump up through are now drawn as open catwalks, and shots, beams and blasts pass through them. Bodies still land on them from above.'],
      ['Lighter rank badges', 'Boards full of rank badges no longer slow down weaker devices. Badges in lists are now still pictures, and the big one on a profile still moves.'],
    ],
  },
  {
    id: '2026-12-19-b',
    title: 'The Drift',
    items: [
      ['A map that moves', 'The Drift is a new unranked lobby in a mine that never stops moving. New ground opens ahead, and the Scour, a boring machine as tall as the arena, grinds up everything behind you.'],
      ['Eight new weapons', 'Meteor Blade, Thousand Cuts, Piston Arm, Twin Miniguns, Inferno Lance, Ripper, Annihilator and Plasma Gatling sit at the far ends of the weapon trees.'],
      ['Ultra graphics', 'Rock, shields and metal heat up and glow where they are hit, then cool. It turns itself on if your computer keeps up, and you can change it in Settings.'],
      ['Platforms you can drop through', 'Bodies that walk or drive now land on them every time, and hovering ones still pass through. Press Down once to drop through one; the next one catches you.'],
      ['Sound', 'Fire is one steady roar instead of a tick, and many things that were silent now have a sound.'],
      ['The cursor answers your clicks', 'In the arena the cursor closes in while you hold fire, turns orange while the weapon works, fills a ring as it charges and jumps with each shot or cut. It shakes red at a press that can do nothing, such as on a reload or an empty battery.'],
    ],
  },
  {
    id: '2026-12-19',
    title: 'Mods for every weapon',
    items: [
      ['Mods that fit', 'Every weapon, body and module now has its own short list of mods, most of them new. Mods that did little or nothing on a weapon are gone from it, and any you had fitted there come off and give their points back.'],
      ['Some to try', 'Crossfire aims both Akimbo guns at your cursor, Proximity Fuse bursts a Howitzer shell as it passes someone, Loose Footing lets you move while the Nova charges, and Flame Exhaust burns whoever chases a Dragster.'],
      ['Easier to read', 'The hangar now shows each mod\'s name and cost next to the part, with a tick on the ones you have fitted.'],
    ],
  },
  {
    id: '2026-12-18-d',
    title: 'Why did my points reset?',
    items: [
      ['Runs end', 'You get one life at each level. Dying at the top level ends the run for good, and the next one starts from the first level\'s points. Your saved builds stay, and with an account so do your rating and XP.'],
      ['Easier to see coming', 'The arena and the hangar now count your lives, your final life is called out, and the run report starts with what resets and what you keep. Leaving a match or losing the connection ends a run too.'],
    ],
  },
  {
    id: '2026-12-18-c',
    title: 'Outrun the fire',
    items: [
      ['Putting out fire', 'Moving fast blows out a burn. The faster you go, the sooner it dies: running helps a little, a dash or nitro helps a lot, and flying flat out helps most. Standing still, you take all of it.'],
    ],
  },
  {
    id: '2026-12-18-b',
    title: 'Fire',
    items: [
      ['Burning', 'Fire builds up faster and stacks: the more a mech is burning, the harder and longer it burns, dying down bit by bit instead of stopping after two seconds. Incendiary Rounds and Dragon\'s Breath hit harder for it.'],
      ['Flamethrower', 'The Napalm Thrower is now a proper Flamethrower: a wide, straight jet of fire out to about 10 m that washes through mechs and past blades. It no longer lobs globs or leaves pools, and it does over three times the damage.'],
    ],
  },
  {
    id: '2026-12-18',
    title: 'Fixed lag LOL',
    items: [
      ['Less lag', 'Bots no longer stall the server for a moment when they spawn on the cavern maps. Your browser does half the physics work after each server update and spreads any catching up over several frames, so a hiccup no longer turns into a freeze.'],
      ['Weapon mastery skins', 'Get 5, 10 and 25 kills in one life in a ranked lobby, against at least 3 different pilots, to earn Blooded, Decorated and Ascendant skins for every weapon you carried. Pick them on the Cosmetics page.'],
      ['Reward packs', 'Past the last named reward, the track keeps going: each pack draws something you don\'t own yet. Lots of new paints, patterns, name tags, level badges and emotes to find.'],
      ['Cosmetics page', 'The inventory is one panel with a tab per slot, the reward lists are shorter, and Claim all takes everything that is ready.'],
      ['Ball guns', 'Gargantua is no longer all or nothing: let go past half charge for a smaller ball. Every ball gun now sounds and glows differently once it passes half and full charge, and the charge bar has a notch at half.'],
      ['Chat', 'Admins can clear chat with /clearchat in a match or the Clear key on the Chat page.'],
      ['Fixes', 'Leveling up while the hangar was hidden now shows when you open it.'],
    ],
  },
];
