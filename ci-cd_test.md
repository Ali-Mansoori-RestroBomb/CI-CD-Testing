# Test Coverage Overview

All 12 listed projects contain tracked test files. Counts include files named `*.test.*`, `*.spec.*`, or Python `test_*.py`, and exclude dependency/build directories.

| Project | Test files | CI test command / status |
| --- | ---: | --- |
| client | 614 | `npm test` (Vitest) |
| cms-app | 14 | `npm test` (Vitest) |
| connect-extension | 16 | `npm test` (Vitest) |
| customer-pwa | 81 | `npm test` (Vitest) |
| finder-pwa | 39 | `npm run test:run` (Vitest) |
| fleet-pwa | 3 | `npm test` (Vitest) |
| print-agent-desktop | 33 | `npm test` (Node test runner) |
| restrofinder-web | 3 | Tests exist, but there is no test script and the workflow doesn't run them. They can be run with `node --test lib/*.test.js`. |
| server | 1,061 | `npm test` (Node test runner + Vitest). No Python test suite found. |
| sling-agentic-module | 207 | `pytest -q` (Python requirements and pytest config are present) |
| tools | 5 | The workflow runs 3 Python tests with `pytest -q wakeword/tests`. Its 2 JavaScript tests aren't included in that command. |
| website | 33 | `npm test` (Node test runner); the script runs `lib/*.test.js` |

The package scripts and Python setup are in each project's `package.json`, pytest configuration, and requirements files.

## Important CI Issue

The current workflow refers to paths under `restrobomb/` (including its change filters and job working directories). In this checkout, project folders are at the repository root and there is no `restrobomb/` directory.

As configured, the workflow may fail to detect project changes, and its working directories won't resolve. **Fix those paths before relying on the workflow.**

## Lint Status

**Lint present:** only `restrofinder-web` and `website` have lint.

**Action needed:** add lint to the other repos.