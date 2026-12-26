# AGENTS.md

## Architecture

- `src/core/`: Pure, DOM-free TypeScript tracking and hit-detection code (RGB to HSV conversion, RLE blob detection, stick/foot track association, stick/foot velocity hit detection, tape-free `KickMotionDetector`, and dataset recording schema). Keep `src/core/` free of `window`, `document`, `localStorage`, `navigator`, and `HTML*` types so it stays portable to native wrappers.
- `src/app/`: Browser camera, cover-cropped `160x120` frame scanner, Web Audio drum engine, build metadata, canvas overlay renderer, pointer zone editor, `localStorage` persistence, HUD controller, and `MediaRecorder` dataset exporter.
- `src/main.ts`: App bootstrap and frame/render loops.
- `src/bench/`: Synthetic drummer and tracker scorer. It renders seeded scan frames with known tip positions and beats, runs the real `src/core/` tracker on them, and scores the result. Nothing here ships in the app.

## Commands

- `npm run dev`: Start local Vite dev server.
- `npm run check`: Run `npm run typecheck && npm test && npm run build`.
- `npm test`: Run Vitest unit tests and performance benchmarks.
- `npm run build`: Build static assets into `dist/`.
- `npm run score`: Score the tracker on the synthetic tuning scenarios. Run it before and after every tracking change: `-- --save .worker/before.json`, then `-- --compare .worker/before.json`. Add `--held-out` once a change is settled, and never tune against that set. Results are synthetic, so do not present them as real-world accuracy.
- `npm run score -- --fixture src/bench/fixtures/parity.json`: Rewrite the results that the native app must match. Run it when a tracking change is meant to alter them, and copy the file to the native repository with the matching change.

## Coordinate Contract

- Both the `<video>` element (`object-fit: cover; transform: scaleX(-1)`) and the offscreen `160x120` scan canvas apply the same cover-crop and horizontal mirror.
- All tracking coordinates, hit zones, and exported centroids/hits use normalized `[0, 1]` stage coordinates in that mirrored portrait space (`x: 0` left, `x: 1` right, `y: 0` top, `y: 1` bottom).

## Repository Hygiene

- Public MIT-licensed repository: keep code, technical docs, and code decisions only. Keep secrets, tokens, `.env*` files, and private local paths out of git.
- **Source of truth:** live `src/`, tests, `git`, worktrees, and GitHub Issues/PRs. Verify state from them rather than prose docs.
- Put tasks, build plans, and checklists in GitHub Issues and PRs; put disposable worker briefs, logs, and scratch in `.worker/` (git-ignored).
- Keep the repo free of committed plans, audits, trackers, status logs, or handovers. Do reversible code, test, and doc work without human-blocker checklists.
