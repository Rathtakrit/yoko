import { listFrames, SceneRenderer, type Scene } from './render';

/**
 * Encodes a scene as an uncompressed Y4M clip that Chromium accepts through
 * `--use-file-for-fake-video-capture`. The clip is flipped, because the app mirrors its camera.
 */
export function* encodeY4m(scene: Scene, width: number, height: number): Generator<Uint8Array> {
  const renderer = new SceneRenderer(scene, width, height);
  const text = new TextEncoder();
  yield text.encode(`YUV4MPEG2 W${width} H${height} F${scene.camera.fps}:1 Ip A1:1 C420jpeg\n`);
  const chroma = (width / 2) * (height / 2);
  for (const frame of listFrames(scene)) {
    const rgba = renderer.render(frame);
    const out = new Uint8Array(6 + width * height + 2 * chroma);
    out.set(text.encode('FRAME\n'));
    const at = (x: number, y: number) => (y * width + (width - 1 - x)) * 4;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = at(x, y);
        out[6 + y * width + x] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2] + 0.5;
      }
    }
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (const p of [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)]) {
          r += rgba[p] / 4;
          g += rgba[p + 1] / 4;
          b += rgba[p + 2] / 4;
        }
        const c = 6 + width * height + (y / 2) * (width / 2) + x / 2;
        out[c] = 128.5 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        out[c + chroma] = 128.5 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      }
    }
    yield out;
  }
}
