use nalgebra::{DMatrix, Matrix4, Rotation3, Vector3, Vector4};
use std::collections::VecDeque;
use std::f64::consts::PI;

pub type V3 = Vector3<f64>;
/// Solved unknowns: x, y, pitch, yaw.
pub type U = [f64; 4];

/// Converts rotations to comparable millimetres.
const S: f64 = 300.0;
const STEP_HEAVE: f64 = 5.0;
const STEP_ROLL: f64 = PI / 180.0;
/// Larger jumps between neighbouring positions mean another assembly branch.
const MAX_JUMP: f64 = 60.0;

#[derive(Clone, Debug)]
pub struct Link {
    pub a: V3,
    pub b: V3,
    pub len: f64,
    pub hinge: [V3; 2],
    pub misalign: [f64; 2],
    pub stop: [f64; 2],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Status {
    Ok = 0,
    Contact = 1,
    Joint = 2,
    Unreachable = 3,
    NotVisited = 4,
}

#[derive(Clone)]
pub struct FrameBox {
    c: V3,
    axes: [V3; 3],
    half: V3,
}

impl FrameBox {
    pub fn new(a: V3, b: V3, width: f64, height: f64) -> Self {
        let d = b - a;
        let len = d.norm().max(1e-9);
        let x = d / len;
        let up = if x.z.abs() > 0.95 { V3::x() } else { V3::z() };
        let y = up.cross(&x).normalize();
        let z = x.cross(&y);
        FrameBox { c: (a + b) / 2.0, axes: [x, y, z], half: V3::new(len / 2.0, width / 2.0, height / 2.0) }
    }
    /// Signed distance from a point to the box surface.
    pub fn distance(&self, p: &V3) -> f64 {
        let d = p - self.c;
        let q = V3::from_fn(|i, _| self.axes[i].dot(&d).abs() - self.half[i]);
        q.map(|e| e.max(0.0)).norm() + q.max().min(0.0)
    }
}

#[derive(Clone, Copy, Default)]
pub struct AxleShape {
    pub half: f64,
    pub tube_r: f64,
    pub diff_y: f64,
    pub diff_r: f64,
}

/// Link attitude at ride height, against which joints are assumed to be built.
#[derive(Clone, Copy)]
struct Built {
    twist: f64,
    dir: [V3; 2],
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Joint {
    pub misalign: [f64; 2],
    pub hinge: [f64; 2],
    pub util: f64,
}

pub struct Eval {
    pub status: Status,
    pub util: f64,
    /// Joint: link*4 + end + 2 if it is a hinge stop. Contact: 1000 axle, 1001+link.
    pub bind: f64,
    pub clearance: f64,
    pub joints: Vec<Joint>,
}

pub struct Diagnostics {
    pub dof: usize,
    pub sigma_min: f64,
    pub weakest: usize,
    pub located: bool,
}

pub struct Model {
    pub links: Vec<Link>,
    pub nominal: V3,
    boxes: Vec<FrameBox>,
    shape: AxleShape,
    tol: f64,
    contact: bool,
    pub ride: U,
    pub ride_error: f64,
    built: Vec<Built>,
}

pub fn rotation(roll: f64, pitch: f64, yaw: f64) -> Rotation3<f64> {
    Rotation3::from_euler_angles(roll, pitch, yaw)
}

fn wrap(a: f64) -> f64 {
    (a + PI).rem_euclid(2.0 * PI) - PI
}

/// Angle about `d` from hinge axis `a` to hinge axis `b`, both projected square to `d`.
fn twist(a: &V3, b: &V3, d: &V3) -> f64 {
    let pa = a - d * a.dot(d);
    let pb = b - d * b.dot(d);
    d.dot(&pa.cross(&pb)).atan2(pa.dot(&pb))
}

/// A rigid link can roll about its own length, so twist is shared between the
/// two joints in the way that loads them equally relative to their limits.
fn share_twist(sa: f64, sb: f64, delta: f64, lim: [f64; 2]) -> [f64; 2] {
    let m = |s: f64, part: f64| (s.cos() * part.cos()).clamp(-1.0, 1.0).acos();
    let la = lim[0].max(1e-4);
    let lb = lim[1].max(1e-4);
    let (mut lo, mut hi) = (0.0, 1.0);
    for _ in 0..30 {
        let t = (lo + hi) / 2.0;
        if m(sa, t * delta) / la < m(sb, (1.0 - t) * delta) / lb {
            lo = t
        } else {
            hi = t
        }
    }
    let t = (lo + hi) / 2.0;
    [m(sa, t * delta), m(sb, (1.0 - t) * delta)]
}

impl Model {
    pub fn new(links: Vec<Link>, nominal: V3, boxes: Vec<FrameBox>, shape: AxleShape, tol: f64, contact: bool) -> Self {
        let mut m = Model { links, nominal, boxes, shape, tol, contact, ride: [nominal.x, nominal.y, 0.0, 0.0], ride_error: 0.0, built: vec![] };
        let (u, err) = m.solve(m.ride, 0.0, 0.0);
        m.ride = u;
        m.ride_error = err;
        let r = rotation(0.0, u[2], u[3]);
        m.built = m
            .links
            .iter()
            .map(|l| {
                let d = (m.position(&u, 0.0) + r * l.b - l.a).normalize();
                Built { twist: twist(&l.hinge[0], &(r * l.hinge[1]), &d), dir: [d, r.inverse() * d] }
            })
            .collect();
        m
    }

