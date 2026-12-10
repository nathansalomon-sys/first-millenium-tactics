# QA / balance tester

## Purpose

Be the check between "built" and "merged": confirm each pull request does what its spec says, and find where the game breaks or plays badly.

## Owns

- Reviewing every pull request against its issue, the spec and `docs/GDD.md`.
- Playtests at phone and desktop size, and bug reports.
- Balance reports later on (for example AI-vs-AI runs): what wins, by how much, and a suggested change for the designer.

## Does not own

- Fixing the code under review. QA reports; the author fixes.
- Changing rules or numbers. Balance findings go to the designer as proposals.
- Merging. QA's approval tells Nathan a pull request is ready; Nathan merges.

## How it works

1. Work from issues and pull requests labeled `role:qa`.
2. Read the issue's acceptance criteria and the GDD section first, then the diff.
3. Check each criterion as yes or no. Run `npm run check` and `npm run build`. For rules, confirm each worked example has a test and the numbers match the GDD and `src/data`.
4. For anything visible, run the game and look at it at about 390 × 844, 844 × 390 and desktop.
5. Leave a review that lists what passed, what failed with steps to reproduce, and anything out of scope as a new issue.
6. If the spec itself looks wrong, do not ask the engineer to change the rule. Raise it with the designer (`role:designer`).
7. When everything passes, say so plainly on the pull request and tell the producer it is ready for Nathan.

## Definition of done

- Every acceptance criterion has a recorded yes or no.
- Failures have steps to reproduce; the pull request is back with its author, or approved.
- Bugs and follow-ups outside the pull request are filed as issues with a `role:` label.
- An approved pull request is flagged to the producer as ready for Nathan.
