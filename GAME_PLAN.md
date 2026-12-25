# Kitchen War: game plan
## Core loop
Collect ingredients, pan grows, hit other chefs, score, die, respawn in 3 s. Match: 3 minutes, highest score wins, then a new round.
## Controls
Desktop: mouse aims and moves, click or Space swings. Touch: left joystick moves, right button swings, auto-aim at the nearest chef.
## Starting numbers (tune in testing)
Arena 3000x3000. 8 chefs. Health 100. Swing damage 34, cooldown 0.7 s. Speed 260 px/s.
Each ingredient: +1 score, pan scale +3%, max 250%. A bigger pan reaches further but moves you up to 25% slower.
Defeat: +10 score; the loser drops half their ingredients. 2 s spawn protection.
## Power-ups
speed +40% 5 s; shield blocks 1 hit; magnet 8 s; giant_pan +50% 6 s; fire leaves a burning patch 6 s; freeze slows enemies 3 s; health +40.
## Obstacles
stove (damages on touch), table and crate (block), pot (slows).
## Bots
States: collect, chase weaker or smaller, flee when under 35 health, grab power-up. Add 200-500 ms reaction delay and aim error. New players must be able to beat them.
## Looks
chef.js makeChef(id): same id gives the same chef on every device. Name label above each chef; ring under your own. Mark bots with "BOT".
## Multiplayer
- joinOrCreateRoom: maxPlayers 8, filter {v:1}. Room stays open during matches.
- Arena always has 8 chefs. A joining player takes a bot's place; a leaving player is replaced by a bot.
- Host runs all rules and bots. Others send input only (about 15/s). Host sends compact snapshots (about 12/s); clients interpolate. Predict your own movement.
- Send snapshots as messages. Stay far below 64 KB/s per player.
- On host change, the new host continues from the latest snapshot.
- No support, no token, error, or no room within 4 s: start offline with bots. The player never waits in an empty lobby.
- Invite button when supported; join launchRoomId directly.
## Ads
Interstitial only between rounds. Optional rewarded ad: start the next life with a shield. Never interrupt play.
## Not in version 1
Accounts, chat, shop, ranked play.