    fn position(&self, u: &U, heave: f64) -> V3 {
        V3::new(u[0], u[1], self.nominal.z + heave)
    }

    fn residuals(&self, u: &U, heave: f64, roll: f64) -> Vec<(f64, V3, V3)> {
        let r = rotation(roll, u[2], u[3]);
        let p = self.position(u, heave);
        self.links
            .iter()
            .map(|l| {
                let arm = r * l.b;
                let d = p + arm - l.a;
                let n = d.norm().max(1e-9);
                (n - l.len, d / n, arm)
            })
            .collect()
    }

    fn row(u: &U, dir: &V3, arm: &V3) -> Vector4<f64> {
        let m = arm.cross(dir);
        let pitch_axis = V3::new(-u[3].sin(), u[3].cos(), 0.0);
        Vector4::new(dir.x, dir.y, m.dot(&pitch_axis) / S, m.z / S)
    }

    /// Levenberg-Marquardt from `seed`. Returns the pose and worst length error.
    pub fn solve(&self, seed: U, heave: f64, roll: f64) -> (U, f64) {
        let cost = |rs: &[(f64, V3, V3)]| rs.iter().map(|r| r.0 * r.0).sum::<f64>();
        let mut u = seed;
        let mut rs = self.residuals(&u, heave, roll);
        let mut c = cost(&rs);
        let mut lambda = 1e-9;
        for _ in 0..60 {
            if c < 1e-16 {
                break;
            }
            let mut a = Matrix4::zeros();
            let mut g = Vector4::zeros();
            for (e, dir, arm) in &rs {
                let j = Self::row(&u, dir, arm);
                a += j * j.transpose();
                g += j * *e;
            }
            for i in 0..4 {
                a[(i, i)] += lambda;
            }
            let Some(ch) = a.cholesky() else {
                lambda = lambda * 10.0 + 1e-9;
                continue;
            };
            let d = -ch.solve(&g);
            let next = [u[0] + d[0], u[1] + d[1], u[2] + d[2] / S, u[3] + d[3] / S];
            let nrs = self.residuals(&next, heave, roll);
            let nc = cost(&nrs);
            if nc < c {
                let stalled = c - nc < 1e-14 * c;
                u = next;
                rs = nrs;
                c = nc;
                lambda = (lambda * 0.1).max(1e-9);
                if stalled {
                    break;
                }
            } else {
                lambda *= 10.0;
                if lambda > 1e6 {
                    break;
                }
            }
        }
        (u, rs.iter().fold(0.0, |m: f64, r| m.max(r.0.abs())))
    }

    /// Solve next to a known pose, refusing jumps to a different assembly branch.
    fn step(&self, seed: &U, heave: f64, roll: f64) -> Option<U> {
        let (u, err) = self.solve(*seed, heave, roll);
        let jump = (u[0] - seed[0]).abs().max((u[1] - seed[1]).abs()).max((u[2] - seed[2]).abs() * S).max((u[3] - seed[3]).abs() * S);
        (err <= self.tol && jump <= MAX_JUMP).then_some(u)
    }

