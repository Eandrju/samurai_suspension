import './style.css';
import init, { type Solver } from './wasm/solver.js';
import { AXLES, DIMS, JOINT_TYPES, add, autoYaw, defaultState, dist, makeLink, newId, nominal, parseState, preset, round, sub, type AxleId, type DimKey, type Hinge, type Link, type Preset, type State, type Vec3 } from './model';
import { CELL, RAD, Status, fmt, makeSolver, readPose, solverInput, toAxle, toWorld, type Limit, type Pose, type SweepRequest, type SweepResult } from './kin';
import { COLORS, RangeMap } from './map';
import { Scene3D, type End } from './scene';

type Child = Node | string | null | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k in e) (e as any)[k] = v;
    else e.setAttribute(k, String(v));
  }
  e.append(...(kids.filter((k) => k !== null && k !== false) as (Node | string)[]));
  return e;
}
const $ = (id: string) => document.getElementById(id)!;
const STORE = 'samurai-suspension';

let toastTimer = 0;
function toast(msg: string) {
  $('toast').textContent = msg; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => ($('toast').hidden = true), 5000);
}

// ---------- state ----------
const b64 = {
  enc: (s: string) => btoa(Array.from(new TextEncoder().encode(s), (c) => String.fromCharCode(c)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))),
};
function load(): State {
  if (location.hash.startsWith('#s=')) {
    const raw = location.hash.slice(3);
    history.replaceState(null, '', location.pathname + location.search);
    try { return parseState(JSON.parse(b64.dec(raw))); } catch { toast('Ten link jest uszkodzony, więc wczytano ostatni projekt.'); }
  }
  try { const s = localStorage.getItem(STORE); if (s) return parseState(JSON.parse(s)); } catch { /* fall through to the default design */ }
  return defaultState();
}
let state = load();
let axle: AxleId = 'rear';
let selected: string | null = null;
let end: End | null = null;
let placing: { a?: Vec3 } | null = null;
const at: Record<AxleId, { heave: number; roll: number }> = { front: { heave: 0, roll: 0 }, rear: { heave: 0, roll: 0 } };
const undo: string[] = [];
let saved = JSON.stringify(state);

await init();
const solvers = {} as Record<AxleId, Solver>;
const poses = {} as Record<AxleId, Pose>;
const ride = {} as Record<AxleId, Pose>;
const results: Partial<Record<AxleId, SweepResult>> = {};
const scene = new Scene3D($('view'));
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
worker.onerror = () => toast('Nie udało się obliczyć ruchu. Odśwież stronę, aby spróbować ponownie.');

const links = (a: AxleId) => state.links.filter((l) => l.axle === a);
const sel = () => state.links.find((l) => l.id === selected);

function alignHinges(a: AxleId) {
  for (const l of links(a)) {
    const n = add(nominal(state.dims, a), l.b);
    for (const hg of [l.hingeA, l.hingeB]) if (hg.auto) { hg.yaw = round(autoYaw(sub(n, l.a)), 2); hg.tilt = 0; }
  }
}
function rebuild(axles: AxleId[] = AXLES) {
  for (const a of axles) {
    alignHinges(a);
    solvers[a]?.free();
    solvers[a] = makeSolver(solverInput(state, a));
    ride[a] = readPose(solvers[a].pose(0, 0));
    delete results[a];
    requestSweep(a);
  }
  updatePose();
}

let seq = 0;
const latest: Partial<Record<AxleId, number>> = {}, timers: Partial<Record<AxleId, number>> = {};
function requestSweep(a: AxleId) {
  clearTimeout(timers[a]);
  latest[a] = ++seq;
  const id = seq;
  const usable = solvers[a].diagnostics()[4] === 1;
  timers[a] = window.setTimeout(() => {
    if (!usable) { showResults(); return; }
    const { bump, droop, roll } = state.settings;
    const req: SweepRequest = { id, axle: a, input: solverInput(state, a), bump, droop, roll: roll * RAD };
    worker.postMessage(req);
  }, 60);
}
worker.onmessage = (e: MessageEvent<SweepResult>) => {
  if (latest[e.data.axle] !== e.data.id) return;
  results[e.data.axle] = e.data;
  if (e.data.axle === axle) showResults();
};

