import { Solver } from './wasm/solver.js';
import { axleDims, frameBoxes, hingeAxis, nominal, type AxleId, type State, type Vec3 } from './model';

export const RAD = Math.PI / 180;
/** Number with a Polish decimal comma. */
export const fmt = (n: number, digits = 0) => (n.toFixed(digits).replace(/^-(0(\.0+)?)$/, '$1')).replace('.', ',');
export enum Status { Ok, Contact, Joint, Unreachable, NotVisited }

export interface SolverInput { links: Float64Array; nominal: Float64Array; boxes: Float64Array; shape: Float64Array; tolerance: number; contact: boolean }
export function solverInput(s: State, axle: AxleId): SolverInput {
  const d = s.dims, ad = axleDims(d, axle);
  return {
    links: new Float64Array(s.links.filter((l) => l.axle === axle).flatMap((l) => [
      ...l.a, ...l.b, l.length, ...hingeAxis(l.hingeA), ...hingeAxis(l.hingeB),
      l.hingeA.misalign * RAD, l.hingeB.misalign * RAD, l.hingeA.stop * RAD, l.hingeB.stop * RAD,
    ])),
    nominal: new Float64Array(nominal(d, axle)),
    boxes: new Float64Array(frameBoxes(d).flatMap((b) => [...b.a, ...b.b, b.w, b.h])),
    shape: new Float64Array([ad.wms / 2 - 100, ad.tube / 2, ad.diffY, ad.diffR]),
    tolerance: s.settings.tolerance,
    contact: s.settings.contact,
  };
}
export const makeSolver = (i: SolverInput) => new Solver(i.links, i.nominal, i.boxes, i.shape, i.tolerance, i.contact);

export interface Pose { status: Status; util: number; bind: number; pos: Vec3; roll: number; pitch: number; yaw: number; clearance: number; joints: { misalign: [number, number]; hinge: [number, number]; util: number }[] }
export function readPose(f: Float64Array): Pose {
  const joints = [];
  for (let i = 10; i < f.length; i += 5) joints.push({ misalign: [f[i], f[i + 1]] as [number, number], hinge: [f[i + 2], f[i + 3]] as [number, number], util: f[i + 4] });
  return { status: f[0], util: f[1], bind: f[2], pos: [f[3], f[4], f[5]], roll: f[6], pitch: f[7], yaw: f[8], clearance: f[9], joints };
}

/** R = Rz(yaw) Ry(pitch) Rx(roll) */
export function rotate(p: Pose, v: Vec3): Vec3 {
  const [cr, sr, cp, sp, cy, sy] = [Math.cos(p.roll), Math.sin(p.roll), Math.cos(p.pitch), Math.sin(p.pitch), Math.cos(p.yaw), Math.sin(p.yaw)];
  const y1 = cr * v[1] - sr * v[2], z1 = sr * v[1] + cr * v[2];
  const x2 = cp * v[0] + sp * z1, z2 = -sp * v[0] + cp * z1;
  return [cy * x2 - sy * y1, sy * x2 + cy * y1, z2];
}
export const toWorld = (p: Pose, v: Vec3): Vec3 => { const r = rotate(p, v); return [r[0] + p.pos[0], r[1] + p.pos[1], r[2] + p.pos[2]]; };
export function toAxle(p: Pose, w: Vec3): Vec3 {
  const d: Vec3 = [w[0] - p.pos[0], w[1] - p.pos[1], w[2] - p.pos[2]];
  const e = [rotate(p, [1, 0, 0]), rotate(p, [0, 1, 0]), rotate(p, [0, 0, 1])];
  return e.map((c) => c[0] * d[0] + c[1] * d[1] + c[2] * d[2]) as Vec3;
}

export interface Limit { value: number; status: Status; bind: number }
export interface SweepRequest { id: number; axle: AxleId; input: SolverInput; bump: number; droop: number; roll: number }
export interface SweepResult {
  id: number; axle: AxleId; cells: Float64Array; nh: number; nr: number; bump: number; droop: number; roll: number;
  /** Bump and droop in mm; rolls in radians. */
  limits: { bump: Limit; droop: Limit; left: Limit; right: Limit }; ms: number;
}
export const CELL = 7;
