/** Axes: x forward, y left, z up, in mm. Origin: above the front axle, at the underside of the mid frame rail. */
export type Vec3 = [number, number, number];
export type AxleId = 'front' | 'rear';
export const AXLES: AxleId[] = ['front', 'rear'];

export interface Hinge {
  /** Keep the hinge horizontal and square to the link. */
  auto: boolean;
  /** Degrees. Yaw 0, tilt 0 is a bolt running straight across the car. */
  yaw: number;
  tilt: number;
  misalign: number;
  /** Rotation allowed either way from ride height; 180 is free. */
  stop: number;
}
export interface Link {
  id: string;
  name: string;
  axle: AxleId;
  /** Frame bracket, frame coordinates. */
  a: Vec3;
  /** Axle bracket, relative to the axle centre at ride height. */
  b: Vec3;
  length: number;
  hingeA: Hinge;
  hingeB: Hinge;
  /** Id of the mirrored partner. */
  pair: string | null;
}
export interface Settings { bump: number; droop: number; roll: number; tolerance: number; contact: boolean }
export type Dims = Record<DimKey, number>;
export interface State { version: 1; dims: Dims; measured: DimKey[]; links: Link[]; settings: Settings }

type DimDef = { key: string; label: string; group: string; value: number; min: number; max: number; source?: string };
const EST = undefined;
export const DIMS = [
  { key: 'wheelbase', label: 'Rozstaw osi', group: 'Układ', value: 2030, min: 1500, max: 3500, source: 'Seryjny SJ413, auto-data.net' },
  { key: 'rideFront', label: 'Wysokość, przód (oś mostu do podłużnicy)', group: 'Układ', value: 220, min: -100, max: 600, source: EST },
  { key: 'rideRear', label: 'Wysokość, tył (oś mostu do podłużnicy)', group: 'Układ', value: 220, min: -100, max: 600, source: EST },
  { key: 'tyreDia', label: 'Średnica opony', group: 'Układ', value: 838, min: 500, max: 1200, source: EST },
  { key: 'tyreWidth', label: 'Szerokość opony', group: 'Układ', value: 300, min: 120, max: 500, source: EST },
  { key: 'railHeight', label: 'Wysokość podłużnicy', group: 'Rama Samuraia', value: 100, min: 30, max: 250, source: EST },
  { key: 'railWidth', label: 'Szerokość podłużnicy', group: 'Rama Samuraia', value: 50, min: 20, max: 150, source: EST },
  { key: 'widthFront', label: 'Szerokość zewnętrzna, przód', group: 'Rama Samuraia', value: 700, min: 300, max: 1400, source: EST },
  { key: 'widthMid', label: 'Szerokość zewnętrzna, środek', group: 'Rama Samuraia', value: 760, min: 300, max: 1400, source: EST },
  { key: 'widthRear', label: 'Szerokość zewnętrzna, tył', group: 'Rama Samuraia', value: 760, min: 300, max: 1400, source: EST },
  { key: 'kickFront', label: 'Wygięcie ramy nad przednim mostem', group: 'Rama Samuraia', value: 90, min: -100, max: 400, source: EST },
  { key: 'kickRear', label: 'Wygięcie ramy nad tylnym mostem', group: 'Rama Samuraia', value: 120, min: -100, max: 400, source: EST },
  { key: 'overFront', label: 'Podłużnica przed przednim mostem', group: 'Rama Samuraia', value: 480, min: 100, max: 1200, source: EST },
  { key: 'overRear', label: 'Podłużnica za tylnym mostem', group: 'Rama Samuraia', value: 650, min: 100, max: 1500, source: EST },
  { key: 'cross1', label: 'Poprzeczka 1, za przednim mostem', group: 'Rama Samuraia', value: 450, min: 0, max: 3500, source: EST },
  { key: 'cross2', label: 'Poprzeczka 2, za przednim mostem', group: 'Rama Samuraia', value: 1050, min: 0, max: 3500, source: EST },
  { key: 'cross3', label: 'Poprzeczka 3, za przednim mostem', group: 'Rama Samuraia', value: 1650, min: 0, max: 3500, source: EST },
  { key: 'frontWms', label: 'Szerokość między płaszczyznami kół', group: 'Przedni most Y60', value: 1560, min: 1000, max: 2200, source: EST },
  { key: 'frontTube', label: 'Średnica pochwy', group: 'Przedni most Y60', value: 85, min: 40, max: 200, source: EST },
  { key: 'frontDiffY', label: 'Przesunięcie dyferencjału (+ lewo, - prawo)', group: 'Przedni most Y60', value: -220, min: -700, max: 700, source: EST },
  { key: 'frontDiffDia', label: 'Średnica obudowy dyferencjału', group: 'Przedni most Y60', value: 300, min: 100, max: 500, source: EST },
  { key: 'frontPinion', label: 'Kąt wałka ataku, w górę od poziomu (°)', group: 'Przedni most Y60', value: 3, min: -30, max: 45, source: EST },
  { key: 'rearWms', label: 'Szerokość między płaszczyznami kół', group: 'Tylny most Y60', value: 1560, min: 1000, max: 2200, source: EST },
  { key: 'rearTube', label: 'Średnica pochwy', group: 'Tylny most Y60', value: 90, min: 40, max: 200, source: EST },
  { key: 'rearDiffY', label: 'Przesunięcie dyferencjału (+ lewo, - prawo)', group: 'Tylny most Y60', value: 0, min: -700, max: 700, source: EST },
  { key: 'rearDiffDia', label: 'Średnica obudowy dyferencjału', group: 'Tylny most Y60', value: 300, min: 100, max: 500, source: EST },
  { key: 'rearPinion', label: 'Kąt wałka ataku, w górę od poziomu (°)', group: 'Tylny most Y60', value: 5, min: -30, max: 45, source: EST },
] as const satisfies readonly DimDef[];
export type DimKey = (typeof DIMS)[number]['key'];