function updatePose() {
  for (const a of AXLES) poses[a] = readPose(solvers[a].pose(at[a].heave, at[a].roll));
  scene.setPoses(poses, state.links, selected, end);
  showPose();
}
/** Save, record undo and refresh after an edit. */
function commit(axles: AxleId[] = AXLES, dims = false) {
  const now = JSON.stringify(state);
  if (now !== saved) {
    undo.push(saved); if (undo.length > 100) undo.shift();
    saved = now;
    try { localStorage.setItem(STORE, now); } catch { /* private mode: the design still works, it is just not kept */ }
  }
  if (dims) scene.setDims(state.dims);
  rebuild(axles); renderLeft(); renderActions();
}
function replaceState(s: State) {
  state = s; selected = null; end = null; stopPlacing(); toRide();
  scene.setDims(state.dims); rebuild(); renderLeft(); renderRight(); renderActions();
}
function toRide() { stopPlay(); for (const a of AXLES) at[a] = { heave: 0, roll: 0 }; syncSliders(); }

function mirror(l: Link) {
  const p = state.links.find((m) => m.id === l.pair);
  if (!p) return;
  p.a = [l.a[0], -l.a[1], l.a[2]]; p.b = [l.b[0], -l.b[1], l.b[2]]; p.length = l.length;
  for (const k of ['hingeA', 'hingeB'] as const) p[k] = { ...l[k], yaw: -l[k].yaw || 0, tilt: -l[k].tilt || 0 };
}
function movePoint(l: Link, e: End, p: Vec3) {
  const r = ride[l.axle];
  l[e] = p.map((n) => round(n)) as Vec3;
  l.length = round(dist(l.a, toWorld(r, l.b)), 2);
  mirror(l);
  const m = state.links.find((x) => x.id === l.pair);
  if (m) m.length = round(dist(m.a, toWorld(r, m.b)), 2);
}

// ---------- 3D interaction ----------
scene.onDrag = (w) => {
  const l = sel();
  if (!l || !end) return;
  movePoint(l, end, end === 'a' ? w : toAxle(ride[l.axle], w));
  rebuild([l.axle]); renderLeft();
};
scene.onDragEnd = () => { commit([axle]); };
scene.onPickJoint = (id, e) => select(id, e);
scene.onSurface = (hit) => {
  if (!placing || !hit) return;
  // Stand the eye off the surface by a typical bracket height.
  const p = hit.point.map((c, i) => round(c + hit.normal[i] * 35)) as Vec3;
  if (!placing.a) { placing.a = p; scene.setPlacing(axle); hint(`Teraz kliknij ${axle === 'front' ? 'przedni' : 'tylny'} most w miejscu mocowania drugiego końca. Esc anuluje.`); return; }
  const l = makeLink(`Wahacz ${links(axle).length + 1}`, axle, placing.a, toAxle(ride[axle], p).map((n) => round(n)) as Vec3, state.dims);
  l.length = round(dist(l.a, toWorld(ride[axle], l.b)), 2);
  state.links.push(l); selected = l.id; end = null; stopPlacing(); commit([axle]);
};
function hint(t: string | null) { $('hint').hidden = !t; $('hint').textContent = t ?? ''; }
function startPlacing() { toRide(); selected = null; end = null; placing = {}; scene.setPlacing('frame'); hint('Kliknij ramę w miejscu mocowania wahacza. Esc anuluje.'); updatePose(); renderLeft(); }
function stopPlacing() { placing = null; scene.setPlacing(null); hint(null); }
function select(id: string | null, e: End | null = null) {
  const l = state.links.find((m) => m.id === id);
  selected = l?.id ?? null; end = l ? e : null;
  if (e) toRide();
  if (l && l.axle !== axle) { axle = l.axle; renderRight(); }
  updatePose(); renderLeft();
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (placing) { stopPlacing(); renderLeft(); } else if (selected) select(null); }
  if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey && !(e.target instanceof HTMLInputElement && e.target.type !== 'range')) { e.preventDefault(); doUndo(); }
});
function doUndo() {
  const prev = undo.pop(); if (!prev) return;
  saved = prev; try { localStorage.setItem(STORE, prev); } catch { /* see commit */ }
  replaceState(JSON.parse(prev));
}