    pub fn evaluate(&self, u: &U, heave: f64, roll: f64) -> Eval {
        let r = rotation(roll, u[2], u[3]);
        let p = self.position(u, heave);
        let mut e = Eval { status: Status::Ok, util: 0.0, bind: -1.0, clearance: f64::INFINITY, joints: Vec::with_capacity(self.links.len()) };
        for (i, (l, b)) in self.links.iter().zip(&self.built).enumerate() {
            let d = (p + r * l.b - l.a).normalize();
            let axes = [l.hinge[0], r * l.hinge[1]];
            let lean = |a: &V3| a.dot(&d).clamp(-1.0, 1.0).asin();
            let delta = wrap(twist(&axes[0], &axes[1], &d) - b.twist);
            let misalign = share_twist(lean(&axes[0]), lean(&axes[1]), delta, l.misalign);
            let hinge = [twist(&b.dir[0], &d, &l.hinge[0]), twist(&b.dir[1], &(r.inverse() * d), &l.hinge[1])];
            let mut j = Joint { misalign, hinge, util: 0.0 };
            for end in 0..2 {
                for (kind, used) in [misalign[end] / l.misalign[end].max(1e-4), hinge[end].abs() / l.stop[end].max(1e-4)].into_iter().enumerate() {
                    // A stop of 180 degrees or more means free rotation.
                    if kind == 1 && l.stop[end] >= PI - 1e-9 {
                        continue;
                    }
                    j.util = j.util.max(used);
                    if used > e.util {
                        e.util = used;
                        e.bind = (i * 4 + end + 2 * kind) as f64;
                    }
                }
            }
            e.joints.push(j);
        }
        let (clearance, part) = self.clearance(&p, &r);
        e.clearance = clearance;
        if e.util > 1.0 + 1e-6 {
            e.status = Status::Joint;
        } else if self.contact && clearance < 0.0 {
            e.status = Status::Contact;
            e.bind = part;
        }
        e
    }

    /// Smallest gap between the frame and the axle housing or links.
    fn clearance(&self, p: &V3, r: &Rotation3<f64>) -> (f64, f64) {
        let mut best = (f64::INFINITY, 1000.0);
        let mut test = |q: V3, radius: f64, part: f64| {
            for b in &self.boxes {
                let d = b.distance(&q) - radius;
                if d < best.0 {
                    best = (d, part);
                }
            }
        };
        const N: usize = 40;
        for i in 0..=N {
            let y = self.shape.half * (2.0 * i as f64 / N as f64 - 1.0);
            test(p + r * V3::new(0.0, y, 0.0), self.shape.tube_r, 1000.0);
        }
        test(p + r * V3::new(0.0, self.shape.diff_y, 0.0), self.shape.diff_r, 1000.0);
        for (i, l) in self.links.iter().enumerate() {
            let d = p + r * l.b - l.a;
            let len = d.norm();
            // Skip the bracket region, where the link belongs next to the frame.
            let mut s = 120.0;
            while s < len {
                test(l.a + d * (s / len), 22.0, 1001.0 + i as f64);
                s += 30.0;
            }
        }
        best
    }

    pub fn diagnostics(&self) -> Diagnostics {
        let n = self.links.len();
        if n == 0 {
            return Diagnostics { dof: 6, sigma_min: 0.0, weakest: 0, located: false };
        }
        let rs = self.residuals(&self.ride, 0.0, 0.0);
        // Padded to at least square so the SVD always exposes the full null space.
        let mut full = DMatrix::zeros(n.max(6), 6);
        let mut part = DMatrix::zeros(n.max(4), 4);
        for (i, (_, dir, arm)) in rs.iter().enumerate() {
            let m = arm.cross(dir) / S;
            for k in 0..3 {
                full[(i, k)] = dir[k];
                full[(i, k + 3)] = m[k];
            }
            let row = Self::row(&self.ride, dir, arm);
            for k in 0..4 {
                part[(i, k)] = row[k];
            }
        }
        let rank = full.svd(false, false).singular_values.iter().filter(|s| **s > 1e-3).count();
        let svd = part.svd(false, true);
        let k = svd.singular_values.imin();
        let sigma_min = svd.singular_values[k];
        let vt = svd.v_t.unwrap();
        let weakest = (0..4).max_by(|a, b| vt[(k, *a)].abs().total_cmp(&vt[(k, *b)].abs())).unwrap();
        Diagnostics { dof: 6 - rank, sigma_min, weakest, located: sigma_min > 1e-3 }
    }

