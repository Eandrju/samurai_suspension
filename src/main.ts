import './style.css';
import init, { type Solver } from './wasm/solver.js';
import { AXLES, DIMS, JOINT_TYPES, add, autoYaw, defaultState, dist, makeLink, newId, nominal, parseState, preset, round, sub, type AxleId, type DimKey, type Hinge, type Link, type Preset, type State, type Vec3 } from './model';
import { CELL, RAD, Status, makeSolver, readPose, solverInput, toAxle, toWorld, type Limit, type Pose, type SweepRequest, type SweepResult } from './kin';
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
    try { return parseState(JSON.parse(b64.dec(raw))); } catch { toast('That shared link is damaged, so your last design was loaded instead.'); }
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
worker.onerror = () => toast('The motion calculation failed to run. Reload the page to try again.');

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
  if (!placing.a) { placing.a = p; scene.setPlacing(axle); hint(`Now click the ${axle} axle where the other end attaches. Esc cancels.`); return; }
  const l = makeLink(`Link ${links(axle).length + 1}`, axle, placing.a, toAxle(ride[axle], p).map((n) => round(n)) as Vec3, state.dims);
  l.length = round(dist(l.a, toWorld(ride[axle], l.b)), 2);
  state.links.push(l); selected = l.id; end = null; stopPlacing(); commit([axle]);
};
function hint(t: string | null) { $('hint').hidden = !t; $('hint').textContent = t ?? ''; }
function startPlacing() { toRide(); selected = null; end = null; placing = {}; scene.setPlacing('frame'); hint('Click the frame where the link attaches. Esc cancels.'); updatePose(); renderLeft(); }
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
  const k = e === 'a' ? 'hingeA' : 'hingeB', hg = l[k], side = e === 'a' ? 'frame' : 'axle';
  const set = (p: Partial<Hinge>) => { Object.assign(hg, p); mirror(l); commit([l.axle]); };
  const type = h('select', { 'aria-label': `Joint type, ${side} end` }, ...JOINT_TYPES.map(([n, v]) => h('option', { value: String(v) }, n)), h('option', { value: '' }, 'Custom'));
  type.value = JOINT_TYPES.some(([, v]) => v === hg.misalign) ? String(hg.misalign) : '';
  type.addEventListener('change', () => type.value && set({ misalign: Number(type.value) }));
  const axis = (i: number, n: string) => h('label', {}, n, num(l[e][i], (v) => { const p = [...l[e]] as Vec3; p[i] = v; movePoint(l, e, p); commit([l.axle]); }));
  return h('div', {},
    h('div', { className: 'row' }, h('h3', { style: 'margin-right:auto' }, e === 'a' ? 'Frame end' : 'Axle end'),
      h('button', { ariaPressed: String(end === e), onclick: () => select(l.id, end === e ? null : e) }, end === e ? 'Stop moving' : 'Move in 3D')),
    h('div', { className: 'xyz' }, axis(0, 'Forward'), axis(1, 'Left'), axis(2, 'Up')),
    field('Joint', type),
    field('Misalignment limit, °', num(hg.misalign, (v) => set({ misalign: v }), { min: 0.1, max: 90, step: 0.5 })),
    field('Hinge stop, ± ° (180 = free)', num(hg.stop, (v) => set({ stop: v }), { min: 1, max: 180 })),
    check('Hinge square to link', hg.auto, (v) => set({ auto: v })),
    !hg.auto && h('div', { style: 'margin-top:6px' },
      field('Hinge turn from crosswise, °', num(hg.yaw, (v) => set({ yaw: v }), { min: -180, max: 180 })),
      field('Hinge tilt from level, °', num(hg.tilt, (v) => set({ tilt: v }), { min: -90, max: 90 }))));
}