// ---------- left panel ----------
function num(value: number, set: (v: number) => void, o: { min?: number; max?: number; step?: number; label?: string } = {}) {
  const i = h('input', { type: 'number', value: String(round(value, 2)), step: String(o.step ?? 1), ...(o.min !== undefined && { min: String(o.min) }), ...(o.max !== undefined && { max: String(o.max) }), ...(o.label && { 'aria-label': o.label }) });
  i.addEventListener('change', () => {
    const v = i.valueAsNumber;
    if (!Number.isFinite(v)) { i.value = String(round(value, 2)); return; }
    set(Math.min(o.max ?? 1e4, Math.max(o.min ?? -1e4, v)));
  });
  return i;
}
const field = (label: Child, input: HTMLElement) => h('label', { className: 'f' }, h('span', {}, label), input);
const check = (label: string, checked: boolean, set: (v: boolean) => void) => {
  const i = h('input', { type: 'checkbox', checked }); i.addEventListener('change', () => set(i.checked));
  return h('label', { className: 'c' }, i, label);
};
const open = new Set<string>();

function hingeEditor(l: Link, e: End): HTMLElement {
  const k = e === 'a' ? 'hingeA' : 'hingeB', hg = l[k], side = e === 'a' ? 'rama' : 'most';
  const set = (p: Partial<Hinge>) => { Object.assign(hg, p); mirror(l); commit([l.axle]); };
  const type = h('select', { 'aria-label': `Typ przegubu, ${side}` }, ...JOINT_TYPES.map(([n, v]) => h('option', { value: String(v) }, n)), h('option', { value: '' }, 'Własny'));
  type.value = JOINT_TYPES.some(([, v]) => v === hg.misalign) ? String(hg.misalign) : '';
  type.addEventListener('change', () => type.value && set({ misalign: Number(type.value) }));
  const axis = (i: number, n: string) => h('label', {}, n, num(l[e][i], (v) => { const p = [...l[e]] as Vec3; p[i] = v; movePoint(l, e, p); commit([l.axle]); }));
  return h('div', {},
    h('div', { className: 'row' }, h('h3', { style: 'margin-right:auto' }, e === 'a' ? 'Koniec przy ramie' : 'Koniec przy moście'),
      h('button', { ariaPressed: String(end === e), onclick: () => select(l.id, end === e ? null : e) }, end === e ? 'Zakończ' : 'Przesuń w 3D')),
    h('div', { className: 'xyz' }, axis(0, 'W przód'), axis(1, 'W lewo'), axis(2, 'W górę')),
    field('Przegub', type),
    field('Limit wychylenia, °', num(hg.misalign, (v) => set({ misalign: v }), { min: 0.1, max: 90, step: 0.5 })),
    field('Ogranicznik obrotu, ± ° (180 = brak)', num(hg.stop, (v) => set({ stop: v }), { min: 1, max: 180 })),
    check('Oś prostopadła do wahacza', hg.auto, (v) => set({ auto: v })),
    !hg.auto && h('div', { style: 'margin-top:6px' },
      field('Skręcenie osi od poprzecznej, °', num(hg.yaw, (v) => set({ yaw: v }), { min: -180, max: 180 })),
      field('Pochylenie osi od poziomu, °', num(hg.tilt, (v) => set({ tilt: v }), { min: -90, max: 90 }))));
}

function linkEditor(l: Link): HTMLElement {
  const name = h('input', { type: 'text', value: l.name, maxLength: 40, 'aria-label': 'Nazwa wahacza' });
  name.addEventListener('change', () => { l.name = name.value.trim() || 'Wahacz'; commit([l.axle]); renderRight(); });
  const copy = (mirrored: boolean) => {
    const c: Link = structuredClone(l); c.id = newId(); c.pair = null; c.name = `${l.name} ${mirrored ? 'odbicie' : 'kopia'}`.slice(0, 40);
    state.links.push(c);
    if (mirrored) { l.pair = c.id; c.pair = l.id; mirror(l); }
    else selected = c.id;
    commit([l.axle]);
  };
  const partner = state.links.find((m) => m.id === l.pair);
  return h('div', { className: 'card' }, h('div', { className: 'row' }, name),
    field('Długość między przegubami, mm', num(l.length, (v) => { l.length = v; mirror(l); commit([l.axle]); }, { min: 10, max: 5000, step: 0.5 })),
    h('p', { className: 'note' }, 'Zmiana długości przesuwa most. Przesunięcie przegubu zmienia długość.'),
    partner ? h('p', { className: 'note' }, `Lustrzana para: ${partner.name}. Zmiany dotyczą obu. `, h('button', { onclick: () => { l.pair = partner.pair = null; commit([l.axle]); } }, 'Rozłącz parę'))
      : null,
    hingeEditor(l, 'a'), hingeEditor(l, 'b'),
    h('div', { className: 'row', style: 'margin:12px 0 0' },
      !partner && h('button', { onclick: () => copy(true) }, 'Odbij'), h('button', { onclick: () => copy(false) }, 'Powiel'),
      h('button', { onclick: () => { state.links = state.links.filter((m) => m !== l); if (partner) partner.pair = null; selected = null; end = null; commit([l.axle]); } }, 'Usuń')));
}

