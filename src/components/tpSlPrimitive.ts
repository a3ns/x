import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { TradeBox } from '../engine/types';

interface BoxRenderRect {
  x1: number;
  x2: number;
  yEntry: number;
  ySl: number;
  yTp: number;
  slHit: boolean;
  tpHit: boolean;
  isOpen: boolean;
}

class TpSlPaneRenderer implements IPrimitivePaneRenderer {
  private rects: BoxRenderRect[];

  constructor(rects: BoxRenderRect[]) {
    this.rects = rects;
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    if (this.rects.length === 0) return;

    target.useMediaCoordinateSpace(({ context }) => {
      context.save();

      for (const r of this.rects) {
        const left = Math.min(r.x1, r.x2);
        const width = Math.max(4, Math.abs(r.x2 - r.x1));

        // Stop Loss Box (#FF2A85 hot pink)
        const slTop = Math.min(r.yEntry, r.ySl);
        const slHeight = Math.abs(r.ySl - r.yEntry);
        if (slHeight > 0.5) {
          context.fillStyle = r.slHit
            ? 'rgba(255, 42, 133, 0.28)'
            : 'rgba(255, 42, 133, 0.11)';
          context.fillRect(left, slTop, width, slHeight);
        }

        // Take Profit Box (#FF9E44 warm solar core)
        const tpTop = Math.min(r.yEntry, r.yTp);
        const tpHeight = Math.abs(r.yTp - r.yEntry);
        if (tpHeight > 0.5) {
          context.fillStyle = r.tpHit
            ? 'rgba(255, 158, 68, 0.26)'
            : 'rgba(255, 158, 68, 0.10)';
          context.fillRect(left, tpTop, width, tpHeight);
        }

        // Entry Line (crisp luminous off-white)
        context.strokeStyle = 'rgba(248, 244, 255, 0.88)';
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(left, r.yEntry);
        context.lineTo(left + width, r.yEntry);
        context.stroke();

        // SL Line (#FF2A85)
        context.strokeStyle = 'rgba(255, 42, 133, 0.90)';
        context.beginPath();
        context.moveTo(left, r.ySl);
        context.lineTo(left + width, r.ySl);
        context.stroke();

        // TP Line (#FFE5B4)
        context.strokeStyle = 'rgba(255, 229, 180, 0.92)';
        context.beginPath();
        context.moveTo(left, r.yTp);
        context.lineTo(left + width, r.yTp);
        context.stroke();
      }

      context.restore();
    });
  }
}

class TpSlPaneView implements IPrimitivePaneView {
  private rects: BoxRenderRect[] = [];

  setRects(rects: BoxRenderRect[]): void {
    this.rects = rects;
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    if (this.rects.length === 0) return null;
    return new TpSlPaneRenderer(this.rects);
  }
}

export class TpSlBoxesPrimitive implements ISeriesPrimitive<Time> {
  private boxes: TradeBox[] = [];
  private visible = true;
  private attachedParam: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private paneView = new TpSlPaneView();
  private paneViewsCache: readonly IPrimitivePaneView[] = [this.paneView];

  setBoxes(boxes: TradeBox[], visible: boolean): void {
    this.boxes = boxes;
    this.visible = visible;
    this.updateAllViews();
    this.attachedParam?.requestUpdate();
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this.attachedParam = param;
    this.updateAllViews();
  }

  detached(): void {
    this.attachedParam = null;
  }

  updateAllViews(): void {
    if (!this.attachedParam || !this.visible || this.boxes.length === 0) {
      this.paneView.setRects([]);
      return;
    }

    const { chart, series } = this.attachedParam;
    const timeScale = chart.timeScale();
    const visibleRange = timeScale.getVisibleRange();
    const hasVisRange =
      visibleRange !== null &&
      typeof visibleRange.from === 'number' &&
      typeof visibleRange.to === 'number';
    const visFrom = hasVisRange ? (visibleRange.from as number) : -Infinity;
    const visTo = hasVisRange ? (visibleRange.to as number) : Infinity;
    const chartWidth = timeScale.width();

    const MAX_RENDERED_RECTS = 800;
    const startIdx = hasVisRange ? 0 : Math.max(0, this.boxes.length - MAX_RENDERED_RECTS);
    const rects: BoxRenderRect[] = [];

    for (let i = startIdx; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (b.entryTime > visTo) break;
      if (b.exitTime < visFrom) continue;

      let x1: number | null = timeScale.timeToCoordinate(b.entryTime as Time);
      let x2: number | null = timeScale.timeToCoordinate(b.exitTime as Time);

      if (x1 === null && b.entryTime <= visFrom && (x2 !== null || b.exitTime >= visTo)) {
        x1 = -10;
      }
      if (x2 === null && b.exitTime >= visTo && (x1 !== null || b.entryTime <= visFrom)) {
        x2 = chartWidth + 10;
      }

      const yEntry = series.priceToCoordinate(b.entryPrice);
      const ySl = series.priceToCoordinate(b.slPrice);
      const yTp = series.priceToCoordinate(b.tpPrice);

      if (
        x1 === null ||
        x2 === null ||
        yEntry === null ||
        ySl === null ||
        yTp === null
      ) {
        continue;
      }

      rects.push({
        x1,
        x2,
        yEntry,
        ySl,
        yTp,
        slHit: b.slHit,
        tpHit: b.tpHit,
        isOpen: b.isOpen,
      });
    }

    this.paneView.setRects(
      rects.length > MAX_RENDERED_RECTS ? rects.slice(-MAX_RENDERED_RECTS) : rects
    );
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.paneViewsCache;
  }
}
