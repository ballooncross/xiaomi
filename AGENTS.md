# Personal Radar Agent Instructions

## Deployment And Branching

- Production code must end up on the repository's canonical branch.
- After deploying, or as part of deployment, always merge the deployed code into `master`.
- Do not leave production-only changes on a workspace, feature, or deployment branch without merging them back to the canonical branch.
- Before merging, run the relevant checks for the change; for normal app changes use `npm test`, `npm run check`, and `npm run build`.

## Trend Freshness

- Web trend, news, and opportunity items must carry the source publication date through every ingestion path. Do not substitute the ingestion timestamp when the publication date is missing.
- Treat web trend, news, and opportunity items with a missing or invalid publication date as unverified and exclude them from the radar.
- Verify freshness fixes against the stored production row and the original article date, not only normalized in-memory fixtures.

## Interest Processing Lanes

- `watch_topics.feed` is the authoritative routing field: `concerts` or `trends`.
- Concert interests are event trackers only. Never send them to news search, AI trend prompts, trend scoring, trend feedback learning, active-story follow-ups, or interest optimization.
- Trend `category` values classify results but never route ingestion. Concert entries use `general` because concerts are represented by `feed`, not by a category value.
- Actual source subscriptions belong to the source subsystem. Do not model a source as a user interest keyword.
- Interest `mode` is `follow`, `deprioritize` or `blacklist`, and every mode is per account. Only `follow` interests drive fetching, search prompts and score boosts; check `mode === 'follow'`, never `mode !== 'blacklist'`. `deprioritize` sinks matching items, `blacklist` hides them.
- Ticketmaster SG answers every `/activity/detail/...` page with a 401 bot check, from Cloudflare and from this Mac. Read the `/categories/concerts` listing and follow its `.page-show-more` `data-action-url` pages instead; each card carries the show date, time, title, sale status and image.

## Versioned Deployments

- Production deploys via GitHub Actions on `master`. The workflow runs `npm version patch` before build/deploy, then commits `package.json` / `package-lock.json` with `[skip ci]` after a successful deploy so the live footer and git stay aligned.
- Do not manually bump the patch version just for a normal production deploy; CI owns that. Prefer intentional pre-bumps only for special releases.
- After merging, confirm the GitHub deployment succeeded, Cloudflare production references the merged commit, and the live footer shows the new patch version.

## Local Agent Status

- The local agent reports every tick to `POST /api/agent/status` with `running`, `ok`, or `error`.
- Keep the `local-agent` entry in the 定时任务状态 list aligned with that endpoint so stale runs and failures remain visible to admins.
- Only one runner may be active per machine. Loop mode (`npm run agent` without `--once`) must refuse to start while the launchd scheduler is installed or another agent process is running, unless `--force` is given. Use `npm run agent:status` to inspect scheduler state, live processes, and the log before starting or installing anything.
- Every network step in `scripts/run-agent.sh` must time out on a connection that goes silent after connecting, not only on the connect itself. launchd starts no new cycle while a run is alive, so one hung `git fetch` stops the agent until someone kills it.

## COE Notifications

- Poll COE results through a dedicated hourly cron trigger. Keep this check independent from general concert and trend ingestion so slow or failed ingestion cannot delay a result notification.
- Route the dedicated COE trigger by its cron expression. Keep `COE_CHECK_CRON` and `wrangler.cron.toml` aligned.

## Package Tracking

- Package tracking data is user scoped. Telegram commands must resolve the linked chat to a Personal Radar user before reading or changing packages.
- Run package checks at 08:30 Singapore time and notify only when a new provider event is stored.
- Retry unresolved tracking numbers for seven days, then move them to `needs_attention` and stop automatic checks.
- Archive delivered packages only after the delivery update has been handled successfully.
- Removing a package permanently deletes its event history and stops future checks and notifications.
- Provider additions are code changes. Keep provider parsing behind adapters and retain provider fixture tests.
- YXD requires browser rendering for reliable results. MH56 is server rendered. D-EXI `LX...` lookups require the tracking-field update and result-row selection requests, the Chinese search-button value, day-first timestamps in Singapore time, and a browser-compatible user agent for full details. Preserve non-empty cells after a D-EXI status because they contain supplemental values such as the estimated-arrival date.