export const JOINT_TYPES: [string, number][] = [
  ['Sztywny zawias', 0.5], ['Tuleja gumowa', 7], ['Tuleja poliuretanowa', 4], ['Przegub kulowy (Heim)', 20], ['Johnny Joint', 30],
];

export const defaultDims = () => Object.fromEntries(DIMS.map((d) => [d.key, d.value])) as Dims;
export const defaultSettings = (): Settings => ({ bump: 150, droop: 200, roll: 30, tolerance: 0.5, contact: true });

export const nominal = (d: Dims, axle: AxleId): Vec3 =>
  axle === 'front' ? [0, 0, -d.rideFront] : [-d.wheelbase, 0, -d.rideRear];

export interface Box { a: Vec3; b: Vec3; w: number; h: number }
/** Straight box sections: used both for drawing and for the contact check. */
export function frameBoxes(d: Dims): Box[] {
  const wb = d.wheelbase;
  const st: [number, number, number][] = [ // x, underside z, outside width
    [d.overFront, d.kickFront * 0.8, d.widthFront],
    [160, d.kickFront, d.widthFront],
    [-160, d.kickFront, d.widthFront],
    [-480, 0, d.widthMid],
    [-(wb - 500), 0, d.widthMid],
    [-(wb - 220), d.kickRear, d.widthRear],
    [-(wb + 200), d.kickRear, d.widthRear],
    [-(wb + d.overRear), d.kickRear * 0.8, d.widthRear],
  ];
  const at = (s: (typeof st)[0], side: number): Vec3 => [s[0], side * (s[2] / 2 - d.railWidth / 2), s[1] + d.railHeight / 2];
  const out: Box[] = [];
  for (const side of [1, -1])
    for (let i = 0; i + 1 < st.length; i++) out.push({ a: at(st[i], side), b: at(st[i + 1], side), w: d.railWidth, h: d.railHeight });
  for (const x of [d.overFront - 40, -d.cross1, -d.cross2, -d.cross3, -(wb + d.overRear - 40)]) {
    const i = Math.max(0, Math.min(st.length - 2, st.findIndex((s, k) => k + 1 < st.length && x <= s[0] && x >= st[k + 1][0])));
    const t = (x - st[i][0]) / (st[i + 1][0] - st[i][0]);
    const [p, q] = [at(st[i], 1), at(st[i + 1], 1)];
    const y = p[1] + (q[1] - p[1]) * t - d.railWidth / 2, z = p[2] + (q[2] - p[2]) * t;
    out.push({ a: [x, y, z], b: [x, -y, z], w: 60, h: Math.min(60, d.railHeight) });
  }
  return out;
}

export const axleDims = (d: Dims, axle: AxleId) =>
  axle === 'front'
    ? { wms: d.frontWms, tube: d.frontTube, diffY: d.frontDiffY, diffR: d.frontDiffDia / 2, pinion: d.frontPinion }
    : { wms: d.rearWms, tube: d.rearTube, diffY: d.rearDiffY, diffR: d.rearDiffDia / 2, pinion: d.rearPinion };

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const dist = (a: Vec3, b: Vec3) => Math.hypot(...sub(a, b));
export const round = (n: number, p = 1) => { const k = 10 ** p; return Math.round(n * k) / k + 0; };

export const newId = () => Math.random().toString(36).slice(2, 9);
export const newHinge = (): Hinge => ({ auto: true, yaw: 0, tilt: 0, misalign: 30, stop: 180 });

