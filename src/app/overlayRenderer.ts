import { openHiHatStrip } from '../core';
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
  openHihat: boolean;
  lastHihatOpen: boolean;
  markers: Record<ColorTrackerId, TrackedMarker>;
  calibration: CalibrationConfig;
  kickMode: KickMode;
  kickMotionLevel: number;
  editZones: boolean;
  activeEditZoneId: ZoneId | null;
  pickReticle: PickReticle | null;
  nowMs: number;
}

const ZONE_COLORS: Record<ZoneId, string> = {
  hihat: '#ffca55',
  snare: '#ff7045',
  kick: '#52d6b1',
};

const INK = '#171614';
const ZONE_ORDER: readonly ZoneId[] = ['hihat', 'snare', 'kick'];
const MARKER_ORDER: readonly ColorTrackerId[] = ['stick-0', 'stick-1', 'foot'];
const FLASH_DURATION_MS = 220;
const RETICLE_DURATION_MS = 450;

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  maxWidth: number,
  color: string,
): void {
  const fontSize = maxWidth < 75 ? 10 : 12;
  ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
  const width = Math.min(maxWidth, Math.ceil(ctx.measureText(text).width) + 16);
  const height = fontSize + 9;
  ctx.beginPath();
  ctx.roundRect(centerX - width / 2, centerY - height / 2, width, height, 6);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#17161488';
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.fillText(text, centerX, centerY + 0.5, Math.max(1, width - 8));
}

function drawMeter(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  bottom: number,
  width: number,
  height: number,
  level: number,
  color: string,
): void {
  const showStatus = height >= 54 && width >= 54;
  const meterWidth = Math.min(width - 12, 94);
  const meterHeight = showStatus ? 24 : 7;
  const left = centerX - meterWidth / 2;
  const y = bottom - meterHeight - 5;
  ctx.beginPath();
  ctx.roundRect(left, y, meterWidth, meterHeight, 5);
  ctx.fillStyle = '#171614da';
  ctx.fill();

  if (showStatus) {
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(text, centerX, y + 8, meterWidth - 6);
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = 3;
  const trackY = y + meterHeight - (showStatus ? 5 : 3.5);
  const trackWidth = meterWidth - 12;
  ctx.beginPath();
  ctx.moveTo(left + 6, trackY);
  ctx.lineTo(left + 6 + trackWidth, trackY);
  ctx.strokeStyle = '#ffffff44';
  ctx.stroke();
  if (level > 0) {
    ctx.beginPath();
    ctx.moveTo(left + 6, trackY);
    ctx.lineTo(left + 6 + trackWidth * clamp(level, 0, 1), trackY);
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

function drawEditCornerHandles(
  ctx: CanvasRenderingContext2D,
  zx: number,
  zy: number,
  zw: number,
  zh: number,
  hex: string,
): void {
  const corners: [number, number][] = [
    [zx, zy],
    [zx + zw, zy],
    [zx, zy + zh],
    [zx + zw, zy + zh],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fillStyle = hex;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
}

export class OverlayRenderer {
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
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

    for (const id of ZONE_ORDER) {
      const zone = state.zones[id];
      const color = ZONE_COLORS[id];
      const x = zone.x * w;
      const y = zone.y * h;
      const width = zone.width * w;
      const height = zone.height * h;
      const centerX = x + width / 2;
      const active = state.activeEditZoneId === id;
      const elapsed = state.nowMs - state.zoneFlashMs[id];
      const flash =
        elapsed < 0 || state.editZones ? 0 : Math.max(0, 1 - elapsed / FLASH_DURATION_MS) ** 2;
      const accent = flash > 0.35 ? '#fff' : color;
      const strip = id === 'hihat' && state.openHihat ? openHiHatStrip(state.zones) : null;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, state.editZones ? 4 : 12);
      ctx.fillStyle = color;
      ctx.globalAlpha = (active ? 0.24 : 0.08) + (strip ? 0 : flash * 0.52);
      ctx.fill();
      ctx.globalAlpha = 1;
      let labelX = centerX;
      let labelWidth = width - 4;
      if (strip) {
        const left = strip.x * w;
        const size = strip.width * w;
        const divider = strip.x === zone.x ? left + size : left;
        const closedLeft = strip.x === zone.x ? divider : x;
        ctx.save();
        ctx.clip();
        ctx.fillStyle = `${color}66`;
        ctx.fillRect(left, y, size, height);
        if (flash) {
          ctx.globalAlpha = flash * 0.85;
          ctx.fillStyle = '#fff';
          if (state.lastHihatOpen) ctx.fillRect(left, y, size, height);
          else ctx.fillRect(closedLeft, y, width - size, height);
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = '#171614aa';
        ctx.fillRect(divider - 2.5, y, 5, height);
        ctx.fillStyle = color;
        ctx.fillRect(divider - 1.5, y, 3, height);
        ctx.restore();

        if (state.editZones) {
          labelX = closedLeft + (width - size) / 2;
          labelWidth -= size;
        }
      }
      if (state.editZones && !active) ctx.setLineDash([6, 4]);
      ctx.lineWidth = active ? 5 : 3.5;
      ctx.strokeStyle = '#17161488';
      ctx.stroke();
      ctx.lineWidth -= 1.75;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.setLineDash([]);

      const labelY = state.editZones ? y + height / 2 : Math.max(11, y);
      drawLabel(ctx, zone.label, labelX, labelY, labelWidth, accent);
      if (strip) {
        // A hollow circle is the drum notation for an open hi-hat.
        const radius = Math.min(14, strip.width * w * 0.25, height * 0.2);
        ctx.beginPath();
        ctx.arc((strip.x + strip.width / 2) * w, y + height / 2, radius, 0, Math.PI * 2);
        ctx.lineWidth = 6;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.lineWidth = 3;
        ctx.strokeStyle = color;
        ctx.stroke();
      }

      if (state.editZones) {
        drawEditCornerHandles(ctx, x, y, width, height, color);
      } else if (id === 'kick' && state.kickMode !== 'color' && height >= 31 && width > 30) {
        drawMeter(
          ctx,
          state.kickMode.toUpperCase(),
          centerX,
          y + height,
          width,
          height,
          state.kickMotionLevel,
          color,
        );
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
      if (m.visible || m.predicted) {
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
        const radius = this.reducedMotion.matches ? 14 : 10 + progress * 22;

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
