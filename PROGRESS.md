# Kitchen War — Progress Log

## Phase 0 — Foundation & Toolchain Setup
- [x] Audited docs, assets (all 37 listed files present + unlisted `preview_sheet.png`), and live Playgama Bridge SDK v2 docs & Game Requirements.
- [x] Initialized git repository, installed `phaser` 4.3.0 & `vite` 8.4.6 (0 vulnerabilities).
- [x] Copied runtime SVGs to `public/assets/` (originals in `assets/` untouched; `cover_1920x1080.png` and `preview_sheet.png` excluded from `dist/`).
- [x] Created ES-export `src/game/chef.js`, `src/config.js`, `src/net/bridge.js`, `index.html`, `vite.config.js`, `public/playgama-bridge-config.json`, `CREDITS.md`.

## Milestone 1 — Offline Core Game
- [x] Pure fixed-step simulation (`src/game/simulation.js`), collision & exact `pan.svg` geometry (`src/game/collision.js`), deterministic PRNG (`src/game/rng.js`), constants (`src/game/constants.js`), bot AI (`src/bots/botAI.js`), offline session (`src/net/session.js`).
- [x] Wired `AUDIO.md` system (`src/game/audio.js`, all 22 keys / 44 `.ogg` + `.mp3` files copied to `public/assets/audio/`). Passed all 6 audio invariants.

## Milestone 2 — Juice, UI, Power-ups, Obstacles, Audio & Touch
- [x] Pure obstacles (`src/game/map.js`: 22 symmetric props from SVG geometry), all 7 power-ups (`speed`, `shield`, `magnet`, `giant_pan`, `fire`, `freeze`, `health`), countdown `3-2-1-GO!`, Final Rush (last 60 s golden x2 ingredients), streaks, bot `POWERUP` state & hazard avoidance. Passed all invariants + 185 s 8-bot sim.
- [x] `BootScene` loads all runtime SVGs (obstacles, power-ups, splats, joysticks, cuisine icons) + all 22 audio pairs; `sendGameReady()` fires on `MenuScene`'s first interactive frame.
- [x] `MenuScene` live animated 8-bot skirmish, title, PLAY button, Best/Wins badge, optional 6-cuisine selector (`chef_*.svg`, persisted via Bridge storage), BGM/SFX toggles, device-appropriate hint.
- [x] `GameScene` upgraded with obstacles (stove pulse, pot bubbles), all 7 power-up VFX, fire patches, freeze wave, splats (`MAX_SPLATS: 40`), swing arc smear, leader crown, hitstop, shake, speed ghosts, Final Rush pulse, floating popups, and every `AUDIO.md` cue.
- [x] `UIScene` with safe-area & `2:1` desktop framing, HP/score/pan/KO, active buff radial chips, clock urgency, leaderboard + crown, BGM/SFX/MENU pills, corner minimap, off-screen crown pointer, onboarding cue, scaled round-over podium modal (batched Bridge Storage save), and device-gated multi-touch joystick + auto-aim SWING button (`isTouchDevice()` strictly from `bridge.device.type`).
- [x] Fixed MenuScene unclickable buttons (`Container.setScrollFactor(0)` inside zoomed camera offset child hit-test by `scrollX`/`scrollY` in Phaser 4 `InputManager.js`) by splitting UI into `MenuUIScene` (`zoom = 1, scroll = 0,0`). Added SVG favicon in `index.html` to eliminate `favicon.ico` 404. Improved live menu camera to track the action.
- [ ] Live browser re-test pending user refresh at `http://127.0.0.1:5173/`.

## Milestone 3 — Progression, Retention, Leaderboards & Multiplayer
- [x] Phase A1: Pure `cosmetics.js`, `progression.js` (XP/levels/titles, Flow-State bot scaling, Weekly Kitchen Special, 7-day streak + Streak Shield, Welcome Gift, quests, achievements, free Bonus Chest), `playgama-bridge-config.json` declarations, Spicy Crit hits, Lucky Mystery ingredients, match telemetry metrics. Passed all invariants.
- [x] Phase A2: Playgama Bridge v2.5.3 wrappers (`leaderboards`, `dailyRewards`, `tasks`, `achievements`, `getServerTimeUtc`) in `src/net/bridge.js` + `src/net/profileService.js` (Bridge Storage only, zero `localStorage`, single batched startup read).
- [x] Phase A3: `GameScene` cosmetics (pan finish, ring color, splat tint, `Lv.X` badge), Spicy Crit VFX, Lucky Mystery sparkling drops, `MenuUIScene` hub (`GIFTS`, `QUESTS`, `STYLE`/Mastery, `RANKS` with All/Today/Week/Month tabs or offline Personal Bests & History, Zeigarnik closest-quest strip, Weekly Special, explicit `X` close buttons), `UIScene` animated Post-Match Rewards Cascade + tap-to-open Free Bonus Chest + Rival indicator. Caught & fixed Phaser 4 missing `tweens.fromTo`.
- [x] Mobile & responsive pass: dynamic `100dvh`/`100dvw` + `overscroll-behavior: none` + `env(safe-area-inset-*)` probe in `index.html`, pure `src/scenes/layout.js` solver (zero overlaps verified mathematically across 8 viewports including `320×568`, notched `390×844` & `844×390`, `720×720`, `768×1024`, `1280×720`, `1920×720`), strict touch isolation in `GameScene.js`, `SWING` label & stuck-touch reset on blur/visibility/round-end in `UIScene.js`, `visualViewport` + `orientationchange` scale refresh in `main.js`. Dev-only `?touch=1` preview hook (prod strictly follows `bridge.device.type` per Playgama 1.5.4).
- [x] Gameplay polish: `freeze` expanded (`520 px` wave, `0.08×` near-complete freeze, guaranteed fallback freezing closest living enemy even beyond wave radius, icy halo ring + `FROZEN!` popup); ingredients now heal slightly when damaged (`+4 HP` normal, `+6 HP` golden, `+10 HP` lucky).
- [x] Fixed mobile virtual joystick reliability: switched `UIScene` touch controls to native DOM `PointerEvent` + `setPointerCapture` on `game.canvas` (never drops moves or sticks on edge release / `pointerupoutside`, supports multi-touch + `?touch=1` mouse testing), anchored to visible stick center with instant frame-1 direction response within `1.65×` radius (plus floating fallback on lower-left half), active gold ring feedback, clean listener teardown.
- [x] All 8 Gameplay & Feel Upgrades (`v0.4.0`): Live Customized Chef Preview on menu, Pan Clash / Parry (`CLANK!`, recoil, `0` damage, `+10 px` parry grace), Dash / Dodge Roll (`Shift` / Right-Click / mobile `DASH` button, `3 s` cooldown, `0.14 s` iframes, bot dodges), Low-HP pulsing vignette + damage flash + guarded `vibrate()`, Ingredient Snack Combo (`3` in `2.5 s` → `+15%` speed `1.5 s`), 2-line Kill Feed ticker, Flaring Stove Telegraph (`38 s` cycle, `2.5 s` warn → `4.5 s` flare aura + bot avoidance), and idempotent live in-match Achievement Toasts. Passed all unit invariants + 8-viewport overlap tests including mobile `DASH`.
- [ ] Phase B (Live Multiplayer) & Phase C (Live SaaS Leaderboards, Ads, i18n, Telemetry, Release) pending `saas.publicToken`.

## Milestone 4 — Playgama Integration & Telemetry
- [ ] Pending Milestone 3.

## Milestone 5 — Release Packaging & QA
- [ ] Pending Milestone 4.
