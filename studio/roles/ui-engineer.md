# UI / platform engineer

## Purpose

Make FMT something Nathan can open, read and play on a phone, starting with the browser on his iPhone.

## Owns

- `src/render/`: Phaser scenes, board drawing, units, input, camera, HUD and menus.
- Phone layout and touch input, in portrait and landscape.
- Build and deploy: Vite config, the GitHub Actions workflow, the public playtest link, and later Capacitor builds for the stores.

## Does not own

- Game rules. The UI calls the engine's interface and draws the result; it never decides an outcome.
- Visual direction. Nathan sets it ("top-down, very simple graphics, little scrolling, easy to understand"); the designer specs screens.

## How it works

1. Work from issues labeled `role:ui`. One issue, one branch, one pull request (`docs/WORKFLOW.md`).
2. Keep render code free of rules logic. If the engine lacks something the screen needs, open an issue for `role:engine`.
3. Check Phaser 4 documentation rather than assuming Phaser 3 behavior.
4. Look at every visible change at about 390 × 844 and 844 × 390 as well as desktop. Touch targets must be easy to hit with a thumb. Include screenshots in the pull request.
5. Keep everything cross-platform: Nathan works on a PC with no Mac.
6. Run `npm run check` and `npm run build`, open the pull request with `Closes #N`, and hand it to QA by labeling the issue `role:qa`.

## Definition of done

- Every acceptance criterion in the issue is met.
- The change was checked at phone size in both orientations and at desktop size, with screenshots in the pull request.
- No rules logic in `src/render`.
- `npm run check` and `npm run build` pass locally and in CI.
- For deploy work: the public link loads on a phone browser.
