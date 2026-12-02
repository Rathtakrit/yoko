import type {
  CalibrationConfig,
  ColorTrackerId,
  HitZone,
  KickMode,
  TrackedMarker,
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
  markers: Record<ColorTrackerId, TrackedMarker>;
  calibration: CalibrationConfig;
  kickMode: KickMode;
  kickMotionLevel: number;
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
const MARKER_ORDER: readonly ColorTrackerId[] = ['stick-0', 'stick-1', 'foot'];
const FLASH_DURATION_MS = 220;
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

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
): void {
  const l = Math.min(len, w * 0.25, h * 0.25);
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + l);
  ctx.lineTo(x, y);
  ctx.lineTo(x + l, y);
  // Top-right
  ctx.moveTo(x + w - l, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + l);
  // Bottom-left
  ctx.moveTo(x, y + h - l);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + l, y + h);
  // Bottom-right
  ctx.moveTo(x + w - l, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - l);
  ctx.stroke();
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
      const rawFlash =
        flashElapsed >= 0 && flashElapsed < FLASH_DURATION_MS
          ? 1 - flashElapsed / FLASH_DURATION_MS
          : 0;
      const flash = rawFlash * rawFlash;

      const zx = zone.x * w;
      const zy = zone.y * h;
      const zw = zone.width * w;
      const zh = zone.height * h;

      ctx.save();
      drawRoundedRect(ctx, zx, zy, zw, zh, 14);

      if (flash > 0) {
        const grad = ctx.createRadialGradient(
          zx + zw * 0.5,
          zy + zh * 0.5,
          4,
          zx + zw * 0.5,
          zy + zh * 0.5,
          Math.max(zw, zh) * 0.72,
        );
        grad.addColorStop(0, `rgba(${palette.rgb}, ${(0.22 + flash * 0.45).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${palette.rgb}, ${(0.08 + flash * 0.25).toFixed(3)})`);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = `rgba(${palette.rgb}, 0.085)`;
      }
      ctx.fill();

      if (flash > 0) {
        ctx.shadowColor = palette.hex;
        ctx.shadowBlur = 24 * flash;
      }

      ctx.lineWidth = state.editZones && state.activeEditZoneId === zoneId ? 2.5 : 1.5;
      ctx.strokeStyle =
        flash > 0.2
          ? '#ffffff'
          : `rgba(${palette.rgb}, ${(state.editZones ? 0.92 : 0.62).toFixed(2)})`;
      if (state.editZones) {
        ctx.setLineDash([6, 5]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;

      if (!state.editZones && flash === 0) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = palette.hex;
        drawCornerBrackets(ctx, zx + 1, zy + 1, zw - 2, zh - 2, 10);
      }

      ctx.font = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = flash > 0.3 ? '#ffffff' : palette.hex;
      ctx.fillText(zone.label, zx + zw * 0.5, zy + Math.min(20, zh * 0.24));

      if (zoneId === 'kick' && state.kickMode !== 'color') {
        const modeText = state.kickMode === 'stomp' ? 'STOMP' : 'SHAKE';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = 'rgba(209, 250, 229, 0.8)';
        ctx.fillText(modeText, zx + zw - 10, zy + zh - 14);

        const meterPad = 10;
        const meterW = Math.max(0, zw - meterPad * 2);
        const meterY = zy + zh - 9;
        drawRoundedRect(ctx, zx + meterPad, meterY, meterW, 4, 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fill();

        const level = Math.max(0, Math.min(1, state.kickMotionLevel));
        if (level > 0.01 && meterW > 0) {
          drawRoundedRect(ctx, zx + meterPad, meterY, meterW * level, 4, 2);
          ctx.fillStyle = level >= 0.9 ? '#ffffff' : palette.hex;
          ctx.fill();
        }
      }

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
          ctx.strokeStyle = '#090b10';
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    for (const id of MARKER_ORDER) {
      if (id === 'foot' && state.kickMode !== 'color') continue;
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
        ctx.arc(mx, my, 6.5, 0, Math.PI * 2);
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
        ctx.arc(mx, my, 8.5, 0, Math.PI * 2);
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