function setDim(k: DimKey, v: number) {
  // The rear end of the frame moves with the wheelbase, brackets included.
  if (k === 'wheelbase') for (const l of links('rear')) l.a[0] = round(l.a[0] - (v - state.dims.wheelbase));
  state.dims[k] = v;
  if (!state.measured.includes(k)) state.measured.push(k);
  // Ride height moves the axle under fixed brackets, which needs new link lengths.
  if (k === 'wheelbase' || k === 'rideFront' || k === 'rideRear')
    for (const l of state.links) if (l.axle === (k === 'rideFront' ? 'front' : 'rear')) l.length = round(dist(l.a, add(nominal(state.dims, l.axle), l.b)), 2);
  toRide(); commit(AXLES, true);
}
function renderLeft() {
  const s = state.settings, cur = sel();
  const usePreset = (k: Preset) => { state.links = [...state.links.filter((l) => l.axle !== axle), ...preset(k, axle, state.dims)]; selected = null; end = null; toRide(); commit([axle]); };
  const section = (title: string, ...kids: Child[]) => {
    const d = h('details', { open: open.has(title) }, h('summary', {}, title), h('div', { style: 'margin-top:8px' }, ...kids));
    d.addEventListener('toggle', () => (d.open ? open.add(title) : open.delete(title)));
    return d;
  };
  const top = $('left').scrollTop;
  $('left').replaceChildren(
    h('div', { className: 'row tabs', role: 'tablist' }, ...AXLES.map((a) => h('button', { role: 'tab', ariaSelected: String(a === axle), onclick: () => { stopPlay(); stopPlacing(); axle = a; selected = null; end = null; updatePose(); renderLeft(); renderRight(); } }, a === 'front' ? 'Przedni most' : 'Tylny most'))),
    h('div', { className: 'links' }, ...links(axle).map((l) => h('button', { ariaPressed: String(l.id === selected), onclick: () => select(l.id === selected ? null : l.id) }, l.name, h('small', {}, `${fmt(l.length, 0)} mm`))),
      links(axle).length === 0 && h('p', { className: 'note' }, 'Nie ma jeszcze wahaczy. Dodaj pierwszy albo wybierz gotowy układ.')),
    h('div', { className: 'row' }, h('button', { onclick: () => (placing ? (stopPlacing(), renderLeft()) : startPlacing()) }, placing ? 'Anuluj' : 'Dodaj wahacz'),
      h('button', { onclick: () => usePreset('4link') }, 'Układ 4-link'), h('button', { onclick: () => usePreset('3link') }, '3-link + Panhard')),
    ...(cur ? [linkEditor(cur)] : []),
    section('Zakres skoku i kontrola',
      field('Sprawdzane ugięcie, mm', num(s.bump, (v) => { s.bump = v; commit(); renderRight(); }, { min: 10, max: 500 })),
      field('Sprawdzane odbicie, mm', num(s.droop, (v) => { s.droop = v; commit(); renderRight(); }, { min: 10, max: 500 })),
      field('Sprawdzany przechył, ± °', num(s.roll, (v) => { s.roll = v; commit(); renderRight(); }, { min: 5, max: 60 })),
      field('Dopuszczalny luz długości, mm', num(s.tolerance, (v) => { s.tolerance = v; commit(); }, { min: 0.01, max: 10, step: 0.1 })),
      check('Zatrzymaj, gdy coś dotknie ramy', s.contact, (v) => { s.contact = v; commit(); }),
      h('p', { className: 'note' }, 'Ustaw ugięcie i odbicie według odbojów i skoku amortyzatorów. Luz zastępuje podatność tulei i ma znaczenie tylko przy więcej niż czterech wahaczach.')),
    section('Wymiary', h('p', { className: 'note' }, 'Wartości oznaczone „szacunek” to przybliżenia, a nie dane Suzuki ani Nissana. Zmierz przed cięciem lub spawaniem.'),
      ...[...new Set(DIMS.map((d) => d.group))].flatMap((g) => [h('h3', {}, g), ...DIMS.filter((d) => d.group === g).map((d) => {
        const src = 'source' in d ? (d as { source?: string }).source : undefined, done = state.measured.includes(d.key);
        const tag = h('span', { className: `tag${done || src ? ' ok' : ''}`, title: done ? 'Wpisane przez Ciebie' : src ?? 'Nie pochodzi z opublikowanych danych' }, done ? 'Twoje' : src ? 'z danych' : 'szacunek');
        const f = field(d.label, num(state.dims[d.key], (v) => setDim(d.key, v), { min: d.min, max: d.max }));
        f.firstElementChild!.append(tag);
        return f;
      })])));
  $('left').scrollTop = top;
}

