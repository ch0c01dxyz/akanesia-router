# Repository sync and audit checkpoint

## Starting point

The local `master` branch advanced from `7c0d254e` to `c44afbde` by fast-forward. Existing tracked edits were backed up before the pull and then reapplied. The upstream lockfile already contained the local package metadata correction.

## Findings and changes

| Finding | Change |
| --- | --- |
| A late `7d` usage response could replace the `30d` selection. | Abort superseded requests and ignore their results and loading updates. |
| One usage event caused a full and an active statistics read for each SSE client. | Share reads across listeners handling the same event. A three-client regression test checks one read of each kind. |
| Overlapping processes sharing a port could overwrite or delete each other's heartbeat. | Give each process its own heartbeat, report stale entries, and release SQLite handles without taking over SIGINT and SIGTERM. |
| Executor discovery and defensive source checks could resolve paths under `tests/`. | Fall back to the executor module directory and anchor the source checks to the repository. |
| The Qoder catalog fixture diverged from the local list of known hidden IDs. | Share the ID list and restrict synthesized metadata to listed IDs after a successful catalog refresh. |
| Several Windows tests failed during setup, teardown, or collection. | Close SQLite handles before removal, supply an explicit OpenSSL test config, and register the NVIDIA tests with Vitest. |
| npm with `ignore-scripts=true` skipped the standalone asset copy. | Make the copy part of `npm run build`. The local RGBA favicon repair is included in the build. |

## Verification

- Windows, Node.js 24.15.0, npm 12.2.2, and Next.js 16.5.0. Build and test data used temporary directories.
- `npm run build` succeeded, generated 160 static pages, and copied the standalone assets and server wrapper with `ignore-scripts=true`. A direct import from the standalone directory loaded the default executor without starting the server.
- The focused regression run passed 58 tests in eight files. The dashboard race was also checked with a late response that ignored the abort signal.
- The full offline Vitest run from `tests/` covered 552 files. It passed 5,921 tests with zero failures, 30 skipped, one TODO, and 589 matching snapshots.
- Provider live tests and `npm run dev` were left for manual verification.
