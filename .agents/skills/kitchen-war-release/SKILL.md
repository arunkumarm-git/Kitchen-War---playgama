---
name: kitchen-war-release
description: Use when adding Playgama Bridge, multiplayer, or preparing a Kitchen War build for Playgama.
---
# Integration
- Initialize Bridge before anything else. Bridge 2.2.0 or newer.
- Multiplayer token goes in playgama-bridge-config.json under saas.publicToken. Ask me for it; never make one up.
- Check multiplayer.isSupported before online play.
- Send game_ready at the first playable frame.
- Obey pause and audio events. Ads, saves and purchases only through Bridge.
- Language from the platform, English fallback.
- chef.js uses module.exports: convert it to an ES export without changing the looks.
# Release checks
- [ ] No external requests except Bridge; no third-party analytics or login
- [ ] Mouse, keyboard and touch all work; portrait and landscape tested
- [ ] Desktop play area no wider than 2:1
- [ ] Sound can be turned off and on
- [ ] Hidden tab: no sound; offline match pauses; online host hands over or reconnects cleanly
- [ ] Two browser windows can play together; closing the host does not break the match
- [ ] Offline with bots works with multiplayer disabled
- [ ] Zip has index.html at root, under 300 MB
- [ ] Tested in the Playgama QA Tool
