# YOKO

**Live app:** https://yoko.rathtakrit.com

YOKO ("You Only Kick Once") tracks drumstick tips and kick motion in real time using your phone or desktop front camera. All video and audio processing runs locally at `160x120` scan resolution with zero backend and zero runtime dependencies.

## Quickstart

1. Wrap bright tape around both drumstick tips.
2. Prop your phone in portrait orientation on a floor or table so the camera sees both sticks and your thigh, knee, or foot.
3. Open [YOKO](https://yoko.rathtakrit.com) over HTTPS (or localhost). Choose **Start camera** and allow camera access.
4. Choose **Stick color**, then tap the tape in the camera view. Look for **2 sticks visible**.
5. Open **Hit zones**. Drag the snare and hi-hat to your strike positions, the pedal over your left thigh and the kick over your right knee or foot.

## Controls

- **Session hits**: Tap an instrument to hear it without changing the hit count. You can preview sounds before starting the camera.
- **Stick color**: Tap-to-pick HSV color calibration for both drumsticks, with a `6°` to `45°` hue tolerance slider and **Clear**. Lost markers appear as a dim dashed circle at their last known spot.
- **Kick**: Switch between tape-free **Stomp** (downward leg motion), tape-free **Shake** (motion energy bursts), and **Color** (tap-to-pick foot marker). Adjust **Sensitivity** (`1` to `10`) while watching the live meter inside the KICK pad.
- **Hi-hat pedal**: Rest your left thigh inside the pedal zone and press **Set closed**. Lift your thigh to open the hi-hat.
- **Hit zones**: Drag pads to move them or drag any corner handle to resize. Calibration, kick settings, audio state, and zone positions save automatically in `localStorage`.
- **Sound**: Toggles Web Audio acoustic drum samples (`hihat.wav`, `snare.wav`, `kick.wav`) with a Web Audio synth fallback before samples load.
- **Record**: Records the camera stream without audio (`video/mp4` on iOS Safari when supported, `video/webm` on desktop) paired with synced JSON (`metadata` with build version, `calibration`, `kick`, `zones`, `frames`, `hits`).

## Development

```bash
npm install
npm run dev     # Start local Vite server
npm run check   # Run typecheck, Vitest suite, and production build
```

## Deployment

`.github/workflows/deploy.yml` runs `npm run check` and publishes `dist/` to GitHub Pages when `main` is pushed or when triggered with `workflow_dispatch`. Enable **Settings, Pages, Source: GitHub Actions** on GitHub.

## Attribution and License

- Source code is under the [MIT License](./LICENSE).
- DM Sans is bundled under the [SIL Open Font License](./public/dm-sans-license.txt).
- Acoustic drum samples in `public/sounds/` come from [GoogleChromeLabs/web-audio-samples](https://github.com/GoogleChromeLabs/web-audio-samples) under the Apache License, Version 2.0 (see [NOTICE.txt](./public/sounds/NOTICE.txt)).