function linkEditor(l: Link): HTMLElement {
  const name = h('input', { type: 'text', value: l.name, maxLength: 40, 'aria-label': 'Link name' });
  name.addEventListener('change', () => { l.name = name.value.trim() || 'Link'; commit([l.axle]); renderRight(); });
  const copy = (mirrored: boolean) => {
    const c: Link = structuredClone(l); c.id = newId(); c.pair = null; c.name = `${l.name} ${mirrored ? 'mirrored' : 'copy'}`.slice(0, 40);
    state.links.push(c);
    if (mirrored) { l.pair = c.id; c.pair = l.id; mirror(l); }
    else selected = c.id;
    commit([l.axle]);
  };
  const partner = state.links.find((m) => m.id === l.pair);
  return h('div', { className: 'card' }, h('div', { className: 'row' }, name),
    field('Length between joints, mm', num(l.length, (v) => { l.length = v; mirror(l); commit([l.axle]); }, { min: 10, max: 5000, step: 0.5 })),
    h('p', { className: 'note' }, 'Changing the length shifts the axle. Moving a joint changes the length.'),
    partner ? h('p', { className: 'note' }, `Mirrored with ${partner.name}: edits apply to both. `, h('button', { onclick: () => { l.pair = partner.pair = null; commit([l.axle]); } }, 'Unlink'))
      : null,
    hingeEditor(l, 'a'), hingeEditor(l, 'b'),
    h('div', { className: 'row', style: 'margin:12px 0 0' },
      !partner && h('button', { onclick: () => copy(true) }, 'Mirror'), h('button', { onclick: () => copy(false) }, 'Duplicate'),
      h('button', { onclick: () => { state.links = state.links.filter((m) => m !== l); if (partner) partner.pair = null; selected = null; end = null; commit([l.axle]); } }, 'Delete')));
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
    h('div', { className: 'row tabs', role: 'tablist' }, ...AXLES.map((a) => h('button', { role: 'tab', ariaSelected: String(a === axle), onclick: () => { stopPlay(); stopPlacing(); axle = a; selected = null; end = null; updatePose(); renderLeft(); renderRight(); } }, a === 'front' ? 'Front axle' : 'Rear axle'))),
    h('div', { className: 'links' }, ...links(axle).map((l) => h('button', { ariaPressed: String(l.id === selected), onclick: () => select(l.id === selected ? null : l.id) }, l.name, h('small', {}, `${l.length.toFixed(0)} mm`))),
      links(axle).length === 0 && h('p', { className: 'note' }, 'No links yet. Add one, or start from a preset.')),
    h('div', { className: 'row' }, h('button', { onclick: () => (placing ? (stopPlacing(), renderLeft()) : startPlacing()) }, placing ? 'Cancel' : 'Add link'),
      h('button', { onclick: () => usePreset('4link') }, '4-link preset'), h('button', { onclick: () => usePreset('3link') }, '3-link + panhard')),
    ...(cur ? [linkEditor(cur)] : []),
    section('Travel limits and checks',
      field('Bump to check, mm', num(s.bump, (v) => { s.bump = v; commit(); renderRight(); }, { min: 10, max: 500 })),
      field('Droop to check, mm', num(s.droop, (v) => { s.droop = v; commit(); renderRight(); }, { min: 10, max: 500 })),
      field('Roll to check, ± °', num(s.roll, (v) => { s.roll = v; commit(); renderRight(); }, { min: 5, max: 60 })),
      field('Length slack allowed, mm', num(s.tolerance, (v) => { s.tolerance = v; commit(); }, { min: 0.01, max: 10, step: 0.1 })),
      check('Stop when parts touch the frame', s.contact, (v) => { s.contact = v; commit(); }),
      h('p', { className: 'note' }, 'Set bump and droop to your bump stop and shock travel. Slack stands in for bushing give and only matters with more than four links.')),
    section('Dimensions', h('p', { className: 'note' }, 'Values marked "estimate" are guesses, not Suzuki or Nissan data. Measure before you cut or weld.'),
      ...[...new Set(DIMS.map((d) => d.group))].flatMap((g) => [h('h3', {}, g), ...DIMS.filter((d) => d.group === g).map((d) => {
        const src = 'source' in d ? (d as { source?: string }).source : undefined, done = state.measured.includes(d.key);
        const tag = h('span', { className: `tag${done || src ? ' ok' : ''}`, title: done ? 'Entered by you' : src ?? 'Not from published data' }, done ? 'yours' : src ? 'published' : 'estimate');
        const f = field(d.label, num(state.dims[d.key], (v) => setDim(d.key, v), { min: d.min, max: d.max }));
        f.firstElementChild!.append(tag);
        return f;
      })])));
  $('left').scrollTop = top;
}

