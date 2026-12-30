//! Position kinematics of a solid axle located by two-joint links.
//!
//! Axes: x forward, y left, z up; millimetres and radians. The frame is fixed.
//! Axle pose = axle-centre position + R = Rz(yaw) * Ry(pitch) * Rx(roll).
//!
//! Heave and roll are prescribed; x, y, pitch and yaw are solved so that every
//! link keeps its length. Joint limits and frame contact are then checked.

mod kinematics;
pub use kinematics::*;

use wasm_bindgen::prelude::*;

/// Numbers per link in the flat input array:
/// frame point(3), axle point(3), length, frame hinge axis(3), axle hinge axis(3),
/// misalignment limit frame/axle, hinge stop frame/axle.
pub const LINK_STRIDE: usize = 17;
/// status, utilisation, bind code, x, y, pitch, yaw
pub const CELL_STRIDE: usize = 7;

#[wasm_bindgen]
pub struct Solver(Model);

fn v(s: &[f64]) -> V3 {
    V3::new(s[0], s[1], s[2])
}

#[wasm_bindgen]
impl Solver {
    /// `nominal`: axle centre (3). `boxes`: start(3), end(3), width, height each.
    /// `axle_shape`: tube half length, tube radius, diff y, diff radius.
    #[wasm_bindgen(constructor)]
    pub fn new(links: &[f64], nominal: &[f64], boxes: &[f64], axle_shape: &[f64], tolerance: f64, contact: bool) -> Solver {
        let links = links
            .chunks_exact(LINK_STRIDE)
            .map(|s| Link {
                a: v(&s[0..]),
                b: v(&s[3..]),
                len: s[6],
                hinge: [v(&s[7..]), v(&s[10..])],
                misalign: [s[13], s[14]],
                stop: [s[15], s[16]],
            })
            .collect();
        let boxes = boxes
            .chunks_exact(8)
            .map(|s| FrameBox::new(v(s), v(&s[3..]), s[6], s[7]))
            .collect();
        let shape = AxleShape { half: axle_shape[0], tube_r: axle_shape[1], diff_y: axle_shape[2], diff_r: axle_shape[3] };
        Solver(Model::new(links, v(nominal), boxes, shape, tolerance, contact))
    }

    /// [dof, conditioning, weakest unknown (0 x, 1 y, 2 pitch, 3 yaw), ride length error, located (0/1)]
    pub fn diagnostics(&self) -> Vec<f64> {
        let d = self.0.diagnostics();
        vec![d.dof as f64, d.sigma_min, d.weakest as f64, self.0.ride_error, d.located as u8 as f64]
    }

    /// Pose at a heave/roll, approached from ride height.
    /// [status, utilisation, bind, x, y, z, roll, pitch, yaw, clearance, then per link:
    /// misalignment frame, misalignment axle, hinge frame, hinge axle, utilisation]
    pub fn pose(&self, heave: f64, roll: f64) -> Vec<f64> {
        let (u, reached) = self.0.approach(heave, roll);
        let (h, r) = reached;
        let mut e = self.0.evaluate(&u, h, r);
        if (h - heave).abs() > 1e-9 || (r - roll).abs() > 1e-9 {
            e.status = Status::Unreachable;
        }
        let z = self.0.nominal.z + h;
        let mut out = vec![e.status as u8 as f64, e.util, e.bind, u[0], u[1], z, r, u[2], u[3], e.clearance];
        for j in &e.joints {
            out.extend_from_slice(&[j.misalign[0], j.misalign[1], j.hinge[0], j.hinge[1], j.util]);
        }
        out
    }

    /// Flood-fills the heave/roll grid outward from ride height. Cells with
    /// status 4 were never reached. Row-major: heave rows, roll columns.
    pub fn sweep(&self, droop: f64, bump: f64, nh: usize, roll_max: f64, nr: usize) -> Vec<f64> {
        self.0.sweep(droop, bump, nh, roll_max, nr)
    }

    /// Farthest allowed point on the straight line from ride height to (heave, roll).
    /// [fraction 0..1, status that stopped it, bind code]
    pub fn limit(&self, heave: f64, roll: f64) -> Vec<f64> {
        let (t, s, b) = self.0.limit(heave, roll);
        vec![t, s as u8 as f64, b]
    }
}
