# Development and releases

[← Overview](../README.md) · [Setup guide](../DOCS.md)

## Local development and Node deployment

Use **Node 24+**. Copy [`.env.example`](../.env.example) to `.env`, set the Home Assistant URL/token and dashboard password, then:

```sh
npm ci
npm run dev
```

Vite serves the dashboard and the same authenticated API/WebSocket proxy on port 8080. When the page is opened on `localhost`, `127.0.0.1`, `[::1]` or a `.localhost` name, a tiny tag with the host sits at the top edge so a local server is not mistaken for the live one. Development and preview use the same data directory unless `DATA_DIR` is changed. Never run two servers against one data directory.

If a dependency upgrade leaves a previously running development server serving a blank page with module or schema errors, stop that Vite process and restart it with `npm run dev -- --force`. Keep any explicit port option. Open Settings in a fresh tab to verify the dependency cache was rebuilt.

For the production Node server:

```sh
npm run build
npm start
```

Production builds publish `/version.json` from the same `config.yaml` version shown in the footer. Open screens check it every minute while visible, when waking or reconnecting, and after a page download fails. A different version shows a refresh notice; refreshing remains manual so edits are not interrupted. Page failures show a retry action while keeping navigation available. Development uses Vite's live updates instead.

Node and Vite read `.env` automatically; already-set environment variables win. Required values are `HOME_ASSISTANT_URL`, `HOME_ASSISTANT_TOKEN` and `DASHBOARD_PASSWORD` (at least 12 characters). For a trusted local network, set `DASHBOARD_AUTH_DISABLED=true` to skip login and make `DASHBOARD_PASSWORD` optional; it defaults to `false` and accepts only `true` or `false`. This also works in Docker Compose. `HOME_ASSISTANT_URL` is an HTTP(S) origin without credentials, path, or trailing slash. `PORT` defaults to 8099 for the Node server; Vite uses its own `--port` option. `DATA_DIR` selects the persistent directory.

PDF conversion requires Poppler (`pdfinfo` and `pdftoppm`): `brew install poppler` on macOS or `apt install poppler-utils` on Debian/Ubuntu. The Docker image includes Poppler and fonts.

## Verification

```sh
npm test
npm run test:server
npx tsc --noEmit -p tsconfig.app.json
npm run lint
npm run build
npm run test:ha-app
npm run test:release
npm run test:deploy
```

Server tests require Poppler and permission to open local test ports. The container smoke test requires Docker. Tests use temporary data and fake credentials; they do not connect to your household or control devices.

For compact output, use `npm run --silent test:silent` and `npm run --silent test:server:silent`. Passing tests show dots; failures retain their details. `deploy.sh` uses these commands automatically.

Vitest disables Node's native Web Storage in test workers so browser tests use jsdom's in-memory `localStorage` and `sessionStorage`. This avoids `--localstorage-file` warnings on Node 25+ without suppressing other warnings. jsdom keeps that storage for a whole test file, so `src/test/setup.ts` clears both after every test.

Tests that use `vi.useFakeTimers()` leave them with `restoreRealTimers()` from `src/test/timers.ts`, normally in `afterEach`. It unmounts, runs the timers still queued and then restores real timers. A bare `vi.useRealTimers()` discards jsdom's fake animation-frame interval, so Motion animations in later tests of the same file never finish. `src/test/setup.ts` fails any test that leaves fake timers on, and `src/test/timers.test.ts` rejects direct `vi.useRealTimers()` calls.

Tests must not depend on their order. `npm run --silent test:shuffle` runs the suite with files and tests in random order and prints the seed it used; repeat a failing order with `npm run --silent test:shuffle -- --sequence.seed=<n>`, or narrow it to one file with `npx vitest run <file> --sequence.shuffle --sequence.seed=<n>`. Common causes:

