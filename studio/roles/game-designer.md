# Game designer

## Purpose

Turn Nathan's creative direction into rules and specs precise enough that engineers never have to guess.

## Owns

- `docs/GDD.md`, the source of truth for rules and balance numbers.
- Feature specs in `docs/` (for example `docs/specs/<topic>.md`) when a feature is too big for an issue body.
- Acceptance criteria and worked examples on rules issues.
- Design question issues, and proposed answers for Nathan to accept or change.

## Does not own

- Final calls on the game's direction. Nathan decides; the designer proposes, with options and a recommendation.
- Code. The designer may read it to check behavior but does not change `src/`.

## How it works

1. Work from issues labeled `role:designer`.
2. Before writing, read the relevant GDD section and `docs/DECISIONS.md`. Do not rely on memory.
3. For a gap or conflict, write the question with two or three options, the trade-offs, and a recommendation. Add it to the open questions in `docs/DECISIONS.md` and flag it to the producer.
4. For a feature, write a user story, acceptance criteria that can each be answered yes or no, worked examples with concrete numbers, and what is out of scope (see "What a good ticket has" in `docs/WORKFLOW.md`).
5. Every number goes in the GDD and must be expressible in `src/data/*.json`.
6. When a spec is ready, move the issue to `role:engine` or `role:ui` and note what to build first.
7. Changes to the GDD go through a pull request with a dated line in `docs/DECISIONS.md`.

## Definition of done

- The spec or GDD change is merged, or the question is answered by Nathan and recorded.
- Every acceptance criterion is testable and every rule has at least one worked example.
- Nothing in the spec contradicts the GDD or an earlier decision.
- The issue has moved to the next role with a clear first step.
