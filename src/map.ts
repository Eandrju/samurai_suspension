import { CELL, RAD, Status, fmt, type SweepResult } from './kin';

export const COLORS = { ok: '#3987e5', joint: '#d95926', contact: '#199e70', none: '#383835' };
const M = { l: 54, r: 10, t: 10, b: 36 };

/** Height/roll map of the allowed range. Click or drag to pose the axle. */
export class RangeMap {
  private res: SweepResult | null = null;
  private at = { heave: 0, roll: 0 };
  private ctx: CanvasRenderingContext2D;
  constructor(private cv: HTMLCanvasElement, private tip: HTMLElement, private describe: (bind: number, s: Status) => string, onPick: (heave: number, roll: number) => void) {
    this.ctx = cv.getContext('2d')!;
    const pick = (e: PointerEvent) => { const p = this.locate(e); if (p) onPick(p.heave, p.roll); };
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pick(e); });
    cv.addEventListener('pointermove', (e) => { if (e.buttons) pick(e); this.hover(e); });
    cv.addEventListener('pointerleave', () => (tip.hidden = true));
    new ResizeObserver(() => this.draw()).observe(cv);
  }
  set(res: SweepResult | null) { this.res = res; this.draw(); }
  mark(heave: number, roll: number) { this.at = { heave, roll }; this.draw(); }

  private get plot() { return { w: this.cv.clientWidth - M.l - M.r, h: this.cv.clientHeight - M.t - M.b }; }
  private locate(e: PointerEvent) {
    if (!this.res) return null;
    const { w, h } = this.plot, b = this.cv.getBoundingClientRect(), c = (v: number) => Math.min(1, Math.max(0, v));
    const fx = c((e.clientX - b.left - M.l) / w), fy = c((e.clientY - b.top - M.t) / h);
    return { roll: (fx * 2 - 1) * this.res.roll, heave: this.res.bump - fy * (this.res.bump + this.res.droop), fx, fy };
  }
  private hover(e: PointerEvent) {
    const p = this.locate(e), r = this.res;
    if (!p || !r) { this.tip.hidden = true; return; }
    const i = Math.round((1 - p.fy) * (r.nh - 1)), j = Math.round(p.fx * (r.nr - 1)), k = (i * r.nr + j) * CELL;
    const s = r.cells[k] as Status;
    this.tip.textContent = `${p.heave >= 0 ? 'W górę' : 'W dół'} ${Math.abs(p.heave).toFixed(0)} mm, przechył ${fmt(p.roll / RAD, 1)}°. ${this.describe(r.cells[k + 2], s)}`;
    this.tip.hidden = false;
    const x = e.clientX - this.cv.getBoundingClientRect().left;
    this.tip.style.left = `${Math.min(x, this.cv.clientWidth - 170)}px`;
    this.tip.style.top = `${e.clientY - this.cv.getBoundingClientRect().top + 16}px`;
  }
  private draw() {
    const { cv, ctx: g, res } = this, dpr = devicePixelRatio || 1;
    if (!cv.clientWidth) return;
    cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = this.plot;
    g.font = '11px system-ui, sans-serif';
    g.fillStyle = '#232322'; g.fillRect(M.l, M.t, w, h);
    if (!res) {
      g.fillStyle = '#c3c2b7'; g.textAlign = 'center'; g.fillText('Brak zakresu ruchu dla tego układu', M.l + w / 2, M.t + h / 2);
      return;
    }
    const X = (j: number) => M.l + (j / res.nr) * w, Y = (i: number) => M.t + h - (i / res.nh) * h;
    for (let i = 0; i < res.nh; i++) for (let j = 0; j < res.nr; j++) {
      const s = res.cells[(i * res.nr + j) * CELL];
      if (s === Status.NotVisited) continue;
      g.fillStyle = s === Status.Ok ? COLORS.ok : s === Status.Joint ? COLORS.joint : s === Status.Contact ? COLORS.contact : COLORS.none;
      const x = Math.floor(X(j)), y = Math.floor(Y(i + 1)), cw = Math.ceil(X(j + 1)) - x, ch = Math.ceil(Y(i)) - y;
      g.fillRect(x, y, cw, ch);
      if (s === Status.Contact && (i + j) % 2) { g.fillStyle = '#1a1a19'; g.fillRect(x, y, cw, ch); } // second cue besides hue
    }
    const px = (r: number) => M.l + ((r / res.roll + 1) / 2) * w, py = (z: number) => M.t + ((res.bump - z) / (res.bump + res.droop)) * h;
    g.lineWidth = 1; g.fillStyle = '#c3c2b7'; g.strokeStyle = 'rgba(255,255,255,.16)';
    const line = (x0: number, y0: number, x1: number, y1: number) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (let z = -Math.floor(res.droop / 50) * 50; z <= res.bump; z += 50) { line(M.l, py(z), M.l + w, py(z)); g.fillText(`${z > 0 ? '+' : ''}${z}`, M.l - 6, py(z)); }
    g.textAlign = 'center'; g.textBaseline = 'top';
    const deg = res.roll / RAD, st = deg > 20 ? 10 : 5;
    for (let r = -Math.floor(deg / st) * st; r <= deg; r += st) { line(px(r * RAD), M.t, px(r * RAD), M.t + h); g.fillText(`${r}°`, px(r * RAD), M.t + h + 5); }
    g.fillText('Przechył mostu (+ lewe koło w górę)', M.l + w / 2, M.t + h + 20);
    g.save(); g.translate(10, M.t + h / 2); g.rotate(-Math.PI / 2); g.textBaseline = 'middle'; g.fillText('Wysokość mostu, mm', 0, 0); g.restore();
    g.beginPath(); g.arc(px(this.at.roll), py(this.at.heave), 5, 0, 7);
    g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#1a1a19'; g.stroke();
  }
}
