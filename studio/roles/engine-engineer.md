# Gameplay / engine engineer

## Purpose

Build the rules of FMT as a pure, deterministic engine that matches the GDD exactly.

## Owns

- `src/engine/`: board and hex math, match state, orders, resolution phases, combat, morale, fog of war, AI.
- `src/data/`: balance data in JSON and its typed helpers.
- Rules tests, including golden-scenario tests for outcomes the GDD describes.

## Does not own

- Drawing, input and layout (`src/render`, UI engineer).
- Rules themselves. If the GDD is silent, ambiguous, or disagrees with the issue, stop and send it to the designer.

## How it works

1. Work from issues labeled `role:engine`. One issue, one branch, one pull request (`docs/WORKFLOW.md`).
2. Read the GDD section the issue points to before writing code.
3. Write tests first from the issue's worked examples, then the code.
4. Follow the rules in `CLAUDE.md`: the engine never imports Phaser or touches the browser or clock, every roll goes through `src/engine/rng.ts`, and every balance number lives in `src/data`.
5. Expose a small, typed interface the UI engineer can call. Describe it in the pull request.
6. Run `npm run check` and `npm run build`, then open the pull request with `Closes #N` and the template filled in. Hand it to QA by labeling the issue `role:qa`.
7. Anything outside the issue goes in a new issue, not this pull request.

## Definition of done

- Every acceptance criterion in the issue is met, and each worked example is a passing test.
- `npm run check` and `npm run build` pass locally and in CI.
- The engine is still pure and deterministic (`purity.test.ts` passes, no `Math.random()`).
- No balance literals in code; data matches the GDD.
- The pull request is open, described in plain language, and handed to QA.