/** Hinge square to a link running along `dir`; yaw in (-90, 90]. */
export function autoYaw(dir: Vec3): number {
  if (Math.hypot(dir[0], dir[1]) < 1e-6) return 0;
  let y = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  if (y > 90) y -= 180;
  if (y <= -90) y += 180;
  return y;
}
export function hingeAxis(h: Hinge): Vec3 {
  const y = (h.yaw * Math.PI) / 180, t = (h.tilt * Math.PI) / 180;
  return [-Math.sin(y) * Math.cos(t), Math.cos(y) * Math.cos(t), Math.sin(t)];
}

export function makeLink(name: string, axle: AxleId, a: Vec3, b: Vec3, d: Dims): Link {
  return { id: newId(), name, axle, a, b, length: dist(a, add(nominal(d, axle), b)), hingeA: newHinge(), hingeB: newHinge(), pair: null };
}

export type Preset = '4link' | '3link';
export function preset(kind: Preset, axle: AxleId, d: Dims): Link[] {
  const [ax] = nominal(d, axle);
  const s = axle === 'front' ? -1 : 1; // links run towards the middle of the car
  const ad = axleDims(d, axle);
  const yc = d.widthMid / 2 - d.railWidth / 2, yi = d.widthMid / 2 - d.railWidth - 35;
  const mk = (n: string, a: Vec3, b: Vec3) => makeLink(n, axle, a, b, d);
  const pair = (n: string, a: Vec3, b: Vec3) => {
    const l = mk(`${n} lewy`, a, b), r = mk(`${n} prawy`, [a[0], -a[1], a[2]], [b[0], -b[1], b[2]]);
    l.pair = r.id; r.pair = l.id;
    return [l, r];
  };
  // Front links pass under the crossmember behind the axle, so both sets sit lower.
  const [zl, zu] = axle === 'front' ? [-120, -20] : [-40, 50];
  const lowers = pair('Dolny', [ax + s * 800, yc, zl], [s * 40, 440, -60]);
  const top = ad.diffR + 30;
  if (kind === '4link') return [...lowers, ...pair('Górny', [ax + s * 580, yi, zu], [0, 100, top])];
  const side = ad.diffY < 0 ? -1 : 1;
  return [
    ...lowers,
    mk('Górny', [ax + s * 650, side * yi, zu], [0, ad.diffY || 100, top]),
    mk('Panhard', [ax - s * 130, (axle === 'front' ? d.widthFront : d.widthRear) / 2 - d.railWidth / 2, -40], [-s * 130, -430, 90]),
  ];
}

export function defaultState(): State {
  const dims = defaultDims();
  return { version: 1, dims, measured: [], links: [...preset('3link', 'front', dims), ...preset('4link', 'rear', dims)], settings: defaultSettings() };
}

/** Rebuild a state from untrusted JSON (file or shared link), keeping only valid values. */
export function parseState(raw: unknown): State {
  const o = raw as any;
  if (!o || typeof o !== 'object' || o.version !== 1 || !Array.isArray(o.links)) throw new Error('To nie jest plik planera zawieszenia.');
  const num = (v: unknown, def: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
  const vec = (v: any): Vec3 => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => Number.isFinite(n))) throw new Error('Jeden z wahaczy ma nieprawidłowe położenie.');
    return v.map((n) => num(n, 0, -10000, 10000)) as Vec3;
  };
  const hinge = (h: any): Hinge => ({
    auto: h?.auto !== false, yaw: num(h?.yaw, 0, -180, 180), tilt: num(h?.tilt, 0, -90, 90),
    misalign: num(h?.misalign, 30, 0.1, 90), stop: num(h?.stop, 180, 1, 180),
  });
  const s = defaultState(), def = defaultSettings();
  for (const d of DIMS) s.dims[d.key] = num(o.dims?.[d.key], d.value, d.min, d.max);
  s.measured = DIMS.map((d) => d.key).filter((k) => Array.isArray(o.measured) && o.measured.includes(k));
  s.settings = {
    bump: num(o.settings?.bump, def.bump, 10, 500), droop: num(o.settings?.droop, def.droop, 10, 500),
    roll: num(o.settings?.roll, def.roll, 5, 60), tolerance: num(o.settings?.tolerance, def.tolerance, 0.01, 10),
    contact: o.settings?.contact !== false,
  };
  s.links = o.links.slice(0, 40).map((l: any): Link => ({
    id: String(l.id).slice(0, 20), name: String(l.name ?? 'Wahacz').slice(0, 40), axle: l.axle === 'front' ? 'front' : 'rear',
    a: vec(l.a), b: vec(l.b), length: num(l.length, 500, 10, 5000), hingeA: hinge(l.hingeA), hingeB: hinge(l.hingeB),
    pair: typeof l.pair === 'string' ? l.pair : null,
  }));
  if (new Set(s.links.map((l) => l.id)).size !== s.links.length) throw new Error('Dwa wahacze mają ten sam identyfikator.');
  for (const l of s.links) if (s.links.find((m) => m.id === l.pair)?.pair !== l.id || l.pair === l.id) l.pair = null;
  return s;
}