// ---------- right panel ----------
const el = {
  alerts: h('div', { role: 'status' }), limits: h('table'), changes: h('table'), pose: h('table'),
  heave: h('input', { type: 'range', step: '1', 'aria-label': 'Wysokość mostu' }), roll: h('input', { type: 'range', step: '0.5', 'aria-label': 'Przechył mostu' }),
  heaveOut: h('span'), rollOut: h('span'), canvas: h('canvas', { role: 'img', 'aria-label': 'Mapa dozwolonej wysokości i przechyłu mostu. Limity podano w tabeli poniżej.' }), tip: h('div', { className: 'tip', hidden: true }),
  play: h('button', { onclick: () => (playing ? stopPlay() : startPlay()) }, 'Pokaż ruch'),
};
const map = new RangeMap(el.canvas, el.tip, describe, (heave, roll) => { stopPlay(); at[axle] = { heave, roll }; syncSliders(); updatePose(); });
const onSlide = () => { stopPlay(); if (end) { end = null; renderLeft(); } at[axle] = { heave: el.heave.valueAsNumber, roll: el.roll.valueAsNumber * RAD }; syncSliders(); updatePose(); };
el.heave.addEventListener('input', onSlide); el.roll.addEventListener('input', onSlide);

function syncSliders() {
  const p = at[axle];
  el.heave.value = String(p.heave); el.roll.value = String(p.roll / RAD);
  el.heaveOut.textContent = `${fmt(p.heave)} mm`; el.rollOut.textContent = `${fmt(p.roll / RAD, 1)}°`;
  map.mark(p.heave, p.roll);
}
function describe(bind: number, s: Status): string {
  if (s === Status.Ok) return 'Dozwolone.';
  if (s === Status.NotVisited) return 'Poza limitem.';
  if (s === Status.Unreachable) return 'Wahacze nie pozwalają na to położenie.';
  const ls = links(axle);
  if (s === Status.Contact) return bind === 1000 ? 'Most dotyka ramy.' : `${ls[bind - 1001]?.name ?? 'Wahacz'} dotyka ramy.`;
  return `${ls[Math.floor(bind / 4)]?.name ?? 'Wahacz'}, koniec przy ${bind % 2 ? 'moście' : 'ramie'}: ${bind % 4 >= 2 ? 'ogranicznik obrotu' : 'limit wychylenia'}.`;
}
const row = (label: string, value: string, note?: string) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, value, note ? h('small', {}, note) : null));

function alerts(): string[] {
  const n = links(axle).length;
  if (!n) return ['Dodaj wahacze, aby zobaczyć, jak może poruszać się most.'];
  const [dof, sigma, weak, err, located] = solvers[axle].diagnostics(), out: string[] = [];
  if (err > state.settings.tolerance) return [`Te wahacze nie pasują do siebie w położeniu wyjściowym. Do najlepszego dopasowania brakuje ${fmt(err, 1)} mm.`];
  if (!located) {
    out.push(dof > 2 ? `Most jest luźny: nic nie blokuje ${['ruchu przód-tył', 'ruchu na boki', 'obrotu wałka ataku w górę i w dół', 'skręcania mostu'][weak]}. Dodaj wahacz lub zmień kąt istniejącego.`
      : 'Wahacze są bliskie zablokowania, więc wysokość i przechył nie mogą zmieniać się niezależnie.');
    return out;
  }
  if (dof < 2) out.push(`Układ przesztywniony: ${dof === 1 ? 'pozostaje tylko jeden swobodny ruch' : 'nie ma żadnego swobodnego ruchu'}. Każdy inny ruch musi wynikać z podatności tulei.`);
  if (sigma < 0.08) out.push('Słabe prowadzenie: małe błędy mocowań mocno przesuną most. Rozsuń mocowania lub zwiększ kąty wahaczy.');
  const r = ride[axle];
  if (r.status === Status.Joint || r.status === Status.Contact) out.push(`Limit osiągnięty już w położeniu wyjściowym. ${describe(r.bind, r.status)}`);
  return out;
}