// ---------- right panel ----------
const el = {
  alerts: h('div', { role: 'status' }), limits: h('table'), changes: h('table'), pose: h('table'),
  heave: h('input', { type: 'range', step: '1', 'aria-label': 'Axle height' }), roll: h('input', { type: 'range', step: '0.5', 'aria-label': 'Axle roll' }),
  heaveOut: h('span'), rollOut: h('span'), canvas: h('canvas', { role: 'img', 'aria-label': 'Map of allowed axle height and roll. The limits are listed in the table below.' }), tip: h('div', { className: 'tip', hidden: true }),
  play: h('button', { onclick: () => (playing ? stopPlay() : startPlay()) }, 'Play range'),
};
const map = new RangeMap(el.canvas, el.tip, describe, (heave, roll) => { stopPlay(); at[axle] = { heave, roll }; syncSliders(); updatePose(); });
const onSlide = () => { stopPlay(); if (end) { end = null; renderLeft(); } at[axle] = { heave: el.heave.valueAsNumber, roll: el.roll.valueAsNumber * RAD }; syncSliders(); updatePose(); };
el.heave.addEventListener('input', onSlide); el.roll.addEventListener('input', onSlide);

function syncSliders() {
  const p = at[axle];
  el.heave.value = String(p.heave); el.roll.value = String(p.roll / RAD);
  el.heaveOut.textContent = `${round(p.heave, 0)} mm`; el.rollOut.textContent = `${round(p.roll / RAD)}°`;
  map.mark(p.heave, p.roll);
}
function describe(bind: number, s: Status): string {
  if (s === Status.Ok) return 'Allowed.';
  if (s === Status.NotVisited) return 'Beyond the limit.';
  if (s === Status.Unreachable) return 'The links cannot reach this position.';
  const ls = links(axle);
  if (s === Status.Contact) return bind === 1000 ? 'The axle touches the frame.' : `${ls[bind - 1001]?.name ?? 'A link'} touches the frame.`;
  return `${ls[Math.floor(bind / 4)]?.name ?? 'A link'}, ${bind % 2 ? 'axle' : 'frame'} end: ${bind % 4 >= 2 ? 'hinge stop' : 'misalignment'} limit.`;
}
const row = (label: string, value: string, note?: string) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, value, note ? h('small', {}, note) : null));

function alerts(): string[] {
  const n = links(axle).length;
  if (!n) return ['Add links to see how the axle can move.'];
  const [dof, sigma, weak, err, located] = solvers[axle].diagnostics(), out: string[] = [];
  if (err > state.settings.tolerance) return [`These links do not fit together at ride height. The closest fit is ${round(err)} mm out.`];
  if (!located) {
    out.push(dof > 2 ? `The axle is loose: nothing stops it from ${['moving fore and aft', 'moving sideways', 'rotating its pinion up and down', 'steering'][weak]}. Add or re-angle a link.`
      : 'These links are close to a locked position, so height and roll cannot move independently.');
    return out;
  }
  if (dof < 2) out.push(`Over-constrained: only ${dof === 1 ? 'one free motion remains' : 'no free motion remains'}. Any other movement has to come from bushing give.`);
  if (sigma < 0.08) out.push('Weakly located: small bracket errors will move the axle a lot. Spread the brackets or increase the link angles.');
  const r = ride[axle];
  if (r.status === Status.Joint || r.status === Status.Contact) out.push(`Already at a limit at ride height. ${describe(r.bind, r.status)}`);
  return out;
}

