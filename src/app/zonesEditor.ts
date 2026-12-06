import type { RectZone, StageZone, StageZoneId } from '../core';

export type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

export interface ActiveDrag {
  pointerId: number;
  zoneId: StageZoneId;
  mode: DragMode;
  startX: number;
  startY: number;
  initialZone: StageZone;
}

const ZONE_ORDER: readonly StageZoneId[] = ['hhPedal', 'kick', 'snare', 'hihat'];
const HANDLE_RADIUS_PX = 24;
const MIN_WIDTH = 0.14;
const MIN_HEIGHT = 0.1;

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function hitTestZoneHandle<TMap extends Partial<Record<StageZoneId, RectZone>>>(
  px: number,
  py: number,
  width: number,
  height: number,
  zones: TMap,
): { zoneId: keyof TMap & StageZoneId; mode: DragMode } | null {
  if (width <= 0 || height <= 0) return null;

  const rSq = HANDLE_RADIUS_PX * HANDLE_RADIUS_PX;

  // Test corner handles first so small zones remain resizable
  for (const id of ZONE_ORDER) {
    const z = zones[id];
    if (!z) continue;
    const left = z.x * width;
    const right = (z.x + z.width) * width;
    const top = z.y * height;
    const bottom = (z.y + z.height) * height;

    const corners: [DragMode, number, number][] = [
      ['nw', left, top],
      ['ne', right, top],
      ['sw', left, bottom],
      ['se', right, bottom],
    ];

    let bestMode: DragMode | null = null;
    let bestDistSq = rSq;
    for (const [mode, cx, cy] of corners) {
      const dx = px - cx;
      const dy = py - cy;
      const dSq = dx * dx + dy * dy;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestMode = mode;
      }
    }
    if (bestMode) {
      return { zoneId: id as keyof TMap & StageZoneId, mode: bestMode };
    }
  }

  for (const id of ZONE_ORDER) {
    const z = zones[id];
    if (!z) continue;
    const left = z.x * width;
    const right = (z.x + z.width) * width;
    const top = z.y * height;
    const bottom = (z.y + z.height) * height;
    if (px >= left && px <= right && py >= top && py <= bottom) {
      return { zoneId: id as keyof TMap & StageZoneId, mode: 'move' };
    }
  }

  return null;
}

export function applyZoneDrag<TZone extends RectZone>(
  initial: TZone,
  mode: DragMode,
  dxNorm: number,
  dyNorm: number,
): TZone {
  if (mode === 'move') {
    const x = clamp(initial.x + dxNorm, 0, 1 - initial.width);
    const y = clamp(initial.y + dyNorm, 0, 1 - initial.height);
    return { ...initial, x, y };
  }

  let left = initial.x;
  let right = initial.x + initial.width;
  let top = initial.y;
  let bottom = initial.y + initial.height;

  if (mode === 'nw' || mode === 'sw') {
    left = clamp(initial.x + dxNorm, 0, right - MIN_WIDTH);
  }
  if (mode === 'ne' || mode === 'se') {
    right = clamp(initial.x + initial.width + dxNorm, left + MIN_WIDTH, 1);
  }
  if (mode === 'nw' || mode === 'ne') {
    top = clamp(initial.y + dyNorm, 0, bottom - MIN_HEIGHT);
  }
  if (mode === 'sw' || mode === 'se') {
    bottom = clamp(initial.y + initial.height + dyNorm, top + MIN_HEIGHT, 1);
  }

  return {
    ...initial,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

export interface ZonesEditorCallbacks {
  getEnabled: () => boolean;
  getZones: () => Record<StageZoneId, StageZone>;
  onChange: (zones: Record<StageZoneId, StageZone>) => void;
  onCommit: (zones: Record<StageZoneId, StageZone>) => void;
}

export class ZonesEditor {
  private activeDrag: ActiveDrag | null = null;
  private enabled = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: ZonesEditorCallbacks,
  ) {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
  }

  get activeZoneId(): StageZoneId | null {
    return this.activeDrag?.zoneId ?? null;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.activeDrag = null;
    }
  }

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
  }

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (!this.enabled || !this.callbacks.getEnabled()) return;
    if (this.activeDrag !== null) return;

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const zones = this.callbacks.getZones();
    const hit = hitTestZoneHandle(px, py, rect.width, rect.height, zones);
    if (!hit) return;

    ev.preventDefault();
    try {
      this.canvas.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic events where pointerId cannot be captured
    }

    this.activeDrag = {
      pointerId: ev.pointerId,
      zoneId: hit.zoneId,
      mode: hit.mode,
      startX: ev.clientX,
      startY: ev.clientY,
      initialZone: { ...zones[hit.zoneId] },
    };
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    if (!this.activeDrag || ev.pointerId !== this.activeDrag.pointerId) return;

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxNorm = (ev.clientX - this.activeDrag.startX) / rect.width;
    const dyNorm = (ev.clientY - this.activeDrag.startY) / rect.height;

    const updated = applyZoneDrag(
      this.activeDrag.initialZone,
      this.activeDrag.mode,
      dxNorm,
      dyNorm,
    );

    const nextZones = {
      ...this.callbacks.getZones(),
      [this.activeDrag.zoneId]: updated,
    };
    this.callbacks.onChange(nextZones);
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (!this.activeDrag || ev.pointerId !== this.activeDrag.pointerId) return;

    try {
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        this.canvas.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // Ignore synthetic events
    }

    this.activeDrag = null;
    this.callbacks.onCommit(this.callbacks.getZones());
  };
}