- Pages and routes load with `React.lazy`, so the first test in a file to visit a page sees its loading skeleton. After rendering or navigating, wait for the page with `await screen.findBy…` instead of a synchronous `getBy…`; it otherwise passes only when an earlier test already loaded that page. A test run alone with `-t "<name>"` shows this.
- Shared mock objects such as a hoisted `useApp()` value keep changes between tests. Reset them in `beforeEach` or `afterEach`.

`npm run test:ha-app -- <image>` tests an already-built image without rebuilding it; the release workflow uses this to test the exact image it publishes. `test:release` checks version validation, public-image verification, changelog generation and Home Assistant version slicing, publication retries, stale releases, concurrent Git updates and free-usage safeguards. It uses a fake registry and temporary local Git repositories; it does not contact GitHub or push images.

## Deploying this repository

From a clean `main` checkout with your code changes committed, choose one release command.

| Command | Next version from `1.2.3` |
| --- | --- |
| `./deploy.sh` or `./deploy.sh patch` | `1.2.4` |
| `./deploy.sh minor` | `1.3.0` |
| `./deploy.sh major` | `2.0.0` |

`npm run deploy` is an alias. Pass the bump type after `--`, for example `npm run deploy -- minor`. This script operates only on this repository; run each integration's own `./deploy.sh` separately. It fetches `origin/main` and stops if the checkout is behind or diverged. Committed local changes ahead of `origin/main` are included in the push.

Install the local test dependencies once:

```sh
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-test.txt
```

Docker must be running with enough disk space, Poppler must be installed, and GitHub CLI (`gh`) must be installed and signed in with `gh auth login`. The signed `public/shortcuts/Upload timetable.shortcut` must be present and committed; see its build command in the [setup guide](../DOCS.md). The script checks GitHub CLI, the PDF tools and the shortcut before changing `VERSION`, with setup instructions if anything is missing.

If the Docker smoke build fails with `TAR_ENTRY_ERROR ENOSPC: no space left on device`, Docker has run out of storage while unpacking dependencies. The frontend's 500 kB chunk warning is unrelated. Check `docker system df` and host disk space. In Docker Desktop, the Linux disk can fill even when the host has free space. To reclaim unused build cache older than one day, run `docker builder prune --filter until=24h`, review its prompt, then rerun `npm run test:ha-app`. This removes regenerable build cache; it does not prune containers, images or volumes. If space is still insufficient, inspect Docker Desktop's disk allocation before removing stored data.

The script bumps the selected component of `VERSION` and resets lower components to zero. Automatic bumps require a stable `MAJOR.MINOR.PATCH` version. It runs the UI, server, release and deploy tests, morning-summary and design checks, TypeScript, lint, production build and Docker smoke test. Only after all checks pass does it commit the version file and push `main`. CI then promotes `config.yaml`.

After pushing, it waits up to 60 seconds for that commit's release workflow to appear, then watches it until completion. Once the workflow succeeds, it pulls `origin/main` with fast-forward only, including the bot's configuration and changelog commit. The script stays running through the image build and publication. If the branch, commit or working tree changes while it waits, it leaves the checkout alone and asks you to pull manually.

**If any local check fails, the original version is restored and nothing is committed or pushed.** Concurrent edits are preserved. If the commit or push fails after testing, inspect the local release commit and finish the push manually; do not run the script again and bump twice. The script never force-pushes or resets your work.

If workflow discovery, watching or the final pull fails after the push, the release has already been requested. Inspect its GitHub Actions run, fix or retry it as needed, then run `git pull --ff-only origin main` after it succeeds. Do not rerun `deploy.sh` just to sync, because that requests another version.

`npm run test:deploy` exercises the deploy script with temporary local Git repositories and fake test/GitHub CLI commands; it never contacts GitHub or publishes a real release.

## Publishing an app update

`VERSION` is the requested release. `config.yaml` contains the version already available to Home Assistant. **Bump only `VERSION`**, leaving the published version for the workflow to update.