function showResults() {
  el.alerts.replaceChildren(...alerts().map((t) => h('div', { className: 'alert' }, t)));
  const r = results[axle];
  map.set(r ?? null);
  el.play.disabled = !r;
  el.limits.replaceChildren(); el.changes.replaceChildren();
  if (!r) { scene.setGhosts(axle, []); return; }
  const why = (l: Limit) => (l.status === Status.Ok ? 'Reaches the travel you set' : describe(l.bind, l.status));
  const deg = (l: Limit) => `${(l.value / RAD).toFixed(1)}°`, { bump, droop, left, right } = r.limits;
  el.limits.append(row('Bump', `${bump.value.toFixed(0)} mm`, why(bump)), row('Droop', `${droop.value.toFixed(0)} mm`, why(droop)),
    row('Roll, left wheel up', deg(left), why(left)), row('Roll, right wheel up', deg(right), why(right)));
  const r0 = ride[axle], ext = [3, 4, 5, 6].map(() => [Infinity, -Infinity]);
  for (let k = 0; k < r.cells.length; k += CELL) if (r.cells[k] === Status.Ok)
    for (let i = 0; i < 4; i++) { const v = r.cells[k + 3 + i] - [r0.pos[0], r0.pos[1], r0.pitch, r0.yaw][i]; ext[i][0] = Math.min(ext[i][0], v); ext[i][1] = Math.max(ext[i][1], v); }
  if (ext[0][0] !== Infinity) {
    const span = ([a, b]: number[], u: string, f = 1) => `${round(a * f)} to ${b * f >= 0 ? '+' : ''}${round(b * f)}${u}`;
    const up = axle === 'front' ? 1 : -1, p = ext[2].map((v) => v * up).sort((a, b) => a - b);
    el.changes.append(row('Pinion angle (+ up)', span(p, '°', 1 / RAD)), row('Sideways (+ left)', span(ext[1], ' mm')), row('Fore and aft (+ forward)', span(ext[0], ' mm')), row('Axle steer (+ left)', span(ext[3], '°', 1 / RAD)));
  }
  const s = solvers[axle];
  scene.setGhosts(axle, ghosts ? [[bump.value, 0], [-droop.value, 0], [0, left.value], [0, -right.value]].map(([a, b]) => readPose(s.pose(a, b))) : []);
}
function showPose() {
  const p = poses[axle], r = ride[axle];
  const n = links(axle).length;
  const ls = links(axle).map((l, i) => { const j = p.joints[i]; return row(l.name, `${(j.misalign[0] / RAD).toFixed(1)}° / ${(j.misalign[1] / RAD).toFixed(1)}°`, `hinge ${(j.hinge[0] / RAD).toFixed(0)}° / ${(j.hinge[1] / RAD).toFixed(0)}°`); });
  const up = axle === 'front' ? 1 : -1;
  el.pose.replaceChildren(row('Status', n ? (p.status === Status.Unreachable ? 'Out of reach, showing the last possible position' : describe(p.bind, p.status)) : 'No links'),
    row('Gap to frame', `${p.clearance.toFixed(0)} mm`), row('Pinion change', `${(((p.pitch - r.pitch) * up) / RAD).toFixed(1)}°`), row('Sideways shift', `${(p.pos[1] - r.pos[1]).toFixed(1)} mm`), ...ls);
}
function renderRight() {
  const s = state.settings;
  Object.assign(el.heave, { min: String(-s.droop), max: String(s.bump) }); Object.assign(el.roll, { min: String(-s.roll), max: String(s.roll) });
  const key = (c: string, t: string) => h('span', {}, h('i', { style: `background:${c}` }), t);
  $('right').replaceChildren(
    h('h2', {}, `${axle === 'front' ? 'Front' : 'Rear'} axle motion`), el.alerts,
    h('div', { className: 'mapbox' }, el.canvas, el.tip),
    h('div', { className: 'legend' }, key(COLORS.ok, 'Allowed'), key(COLORS.joint, 'Joint limit'), key(`repeating-conic-gradient(${COLORS.contact} 0 25%, #1a1a19 0 50%) 0 0/6px 6px`, 'Touches frame'), key(COLORS.none, 'Links cannot reach')),
    h('label', {}, h('div', { className: 'row', style: 'margin:0;justify-content:space-between' }, 'Height (up is bump)', el.heaveOut), el.heave),
    h('label', {}, h('div', { className: 'row', style: 'margin:0;justify-content:space-between' }, 'Roll (left wheel up)', el.rollOut), el.roll),
    h('div', { className: 'row', style: 'margin-top:8px' }, el.play, h('button', { onclick: () => { toRide(); updatePose(); } }, 'Ride height')),
    h('h3', {}, 'Limits from ride height'), el.limits,
    h('h3', {}, 'Change across the whole allowed range'), el.changes,
    h('h3', {}, 'Current position, misalignment frame / axle'), el.pose,
    h('p', { className: 'note' }, 'Geometry only. Springs, steering, driveshafts, tyre rub and strength are not checked. Joints are assumed to be welded up relaxed at ride height.'));
  syncSliders(); showResults(); showPose();
}

