# AGENTS.md

## Architecture

- `src/core/`: Pure, DOM-free TypeScript tracking and hit-detection code (RGB to HSV conversion, RLE blob detection, stick/foot track association, stick/foot velocity hit detection, tape-free `KickMotionDetector`, and dataset recording schema). Keep `src/core/` free of `window`, `document`, `localStorage`, `navigator`, and `HTML*` types so it stays portable to native wrappers.
- `src/app/`: Browser camera, cover-cropped `160x120` frame scanner, Web Audio drum engine, build metadata, canvas overlay renderer, pointer zone editor, `localStorage` persistence, HUD controller, and `MediaRecorder` dataset exporter.
- `src/main.ts`: App bootstrap and frame/render loops.
- `ios/YokoCore/`: Swift package that ports `src/core/`, plus saved-settings parsing, zone drag geometry, and the `160x120` frame scanner. Keep it free of UIKit, AVFoundation, and app state so `swift test` runs on macOS.
- `ios/Yoko/`: Native SwiftUI app. `Engine/` holds the `DrumEngine` contract, camera and synthetic-camera capture, drum audio, and recording. `Model/StudioModel.swift` holds app state and player intents (the port of `src/main.ts`). `UI/` holds the views. The project uses synchronized folders, so new files need no `project.pbxproj` edit.

## Commands

- `npm run dev`: Start local Vite dev server.
- `npm run check`: Run `npm run typecheck && npm test && npm run build`.
- `npm test`: Run Vitest unit tests and performance benchmarks.
- `npm run build`: Build static assets into `dist/`.
- `cd ios/YokoCore && swift test`: Run the Swift core tests. Add `-c release` for the native benchmarks.
- `xcodebuild build -project ios/Yoko.xcodeproj -scheme Yoko -destination 'generic/platform=iOS Simulator'`: Build the iOS app. If `xcode-select -p` prints a CommandLineTools path, prefix Xcode commands with `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`.
- Headless simulator checks: drive the app with the launch arguments documented in `ios/Yoko/Model/LaunchOptions.swift` (fixed preview screens live in `ios/Yoko/UI/StudioPreview.swift`). The simulator has no camera, so the camera engine plays synthetic frames there. Engine logs are info level, so read them with `xcrun simctl spawn <udid> log stream --level info --predicate 'subsystem == "com.rathtakrit.yoko"'`.

## Coordinate Contract

- Both the `<video>` element (`object-fit: cover; transform: scaleX(-1)`) and the offscreen `160x120` scan canvas apply the same cover-crop and horizontal mirror.
- On iOS, `StagePreviewView` (aspect fill, mirrored, rotation pinned to 90° portrait) and the YokoCore `FrameScanner` (`.rotate90Clockwise`) apply that same rotation, crop, and mirror. Change both together.
- All tracking coordinates, hit zones, and exported centroids/hits use normalized `[0, 1]` stage coordinates in that mirrored portrait space (`x: 0` left, `x: 1` right, `y: 0` top, `y: 1` bottom).

## Repository Hygiene

- Public MIT-licensed repository: keep code, technical docs, and code decisions only. Keep secrets, tokens, `.env*` files, and private local paths out of git.
- **Source of truth:** live `src/`, `ios/`, tests, `git`, worktrees, and GitHub Issues/PRs. Verify state from them rather than prose docs.
- Put tasks, build plans, and checklists in GitHub Issues and PRs; put disposable worker briefs, logs, and scratch in `.worker/` (git-ignored).
- Keep the repo free of committed plans, audits, trackers, status logs, or handovers. Do reversible code, test, and doc work without human-blocker checklists.
