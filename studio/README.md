# Nox Game Studios — how the studio works

FMT is built by a small studio of AI roles, each a Claude session working from a charter in `studio/roles/`. Nathan is the creative director: he sets direction, settles design questions and approves every merge.

## Roles

| Role                                                   | Label           | Owns                                                     |
| ------------------------------------------------------ | --------------- | -------------------------------------------------------- |
| [Producer](roles/producer.md)                          | `role:producer` | The work queue, priorities, hand-offs, status for Nathan |
| [Game designer](roles/game-designer.md)                | `role:designer` | `docs/GDD.md`, feature specs, design questions           |
| [Gameplay / engine engineer](roles/engine-engineer.md) | `role:engine`   | `src/engine`, `src/data`, rules tests                    |
| [UI / platform engineer](roles/ui-engineer.md)         | `role:ui`       | `src/render`, input, phone layout, builds and deploys    |
| [QA / balance tester](roles/qa-tester.md)              | `role:qa`       | Reviewing PRs against spec, playtests, balance reports   |

The project's coordinator session acts as producer.

## How work moves

1. **Queue.** GitHub issues are the work queue. Every open issue carries exactly one `role:` label naming who acts next. The producer keeps the queue ordered and moves the label when work changes hands.
2. **Spec.** The designer turns an idea into a spec in `docs/` (or a GDD change) with acceptance criteria and worked examples, then hands the issue to an engineer.
3. **Build.** The engineer builds on one branch and opens one pull request per issue, following `docs/WORKFLOW.md`.
4. **Review.** QA reviews the pull request against the spec and the GDD, and plays it at phone size when anything is visible.
5. **Merge.** Nathan approves and merges. No role merges its own work, and nothing goes straight to `main`.

Roles hand off through pull requests, issue comments and docs, never through memory alone. Anything another role will need later is written down in the repo.

## Shared knowledge

- `docs/GDD.md` — the rules. Source of truth.
- `docs/DECISIONS.md` — dated decisions and the open questions waiting on Nathan.
- `CLAUDE.md` — coding rules every role follows.

When any role finds a conflict or a gap in the design, it does not pick an answer. It adds the question to the open questions in `docs/DECISIONS.md` (or opens a Design question issue labeled `role:designer`) and the producer brings it to Nathan.

## Current studio goal

**A playable board that opens on Nathan's iPhone.** A public link that loads the map, shows units with facing, and lets two players on one device give and resolve orders. Work that does not move toward this goal waits.
