# YOKO — You Only Kick Once

Play drums anywhere using only drumsticks, colored tape, and your phone camera.

YOKO tracks two stick tips (color 1) and one kick foot marker (color 2) in real time on-device at downscaled `160x120` resolution, detecting strikes across **Hi-Hat**, **Snare**, and **Kick** zones with zero backend, zero uploads, and zero runtime dependencies.

## Quickstart (iPhone Portrait)

1. Wrap one bright color of tape around both drumstick tips and a second distinct color on your kick shoe/ankle.
2. Prop your iPhone in **portrait** orientation on the floor or a table facing you while seated so the front camera sees both sticks and your kick foot.
3. Open YOKO in Safari over HTTPS (for example via GitHub Pages) and allow camera access.
4. Tap **Pick Stick**, then tap a stick tip in the camera preview; repeat with **Pick Foot** on your kick marker. Tune the hue tolerance slider if needed.
5. Tap **Zones** to drag or resize the **HI-HAT**, **SNARE**, and **KICK** pads to fit your posture, then tap **Done**.

## Controls

- **Pick Stick / Pick Foot**: Tap-to-pick HSV color calibration on the live video feed, with live tolerance slider (`6°–45°`) and **Clear**. Markers turn into a dim dashed ring at their last position when they leave the frame.
- **Zones**: Drag pads to move or drag corner handles to resize; **Reset Layout** restores default positions. Calibration and zone layouts save automatically in `localStorage`.
- **H / S / K + Reset**: Live hit counters and reset button.
- **REC**: Opt-in local dataset recorder. Records the live camera stream (`video/mp4` on iOS Safari when supported, `video/webm` on desktop) paired with a synced JSON export (`metadata`, `calibration`, `zones`, `frames` centroids/timestamps, `hits`) saved directly on your device.

## Development

```bash
npm install
npm run dev     # Start local dev server
npm run check   # Typecheck + Vitest unit tests + production build
```

## Deployment (GitHub Pages)

`.github/workflows/deploy.yml` builds and publishes the static `dist/` bundle to GitHub Pages whenever `main` is pushed (or triggered manually via `workflow_dispatch`). Enable **Settings -> Pages -> Source: GitHub Actions** on your repository.

## License

[MIT](./LICENSE)
