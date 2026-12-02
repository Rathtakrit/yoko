import type {
  CalibrationConfig,
  HitZone,
  TrackedMarker,
  TrackerId,
  ZoneId,
} from '../core';

export interface PickReticle {
  x: number;
  y: number;
  color: string;
  startedAtMs: number;
}

export interface OverlayRenderState {
  zones: Record<ZoneId, HitZone>;
  zoneFlashMs: Record<ZoneId, number>;
  markers: Record<TrackerId, TrackedMarker>;
  calibration: CalibrationConfig;
  editZones: boolean;
  activeEditZoneId: ZoneId | null;
  pickReticle: PickReticle | null;
  nowMs: number;
}

const ZONE_COLORS: Record<ZoneId, { rgb: string; hex: string }> = {
  hihat: { rgb: '56, 189, 248', hex: '#38bdf8' },
  snare: { rgb: '251, 146, 60', hex: '#fb923c' },
  kick: { rgb: '52, 211, 153', hex: '#34d399' },
};

const ZONE_ORDER: readonly ZoneId[] = ['hihat', 'snare', 'kick'];
const MARKER_ORDER: readonly TrackerId[] = ['stick-0', 'stick-1', 'foot'];
const FLASH_DURATION_MS = 200;
const RETICLE_DURATION_MS = 450;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export class OverlayRenderer {
  private cssWidth = 0;
  private cssHeight = 0;

  resize(canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(cssWidth * dpr));
    const targetH = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  render(canvas: HTMLCanvasElement, state: OverlayRenderState): void {
    const ctx = canvas.getContext('2d');
    if (!ctx || this.cssWidth <= 0 || this.cssHeight <= 0) return;

    const w = this.cssWidth;
    const h = this.cssHeight;
    ctx.clearRect(0, 0, w, h);

    for (const zoneId of ZONE_ORDER) {
      const zone = state.zones[zoneId];
      const palette = ZONE_COLORS[zoneId];
      const flashElapsed = state.nowMs - state.zoneFlashMs[zoneId];
      const flash =
        flashElapsed >= 0 && flashElapsed < FLASH_DURATION_MS
          ? 1 - flashElapsed / FLASH_DURATION_MS
          : 0;

      const zx = zone.x * w;
      const zy = zone.y * h;
      const zw = zone.width * w;
      const zh = zone.height * h;

      ctx.save();
      drawRoundedRect(ctx, zx, zy, zw, zh, 14);

      const fillAlpha = 0.12 + flash * 0.42;
      ctx.fillStyle = `rgba(${palette.rgb}, ${fillAlpha.toFixed(3)})`;
      ctx.fill();

      if (flash > 0) {
        ctx.shadowColor = palette.hex;
        ctx.shadowBlur = 22 * flash;
      }

      ctx.lineWidth = state.editZones && state.activeEditZoneId === zoneId ? 3 : 2;
      ctx.strokeStyle =
        flash > 0
          ? '#ffffff'
          : `rgba(${palette.rgb}, ${(state.editZones ? 0.95 : 0.72).toFixed(2)})`;
      if (state.editZones) {
        ctx.setLineDash([7, 5]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;

      ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = flash > 0.35 ? '#ffffff' : palette.hex;
      ctx.fillText(zone.label, zx + zw * 0.5, zy + Math.min(20, zh * 0.25));

      if (state.editZones) {
        const corners: [number, number][] = [
          [zx, zy],
          [zx + zw, zy],
          [zx, zy + zh],
          [zx + zw, zy + zh],
        ];
        for (const [cx, cy] of corners) {
          ctx.beginPath();
          ctx.arc(cx, cy, 6, 0, Math.PI * 2);
          ctx.fillStyle = palette.hex;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#0a0c10';
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    for (const id of MARKER_ORDER) {
      const m = state.markers[id];
      const range = m.role === 'stick' ? state.calibration.stick : state.calibration.foot;
      if (!range || m.lastSeenMs === null) continue;

      const mx = m.x * w;
      const my = m.y * h;
      const color = range.sampleHex;
      const label = m.role === 'stick' ? 'S' : 'F';

      ctx.save();
      if (m.visible) {
        ctx.beginPath();
        ctx.arc(mx, my, 12, 0, Math.PI * 2);
        ctx.fillStyle = `${color}44`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(mx, my, 7, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.font = '700 10px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, mx, my - 13);
      } else {
        ctx.globalAlpha = 0.45;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(mx, my, 9, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
      ctx.restore();
    }

    if (state.pickReticle) {
      const elapsed = state.nowMs - state.pickReticle.startedAtMs;
      if (elapsed >= 0 && elapsed < RETICLE_DURATION_MS) {
        const progress = elapsed / RETICLE_DURATION_MS;
        const rx = state.pickReticle.x * w;
        const ry = state.pickReticle.y * h;
        const radius = 10 + progress * 22;

        ctx.save();
        ctx.globalAlpha = 1 - progress;
        ctx.beginPath();
        ctx.arc(rx, ry, radius, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = state.pickReticle.color;
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}