function showResults() {
  el.alerts.replaceChildren(...alerts().map((t) => h('div', { className: 'alert' }, t)));
  const r = results[axle];
  map.set(r ?? null);
  el.play.disabled = !r;
  el.limits.replaceChildren(); el.changes.replaceChildren();
  if (!r) { scene.setGhosts(axle, []); return; }
  const why = (l: Limit) => (l.status === Status.Ok ? 'Osiąga ustawiony zakres' : describe(l.bind, l.status));
  const deg = (l: Limit) => `${fmt((l.value / RAD), 1)}°`, { bump, droop, left, right } = r.limits;
  el.limits.append(row('Ugięcie', `${fmt(bump.value, 0)} mm`, why(bump)), row('Odbicie', `${fmt(droop.value, 0)} mm`, why(droop)),
    row('Przechył, lewe koło w górę', deg(left), why(left)), row('Przechył, prawe koło w górę', deg(right), why(right)));
  const r0 = ride[axle], ext = [3, 4, 5, 6].map(() => [Infinity, -Infinity]);
  for (let k = 0; k < r.cells.length; k += CELL) if (r.cells[k] === Status.Ok)
    for (let i = 0; i < 4; i++) { const v = r.cells[k + 3 + i] - [r0.pos[0], r0.pos[1], r0.pitch, r0.yaw][i]; ext[i][0] = Math.min(ext[i][0], v); ext[i][1] = Math.max(ext[i][1], v); }
  if (ext[0][0] !== Infinity) {
    const span = ([a, b]: number[], u: string, f = 1) => `od ${fmt(a * f, 1)} do ${b * f >= 0 ? '+' : ''}${fmt(b * f, 1)}${u}`;
    const up = axle === 'front' ? 1 : -1, p = ext[2].map((v) => v * up).sort((a, b) => a - b);
    el.changes.append(row('Kąt wałka ataku (+ w górę)', span(p, '°', 1 / RAD)), row('Na boki (+ w lewo)', span(ext[1], ' mm')), row('Przód-tył (+ w przód)', span(ext[0], ' mm')), row('Skręcanie mostu (+ w lewo)', span(ext[3], '°', 1 / RAD)));
  }
  const s = solvers[axle];
  scene.setGhosts(axle, ghosts ? [[bump.value, 0], [-droop.value, 0], [0, left.value], [0, -right.value]].map(([a, b]) => readPose(s.pose(a, b))) : []);
}
function showPose() {
  const p = poses[axle], r = ride[axle];
  const n = links(axle).length;
  const ls = links(axle).map((l, i) => { const j = p.joints[i]; return row(l.name, `${fmt((j.misalign[0] / RAD), 1)}° / ${fmt((j.misalign[1] / RAD), 1)}°`, `obrót ${fmt((j.hinge[0] / RAD), 0)}° / ${fmt((j.hinge[1] / RAD), 0)}°`); });
  const up = axle === 'front' ? 1 : -1;
  el.pose.replaceChildren(row('Stan', n ? (p.status === Status.Unreachable ? 'Poza zasięgiem, pokazano ostatnie możliwe położenie' : describe(p.bind, p.status)) : 'Brak wahaczy'),
    row('Odstęp od ramy', `${fmt(p.clearance, 0)} mm`), row('Zmiana kąta wałka ataku', `${fmt((((p.pitch - r.pitch) * up) / RAD), 1)}°`), row('Przesunięcie na boki', `${fmt((p.pos[1] - r.pos[1]), 1)} mm`), ...ls);
}
function renderRight() {
  const s = state.settings;
  Object.assign(el.heave, { min: String(-s.droop), max: String(s.bump) }); Object.assign(el.roll, { min: String(-s.roll), max: String(s.roll) });
  const key = (c: string, t: string) => h('span', {}, h('i', { style: `background:${c}` }), t);
  $('right').replaceChildren(
    h('h2', {}, `Ruch ${axle === 'front' ? 'przedniego' : 'tylnego'} mostu`), el.alerts,
    h('div', { className: 'mapbox' }, el.canvas, el.tip),
    h('div', { className: 'legend' }, key(COLORS.ok, 'Dozwolone'), key(COLORS.joint, 'Limit przegubu'), key(`repeating-conic-gradient(${COLORS.contact} 0 25%, #1a1a19 0 50%) 0 0/6px 6px`, 'Dotyka ramy'), key(COLORS.none, 'Poza zasięgiem wahaczy')),
    h('label', {}, h('div', { className: 'row', style: 'margin:0;justify-content:space-between' }, 'Wysokość (w górę = ugięcie)', el.heaveOut), el.heave),
    h('label', {}, h('div', { className: 'row', style: 'margin:0;justify-content:space-between' }, 'Przechył (+ lewe koło w górę)', el.rollOut), el.roll),
    h('div', { className: 'row', style: 'margin-top:8px' }, el.play, h('button', { onclick: () => { toRide(); updatePose(); } }, 'Położenie wyjściowe')),
    h('h3', {}, 'Limity od położenia wyjściowego'), el.limits,
    h('h3', {}, 'Zmiany w całym dozwolonym zakresie'), el.changes,
    h('h3', {}, 'Bieżące położenie, wychylenie rama / most'), el.pose,
    h('p', { className: 'note' }, 'Tylko geometria. Sprężyny, układ kierowniczy, wały napędowe, ocieranie opon i wytrzymałość nie są sprawdzane. Zakładamy, że przeguby wspawano bez naprężeń w położeniu wyjściowym.'));
  syncSliders(); showResults(); showPose();
}