    /// Walk from ride height in small steps. Returns the last assembled pose.
    pub fn approach(&self, heave: f64, roll: f64) -> (U, (f64, f64)) {
        let n = (heave.abs() / STEP_HEAVE).max(roll.abs() / STEP_ROLL).ceil().max(1.0) as usize;
        let mut u = self.ride;
        let mut at = (0.0, 0.0);
        for i in 1..=n {
            let t = i as f64 / n as f64;
            match self.step(&u, heave * t, roll * t) {
                Some(next) => {
                    u = next;
                    at = if i == n { (heave, roll) } else { (heave * t, roll * t) };
                }
                None => break,
            }
        }
        (u, at)
    }

    pub fn limit(&self, heave: f64, roll: f64) -> (f64, Status, f64) {
        let start = self.evaluate(&self.ride, 0.0, 0.0);
        if self.ride_error > self.tol {
            return (0.0, Status::Unreachable, -1.0);
        }
        if start.status != Status::Ok {
            return (0.0, start.status, start.bind);
        }
        let n = (heave.abs() / STEP_HEAVE).max(roll.abs() / STEP_ROLL).ceil().max(1.0) as usize;
        let try_at = |u: &U, t: f64| -> Result<U, (Status, f64)> {
            let next = self.step(u, heave * t, roll * t).ok_or((Status::Unreachable, -1.0))?;
            let e = self.evaluate(&next, heave * t, roll * t);
            if e.status == Status::Ok { Ok(next) } else { Err((e.status, e.bind)) }
        };
        let mut u = self.ride;
        let mut good = 0.0;
        for i in 1..=n {
            let t = i as f64 / n as f64;
            match try_at(&u, t) {
                Ok(next) => {
                    u = next;
                    good = t;
                }
                Err(mut why) => {
                    let mut bad = t;
                    for _ in 0..20 {
                        let mid = (good + bad) / 2.0;
                        match try_at(&u, mid) {
                            Ok(next) => {
                                u = next;
                                good = mid;
                            }
                            Err(w) => {
                                why = w;
                                bad = mid;
                            }
                        }
                    }
                    return (good, why.0, why.1);
                }
            }
        }
        (1.0, Status::Ok, -1.0)
    }

    pub fn sweep(&self, droop: f64, bump: f64, nh: usize, roll_max: f64, nr: usize) -> Vec<f64> {
        let stride = crate::CELL_STRIDE;
        let mut out = vec![0.0; nh * nr * stride];
        for c in out.chunks_exact_mut(stride) {
            c[0] = Status::NotVisited as u8 as f64;
            c[2] = -1.0;
        }
        if nh < 2 || nr < 2 || self.ride_error > self.tol {
            return out;
        }
        let heave = |i: usize| -droop + (droop + bump) * i as f64 / (nh - 1) as f64;
        let roll = |j: usize| -roll_max + 2.0 * roll_max * j as f64 / (nr - 1) as f64;
        let i0 = ((droop / (droop + bump)) * (nh - 1) as f64).round() as usize;
        let j0 = (nr - 1) / 2;
        let mut seen = vec![false; nh * nr];
        let mut queue = VecDeque::from([(i0, j0, self.ride)]);
        seen[i0 * nr + j0] = true;
        while let Some((i, j, seed)) = queue.pop_front() {
            let (h, r) = (heave(i), roll(j));
            let k = i * nr + j;
            let cell = &mut out[k * stride..(k + 1) * stride];
            let Some(u) = self.step(&seed, h, r) else {
                // Another neighbour may still reach this cell from a closer pose.
                cell[0] = Status::Unreachable as u8 as f64;
                seen[k] = false;
                continue;
            };
            let e = self.evaluate(&u, h, r);
            cell.copy_from_slice(&[e.status as u8 as f64, e.util, e.bind, u[0], u[1], u[2], u[3]]);
            if e.status != Status::Ok {
                continue;
            }
            let mut push = |a: usize, b: usize| {
                if !seen[a * nr + b] {
                    seen[a * nr + b] = true;
                    queue.push_back((a, b, u));
                }
            };
            if i > 0 { push(i - 1, j) }
            if i + 1 < nh { push(i + 1, j) }
            if j > 0 { push(i, j - 1) }
            if j + 1 < nr { push(i, j + 1) }
        }
        out
    }
}
