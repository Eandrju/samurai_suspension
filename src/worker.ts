import init from './wasm/solver.js';
import { makeSolver, type Limit, type SweepRequest, type SweepResult } from './kin';

const ready = init();
onmessage = async (ev: MessageEvent<SweepRequest>) => {
  await ready;
  const { id, axle, input, bump, droop, roll } = ev.data;
  const t0 = performance.now();
  const s = makeSolver(input);
  const nh = 71, nr = 61;
  const cells = s.sweep(droop, bump, nh, roll, nr);
  const lim = (h: number, r: number, full: number): Limit => { const [t, status, bind] = s.limit(h, r); return { value: t * full, status, bind }; };
  const limits = { bump: lim(bump, 0, bump), droop: lim(-droop, 0, droop), left: lim(0, roll, roll), right: lim(0, -roll, roll) };
  s.free();
  const res: SweepResult = { id, axle, cells, nh, nr, bump, droop, roll, limits, ms: performance.now() - t0 };
  postMessage(res, { transfer: [cells.buffer] });
};
