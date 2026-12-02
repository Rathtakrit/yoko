# YOKO

**Live app:** https://rathtakrit.github.io/yoko/

YOKO ("You Only Kick Once") tracks drumstick tips and kick motion in real time using your phone or desktop front camera. All video and audio processing runs locally at `160x120` scan resolution with zero backend and zero runtime dependencies.

## Quickstart

1. Wrap bright tape around both drumstick tips.
2. Prop your phone in portrait orientation on a floor or table so the camera sees both sticks and your thigh, knee, or foot.
3. Open [YOKO](https://rathtakrit.github.io/yoko/) over HTTPS (or localhost) and allow camera access.
4. Tap **Stick**, then tap a stick tip on the video feed to calibrate its color.
5. Drag **KICK** over your thigh, knee, or foot using **Zones**. Kick defaults to tape-free **Stomp** tracking.

## Controls

- **Stick**: Tap-to-pick HSV color calibration for both drumsticks, with a `6°` to `45°` hue tolerance slider and **Clear**. Lost markers appear as a dim dashed circle at their last known spot.
- **Kick**: Switch between tape-free **Stomp** (downward leg motion), tape-free **Shake** (motion energy bursts), and **Color** (tap-to-pick foot marker). Adjust **Sensitivity** (`1` to `10`) while watching the live meter inside the KICK pad.
- **Zones**: Drag pads to move them or drag any corner handle to resize. Calibration, kick settings, audio state, and zone positions save automatically in `localStorage`.
- **SFX**: Toggles Web Audio acoustic drum samples (`hihat.wav`, `snare.wav`, `kick.wav`) with a Web Audio synth fallback before samples load.
- **REC**: Records the camera stream (`video/mp4` on iOS Safari when supported, `video/webm` on desktop) paired with synced JSON (`metadata` with build version, `calibration`, `kick`, `zones`, `frames`, `hits`).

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
- Acoustic drum samples in `public/sounds/` come from [GoogleChromeLabs/web-audio-samples](https://github.com/GoogleChromeLabs/web-audio-samples) under the Apache License, Version 2.0 (see [NOTICE.txt](./public/sounds/NOTICE.txt)).