- `YD...` numbers are not unique to MH56. LSGJWL (`lsgjwl.nextsls.com`) also issues them, so route `YD` to MH56 first and LSGJWL second, and never lock a provider onto a package until a lookup returns events. LSGJWL is a JSON endpoint: `GET /tracking/app?inajax=1&tracking_number=...` returns `status: 1` with `data.shipment.traces`, or `status: 0` when the number is unknown. Its trace times are UTC+8.
- Once an event confirms arrival or customs processing in Singapore, persist priority checking even if later provider wording changes. Priority packages run at 08:30, 12:30, 16:30, and 20:30 Singapore time.
- Derive D-EXI package status from its newest detail event. Keep the manual delivered action as a fallback for unrecognized provider wording, and archive that acknowledged update without a redundant notification.

## Promotion Tracking

- The Ride Side check runs in the cron Worker at 08:30 Singapore time. To verify a fix, run it now with `POST /api/admin/jobs` and `{"job":"promotions"}`, then read `promotion_checks` in D1. Pages forwards the job to the cron Worker's `/promotion-check` so it runs in the same environment as the daily check.
- The store prints discounts inside banner images with empty alt text. A check queues banners without stored text in `promotion_image_queue`, the local agent reads them with its configured backend through `/api/agent/promotion-banners`, and storing the last one re-runs the check. Each check replaces the queue.
- The price check reads the boots and bindings collections' `products.json`. The newest model year is the current season; past-season clearance never counts as a promotion, and a current-season sale needs at least three products and a fifth of the season marked down. Banner reading by the local agent stays the source for code-based or checkout-only offers.
- Workers reject `fetch` with `redirect: 'error'`. Use `redirect: 'manual'` and treat a 3xx status as a failure.

## AI Usage

- Pages and the cron Worker never call an AI service. Server-side summaries, scoring, and digests stay rule-based.
- AI work belongs to the local agent and uses the backend configured by `AI_BACKEND` in `scripts/.env` (`codex`, `claude-code`, `chatgpt`, `claude`, `deepseek`, `ollama`). Do not hard-code one backend; image tasks must check `IMAGE_BACKENDS` and report an unsupported backend as a tick error.

## Gym Exercise Search

- Recent exercise queries are frontend-only and stored in local storage under `personal-radar-gym-recent-searches`.
- Keep recent-query persistence out of backend APIs and databases.

## Navigation Configuration

- Define configurable navigation items in `src/lib/navigation.ts`. The settings UI, settings API validation, and route matching must share that definition so every displayed option can be persisted and opened.

## Automated Development Requests

- The coding subprocess may edit and test its isolated worktree, but must not commit, push, merge, or deploy. The development-request wrapper owns those actions.
- Detect changes against the captured base SHA, including commits created by the subprocess. Do not rely only on the working-tree diff against `HEAD`.
- Preserve the coding subprocess final response. A clarification is `needs_input`, not a successful no-op.
- Store each attempt and phase as durable D1 run and event records. Redact tokens and cap stored output.
- Mark a request completed only after required checks, publication to `master`, successful GitHub deployment, and live version verification.
- Run the required checks with `TZ=UTC` so they match the GitHub runner. Date logic and tests must derive "today" from `todayInSingapore()`, never from the local `Date` getters.
- When the GitHub deployment fails or times out, record a `deployment_failed` event with the workflow URL and the failed-step log excerpt, and put both in the request response. Never leave the timeline at `deployment_started`.
- Run the production local agent as scheduled single cycles from its dedicated `origin/master` worktree so code and configuration reload on every cycle.
- Build Codex CLI arguments through `scripts/lib/codex.ts`. The runner must pass `--ignore-user-config` so `~/.codex/config.toml` cannot change the model or load MCP servers into scheduled runs; model pinning goes through `CODEX_MODEL` in `scripts/.env`.
- Surface AI CLI failures as an `error` tick status with the one-line reason, not only as a local log line.
