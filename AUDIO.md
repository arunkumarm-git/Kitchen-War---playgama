# Kitchen War audio guide
Files are in `assets/audio`. Every sound has `.ogg` and `.mp3`.

## Sound map
| File | Play when | Volume | Heard by |
|---|---|---|---|
| swing | A chef swings | 0.4 | Nearby |
| hit_1, hit_2, hit_3 | Pan hits a chef (pick at random) | 0.8 | Nearby |
| collect | Ingredient picked up | 0.4 | Self |
| splat | A splat appears | 0.5 | Nearby |
| powerup | Magnet or other pickup without its own sound | 0.6 | Self |
| speed, magnet, giant_pan, fire, freeze | That power-up starts | 0.6 | Self (fire and freeze: nearby) |
| shield | Shield picked up or blocks a hit | 0.7 | Nearby |
| heal | Health picked up | 0.6 | Self |
| defeat | A chef is defeated | 0.7 | Nearby |
| respawn | Your chef returns | 0.5 | Self |
| button | Menu or HUD button | 0.5 | Self |
| countdown | Each of 3, 2, 1 | 0.6 | Self |
| start | Round begins | 0.7 | Self |
| win / lose | Round ends (pick by your result) | 0.8 | Self |
| music_loop | During menu and match | 0.35 | Self |

For magnet, play `magnet` only, not `powerup` as well.

## Rules
- Load as `this.load.audio(key, [ogg, mp3])`; the key is the file name.
- Put all playback in one `src/game/audio.js` with `play(key, x, y)`, `music(on)` and `mute(reason, on)`.
- "Nearby": full volume within 300 px of your chef, fading to silent at 900 px.
- Limit: the same sound at most 3 times at once, and at least 50 ms apart.
- Vary pitch slightly (rate 0.95 to 1.05) for swing, hit and collect.
- Start audio after the first tap or click.
- Separate Music and Effects toggles, saved through Playgama Bridge storage.
- Mute for ads, platform audio-off and hidden tabs. Keep each reason separately, so ending an ad does not unmute a game the player or platform muted.
- Play sounds from game events on every device; do not send audio over the network.

## Test
- [ ] Each row plays once at the right moment
- [ ] Music loops without an obvious gap
- [ ] Toggles persist after reload
- [ ] Silent during ads and in a hidden tab
- [ ] Works on a phone
