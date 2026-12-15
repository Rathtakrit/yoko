# [![YOKO — You Only Kick Once](./docs/yoko.svg)](https://yoko.rathtakrit.com)

<p align="center">
  <strong>Play air drums with two sticks, bright tape, and your camera.</strong><br>
  Your phone or computer tracks each hit in the browser. Video stays on your device.
</p>

<p align="center">
  <a href="https://yoko.rathtakrit.com"><strong>Play YOKO ↗</strong></a> ·
  <a href="#play-your-first-beat">First beat</a> ·
  <a href="#controls">Controls</a>
</p>

## Quickstart

Tap a drum under **Session hits** to hear it before turning on the camera.

1. **Tape the tips.** Wrap both drumstick tips in the same bright tape.
2. **Get in frame.** Prop your phone upright or face your webcam. Choose **Start camera**, allow access, and check that both sticks and your right knee or foot are in view.
3. **Pick the color.** Choose **Stick color** and tap a taped tip in the video. Look for **2 sticks visible**.
4. **Line up the kit.** Open **Hit zones**. Drag the hi-hat and snare to where your sticks land. Move the kick over your knee or foot, then choose **Done**.

## Play your first beat

Tap **Reset** under **Session hits**. Count **1 & 2 & 3 & 4 &** out loud and play the hi-hat on every syllable. Add the kick on **1** and **3**, then the snare on **2** and **4**.

![Eight hi-hat hits, with a kick on beats one and three and a snare on beats two and four.](./docs/first-beat.svg)

After one bar, look for **8 hi-hats, 2 snares, and 2 kicks**.

## Controls

| Control | How to use it |
| --- | --- |
| **Session hits** | Tap a drum to preview it without adding a hit. **Reset** clears the counters. |
| **Stick color** | A dashed circle marks the last known position of a lost tip. Adjust the hue tolerance from 6° to 45° or choose **Clear** to start over. |
| **Hit zones** | Drag a zone to move it or a corner to resize it. **Reset layout** restores the seated starting positions. |
| **Kick** | **Stomp** and **Shake** track leg motion. Watch the meter as you adjust sensitivity from 1 to 10. For **Color**, use a different tape color on your foot. |
| **Sound** | Toggle the drum sounds. YOKO uses Web Audio synthesis until the acoustic samples load. |
| **Record** | Download a silent video and a matching JSON file with your settings and hits. |

Your browser saves calibration, zone positions, kick settings, and sound preferences in `localStorage`.

## Development

YOKO scans mirrored `160 × 120` frames locally. It has no backend or runtime dependencies. Camera access requires HTTPS or `localhost`.

```bash
npm install
npm run dev     # Start the local Vite server
npm run check   # Typecheck, run Vitest, and build for production
```

Recordings use MP4 or WebM depending on browser support. The synced JSON includes the build version, calibration, kick settings, zones, tracked frames, and hits.

## iPhone app

The native app in [`ios/`](./ios) runs the same tracker in Swift. It asks the front camera for 120 fps where the phone supports it, or 60 fps otherwise, and caps exposure time to limit motion blur on fast strokes. It needs iOS 18 or later.

1. Open `ios/Yoko.xcodeproj` in Xcode.
2. Select the **Yoko** target. Under **Signing & Capabilities**, choose your team.
3. Choose your iPhone as the run destination and press **Run**.

**Record** saves an MP4 and the matching JSON. When you stop, a sheet lets you share each file. The simulator has no camera, so the app plays a synthetic drummer there.

```bash
cd ios/YokoCore && swift test   # Run the Swift tracker tests on macOS
```

## Deployment

Choose **Settings → Pages → Source → GitHub Actions** in the repository. The [deployment workflow](./.github/workflows/deploy.yml) runs `npm run check` and publishes `dist/` to GitHub Pages on pushes to `main` or a manual workflow run.

## Attribution and License

- Source code is under the [MIT License](./LICENSE).
- DM Sans is bundled under the [SIL Open Font License](./public/dm-sans-license.txt).
- Acoustic drum samples in `public/sounds/` come from [GoogleChromeLabs/web-audio-samples](https://github.com/GoogleChromeLabs/web-audio-samples) under the Apache License, Version 2.0 (see [NOTICE.txt](./public/sounds/NOTICE.txt)).
