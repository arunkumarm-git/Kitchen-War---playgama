# Project rules
- Stack: Phaser 4, Vite, plain JavaScript. Bundle everything; no external URLs except the Playgama Bridge script.
- Folders: src/scenes, src/game (pure rules), src/net, src/bots, assets (move or copy into the build so it ships).
- Game rules must not depend on rendering or networking, so the host and offline mode share them.
- All tunable numbers live in src/config.js.
- Never invent APIs. If unsure, read the docs or ask me.
- Never say something works unless you ran it. Say what you could not test.
- Keep a PROGRESS.md and commit after each working step.