// ---------- animation ----------
let playing = 0;
function startPlay() {
  const r = results[axle]; if (!r) return;
  if (end) { end = null; renderLeft(); }
  const l = r.limits, pts = [[0, 0], [l.bump.value, 0], [0, 0], [-l.droop.value, 0], [0, 0], [0, l.left.value], [0, 0], [0, -l.right.value], [0, 0]];
  const t0 = performance.now(), a = axle;
  el.play.textContent = 'Zatrzymaj';
  const tick = (t: number) => {
    const f = ((t - t0) / 900) % (pts.length - 1), i = Math.max(0, Math.floor(f)), e = (1 - Math.cos(Math.PI * Math.max(0, f - i))) / 2;
    at[a] = { heave: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * e, roll: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * e };
    syncSliders(); updatePose(); playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
}
function stopPlay() { cancelAnimationFrame(playing); playing = 0; el.play.textContent = 'Pokaż ruch'; }

// ---------- header and view tools ----------
function renderActions() {
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  file.addEventListener('change', async () => {
    try { const s = parseState(JSON.parse(await file.files![0].text())); replaceState(s); commit(AXLES, true); toast('Wczytano projekt.'); }
    catch (e) { toast(e instanceof SyntaxError ? 'Ten plik nie jest poprawnym plikiem JSON.' : (e as Error).message); }
  });
  $('actions').className = 'row'; $('actions').style.margin = '0';
  $('actions').replaceChildren(
    h('button', { onclick: doUndo, disabled: !undo.length }, 'Cofnij'),
    h('button', { onclick: async () => {
      const url = `${location.origin}${location.pathname}#s=${b64.enc(JSON.stringify(state))}`;
      try { await navigator.clipboard.writeText(url); toast('Skopiowano link. Zawiera cały projekt.'); } catch { prompt('Skopiuj ten link:', url); }
    } }, 'Kopiuj link'),
    h('button', { onclick: () => {
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })), download: 'suspension.json' });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } }, 'Zapisz plik'),
    h('button', { onclick: () => file.click() }, 'Otwórz plik'), file,
    h('button', { onclick: () => { replaceState(defaultState()); commit(AXLES, true); toast('Przywrócono projekt początkowy. „Cofnij” przywróci Twój.'); } }, 'Resetuj'));
}
let ghosts = true;
$('tools').append(...(['iso', 'side', 'front', 'top'] as const).map((k) => h('button', { onclick: () => scene.view(k, axle) }, { iso: '3D', side: 'Z boku', front: 'Wzdłuż', top: 'Z góry' }[k])),
  h('button', { onclick: () => scene.view('iso', null) }, 'Całe auto'),
  check('Opony', true, (v) => scene.showTyres(v)), check('Skrajne położenia', true, (v) => { ghosts = v; showResults(); }));

scene.setDims(state.dims);
rebuild(); renderLeft(); renderRight(); renderActions(); scene.view('iso', null);
