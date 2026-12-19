# Station Steps (prototype)

First-person train-station stepping game. Electron around a 2D canvas; placeholder shapes, no sound yet.
Rules: Pathwright's rules spec v1; levels: `levels/levels.json` (copy of Pathwright's file).

## Run
    npm install        # once
    npm start          # play (dev)
    npm run package    # builds dist/Station Steps-darwin-arm64/Station Steps.app

Flags (dev: `npx electron . --seed=5`, app: `open "Station Steps.app" --args --seed=5`):
`--seed=N` fixes the passenger seed, `--level=N` starts at level N, `--selftest` plays through and quits.

## Tests
    npm test           # rules engine against the spec (Node, simulated clock)
    npm run selftest   # real window, real key events, all 3 levels; screenshots in test-output/

## Controls
Letter on a lit tile = step. Esc = pause. R = restart (R steps instead when R is on a lit tile, level 3).
Enter on the end screen = play again. Esc/R are ignored during the win cue.
Keys: the printed letter on Latin layouts (QWERTY, Dvorak, Colemak, AZERTY); physical position on
non-Latin layouts (Thai). Losing window focus mid-run pauses; coming back resumes.

## Files
- `src/engine.js` rules only (timer, passengers, fails, wins), testable in Node
- `src/game.js` first-person renderer, input, HUD
- `main.js` / `preload.js` Electron window, loads levels.json