// ---------- animation ----------
let playing = 0;
function startPlay() {
  const r = results[axle]; if (!r) return;
  if (end) { end = null; renderLeft(); }
  const l = r.limits, pts = [[0, 0], [l.bump.value, 0], [0, 0], [-l.droop.value, 0], [0, 0], [0, l.left.value], [0, 0], [0, -l.right.value], [0, 0]];
  const t0 = performance.now(), a = axle;
  el.play.textContent = 'Stop';
  const tick = (t: number) => {
    const f = ((t - t0) / 900) % (pts.length - 1), i = Math.max(0, Math.floor(f)), e = (1 - Math.cos(Math.PI * Math.max(0, f - i))) / 2;
    at[a] = { heave: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * e, roll: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * e };
    syncSliders(); updatePose(); playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
}
function stopPlay() { cancelAnimationFrame(playing); playing = 0; el.play.textContent = 'Play range'; }

// ---------- header and view tools ----------
function renderActions() {
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  file.addEventListener('change', async () => {
    try { const s = parseState(JSON.parse(await file.files![0].text())); replaceState(s); commit(AXLES, true); toast('Design loaded.'); }
    catch (e) { toast(e instanceof SyntaxError ? 'That file is not valid JSON.' : (e as Error).message); }
  });
  $('actions').className = 'row'; $('actions').style.margin = '0';
  $('actions').replaceChildren(
    h('button', { onclick: doUndo, disabled: !undo.length }, 'Undo'),
    h('button', { onclick: async () => {
      const url = `${location.origin}${location.pathname}#s=${b64.enc(JSON.stringify(state))}`;
      try { await navigator.clipboard.writeText(url); toast('Link copied. It contains the whole design.'); } catch { prompt('Copy this link:', url); }
    } }, 'Copy link'),
    h('button', { onclick: () => {
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })), download: 'suspension.json' });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } }, 'Save file'),
    h('button', { onclick: () => file.click() }, 'Open file'), file,
    h('button', { onclick: () => { replaceState(defaultState()); commit(AXLES, true); toast('Reset to the starting design. Undo brings yours back.'); } }, 'Reset'));
}
let ghosts = true;
$('tools').append(...(['iso', 'side', 'front', 'top'] as const).map((k) => h('button', { onclick: () => scene.view(k, axle) }, { iso: '3D', side: 'Side', front: 'End', top: 'Top' }[k])),
  h('button', { onclick: () => scene.view('iso', null) }, 'Whole car'),
  check('Tyres', true, (v) => scene.showTyres(v)), check('Limits', true, (v) => { ghosts = v; showResults(); }));

scene.setDims(state.dims);
rebuild(); renderLeft(); renderRight(); renderActions(); scene.view('iso', null);