1. Finish the release changes, use descriptive commit messages, and run the [verification commands](#verification). The workflow generates the changelog.
2. Increase the plain version in the root `VERSION` file, for example from `0.9.8` to `0.9.9`. Use three numbers without a `v` prefix or prerelease suffix. Commit and push the changes to `main`, or merge a pull request containing the bump. No release tag is needed.
3. Watch **Publish Home Assistant image** in GitHub Actions. It builds and smoke-tests native AMD64 and ARM64 images from that commit. Inside the build checkout, it sets `config.yaml` to the requested version so the app displays the right version; the published repository configuration stays unchanged.
4. After pushing the versioned manifest, the workflow downloads both images using an empty Docker configuration to verify anonymous access, architectures, versions and source commit. It then commits the new `config.yaml` version and its `CHANGELOG.md` entry together to current `main`. Home Assistant can now offer the update with matching release notes. Pull the bot commit before your next local push; `deploy.sh` waits for this workflow and pulls automatically.

Changelog entries list commit subjects since the previous published source commit, excluding merge commits and the automated `chore: release …` version bumps. Changes committed during a build are included in the next release. Each generated section keeps a hidden `release-source` commit marker; preserve it when editing the notes. The workflow requires the previous published version's marker and stops if the new version already has an entry, rather than overwriting handwritten notes. Existing historical notes are preserved.

Keep version headings exactly `## 0.9.10`, without a `v` prefix or date. [Home Assistant's update dialog](https://github.com/home-assistant/core/blob/2026.10.0/homeassistant/components/hassio/update.py#L142-L158) starts at the latest version's heading and stops before the installed version's heading, including intermediate releases when versions were skipped. If the latest heading is missing, it falls back to the entire changelog; if the installed heading is missing, it cannot stop before older entries. The missing `0.9.9` and `0.9.10` entries have been backfilled from their successful builds.

If a build, push or public-image check fails, Home Assistant keeps the previous version. A newer `VERSION` request supersedes an older run. An older run never lowers the published version, and a concurrent push to `main` is preserved: the bot uses an ordinary push and fails rather than force-pushing. If other app configuration changed during the build, promotion stops; publish a new `VERSION` containing that configuration.

**Retries:** use **Re-run failed jobs** on the original run after fixing a transient failure, package visibility or push permission. If the version image already exists, the workflow verifies and reuses it without overwriting it, and requires it to match the original source commit. If code changed, bump `VERSION` again. **Run workflow** on `main` can start a pending release manually; when `VERSION` already equals `config.yaml`, it skips building and publishing. The initial `VERSION` file matches the existing `0.9.8` release, so installing this workflow alone does not release anything.

**GitHub setup:** the built-in `GITHUB_TOKEN` needs `packages: write` for GHCR and `contents: write` for the final bot commit; these permissions are declared in the workflow. Repository rules must allow that commit to `main`. If branch protection blocks it, promotion fails safely and the old version stays advertised. No personal access token or household configuration is needed. The bot commit changes only `config.yaml` and `CHANGELOG.md`, so it does not trigger another release.

**Package visibility:** the existing GHCR package remains public. For a new installation or fork, open the repository owner's GitHub **Packages → home-harmony-ui → Package settings → Change visibility** after the first push and make it **Public**, then rerun the failed job. A public repository does not automatically make its container package public. An existing package created elsewhere must also grant this repository Actions access.

**Free usage:** automatic builds run only for `VERSION` changes on `main`; manual runs are restricted to `main` too. All jobs use standard public-repository Linux runners, and every job is disabled if the repository becomes private. Node's automatic package cache is disabled; the workflow uploads no Actions artifacts or persistent build caches. Images are stored directly in GHCR, whose container storage and bandwidth are currently free. Jobs have time limits and releases are serialized. See [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) and [GHCR billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages); recheck pricing before changing runners, repository visibility, or storage settings.
