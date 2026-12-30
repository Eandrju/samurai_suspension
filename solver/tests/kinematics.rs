use solver::*;

const DEG: f64 = std::f64::consts::PI / 180.0;

fn link(a: [f64; 3], b: [f64; 3], nominal: V3) -> Link {
    let (a, b) = (V3::from(a), V3::from(b));
    let d = nominal + b - a;
    // Hinge horizontal and square to the link.
    let h = V3::new(-d.y, d.x, 0.0).normalize();
    Link { a, b, len: d.norm(), hinge: [h, h], misalign: [90.0 * DEG; 2], stop: [180.0 * DEG; 2] }
}

fn model(links: Vec<Link>, nominal: V3) -> Model {
    Model::new(links, nominal, vec![], AxleShape::default(), 0.01, false)
}

fn four_link() -> Vec<Link> {
    let n = V3::zeros();
    vec![
        link([800., 330., 160.], [40., 450., -60.], n),
        link([800., -330., 160.], [40., -450., -60.], n),
        link([580., 290., 260.], [0., 100., 150.], n),
        link([580., -290., 260.], [0., -100., 150.], n),
    ]
}

/// Two lowers, one upper, all parallel to x and equally long, plus a panhard.
fn parallel_with_panhard() -> Vec<Link> {
    let n = V3::zeros();
    vec![
        link([700., 400., -50.], [0., 400., -50.], n),
        link([700., -400., -50.], [0., -400., -50.], n),
        link([700., 0., 150.], [0., 0., 150.], n),
        link([0., 400., 0.], [0., -400., 0.], n),
    ]
}

/// Independent fixed-point solution of the coupled arcs of the 800 mm panhard and
/// the fore links: (700-dx)^2 + dy^2 + h^2 = fore^2, dx^2 + (800-dy)^2 + h^2 = 800^2.
fn expected_shift(fore: f64, h: f64) -> (f64, f64) {
    let (mut dx, mut dy) = (0.0f64, 0.0f64);
    for _ in 0..200 {
        dx = 700.0 - (fore * fore - h * h - dy * dy).sqrt();
        dy = 800.0 - (640000.0 - h * h - dx * dx).sqrt();
    }
    (dx, dy)
}

#[test]
fn parallel_links_follow_known_arcs() {
    let m = model(parallel_with_panhard(), V3::zeros());
    for h in [-100.0, -40.0, 60.0, 100.0] {
        let (u, at) = m.approach(h, 0.0);
        assert_eq!(at.0, h);
        let (dx, dy) = expected_shift(700.0, h);
        assert!((u[1] - dy).abs() < 1e-6, "y {} expected {dy}", u[1]);
        assert!((u[0] - dx).abs() < 1e-6, "x {} expected {dx}", u[0]);
        assert!(u[2].abs() < 1e-9 && u[3].abs() < 1e-9);
    }
}

#[test]
fn four_link_is_two_dof_and_symmetric() {
    let m = model(four_link(), V3::zeros());
    let d = m.diagnostics();
    assert_eq!(d.dof, 2);
    assert!(d.located);
    let (up, _) = m.approach(80.0, 0.0);
    assert!(up[1].abs() < 1e-6 && up[3].abs() < 1e-9);
    let (l, _) = m.approach(0.0, 10.0 * DEG);
    let (r, _) = m.approach(0.0, -10.0 * DEG);
    assert!((l[1] + r[1]).abs() < 1e-6 && (l[3] + r[3]).abs() < 1e-9);
    assert!((l[0] - r[0]).abs() < 1e-6 && (l[2] - r[2]).abs() < 1e-9);
}

#[test]
fn link_lengths_hold_at_every_allowed_cell() {
    let m = model(four_link(), V3::zeros());
    let (nh, nr) = (21, 21);
    let g = m.sweep(100.0, 100.0, nh, 20.0 * DEG, nr);
    let mut ok = 0;
    for i in 0..nh {
        for j in 0..nr {
            let c = &g[(i * nr + j) * CELL_STRIDE..];
            if c[0] != 0.0 { continue; }
            ok += 1;
            let (h, r) = (-100.0 + 10.0 * i as f64, (-20.0 + 2.0 * j as f64) * DEG);
            for l in &m.links {
                let b = V3::new(c[3], c[4], h) + rotation(r, c[5], c[6]) * l.b;
                assert!(((b - l.a).norm() - l.len).abs() < 0.01);
            }
        }
    }
    assert!(ok > 300, "{ok}");
}

#[test]
fn loose_and_overconstrained_layouts_are_detected() {
    let mut links = four_link();
    links.truncate(3);
    let d = model(links, V3::zeros()).diagnostics();
    assert_eq!(d.dof, 3);
    assert!(!d.located);

    // Four links parallel to x: nothing holds the axle sideways.
    let n = V3::zeros();
    let p = vec![
        link([700., 400., -50.], [0., 400., -50.], n),
        link([700., -400., -50.], [0., -400., -50.], n),
        link([700., 200., 150.], [0., 200., 150.], n),
        link([700., -200., 150.], [0., -200., 150.], n),
    ];
    let d = model(p, n).diagnostics();
    assert!(!d.located);
    assert_eq!(d.weakest, 1);

    let mut five = four_link();
    five.push(link([0., 400., 60.], [0., -400., 30.], n));
    let m = model(five, n);
    assert_eq!(m.diagnostics().dof, 1);
    let (t, status, _) = m.limit(0.0, 20.0 * DEG);
    assert!(t < 0.5 && status == Status::Unreachable);
}

#[test]
fn zero_misalignment_blocks_articulation_but_not_parallel_heave() {
    let n = V3::zeros();
    let mut links = parallel_with_panhard();
    links.truncate(3); // pure x links: planar heave with hinges along y
    for l in &mut links { l.misalign = [0.1 * DEG; 2]; }
    let m = model(links, n);
    assert_eq!(m.limit(80.0, 0.0).0, 1.0);
    let (t, status, _) = m.limit(0.0, 20.0 * DEG);
    assert!(t < 0.1 && status == Status::Joint, "{t} {status:?}");
}

#[test]
fn misalignment_matches_hand_calculation() {
    // Single panhard-like link along y with a hinge along x; rolling the axle about
    // the link's own pivot is pure hinge rotation, pitching is shared twist.
    let n = V3::zeros();
    let mut l = link([0., 800., 0.], [0., 0., 0.], n);
    l.misalign = [30.0 * DEG, 30.0 * DEG];
    let m = model(vec![l], n);
    let e = m.evaluate(&[0.0, 0.0, 20.0 * DEG, 0.0], 0.0, 0.0);
    assert!((e.joints[0].misalign[0] - 10.0 * DEG).abs() < 1e-6);
    assert!((e.joints[0].misalign[1] - 10.0 * DEG).abs() < 1e-6);
    let e = m.evaluate(&[0.0, 0.0, 0.0, 0.0], 0.0, 15.0 * DEG);
    assert!(e.util < 1e-6);
    assert!((e.joints[0].hinge[1].abs() - 15.0 * DEG).abs() < 1e-6);
}

#[test]
fn hinge_stop_and_limits_are_exact() {
    let mut links = parallel_with_panhard();
    links[0].stop[0] = 5.0 * DEG;
    let m = model(links, V3::zeros());
    let (t, status, bind) = m.limit(100.0, 0.0);
    assert_eq!(status, Status::Joint);
    assert_eq!(bind, 2.0); // link 0, frame end, hinge stop
    assert!((t * 100.0 - 700.0 * (5.0 * DEG).sin()).abs() < 0.05, "{t}");
}

#[test]
fn longer_links_move_the_axle() {
    let mut links = parallel_with_panhard();
    for l in &mut links[..3] { l.len += 10.0; }
    let m = model(links, V3::zeros());
    let (dx, dy) = expected_shift(710.0, 0.0);
    assert!((m.ride[0] - dx).abs() < 1e-6 && (m.ride[1] - dy).abs() < 1e-6);
    assert!((dx + 10.0).abs() < 0.01);
}

#[test]
fn contact_with_frame_stops_bump() {
    let shape = AxleShape { half: 700.0, tube_r: 45.0, diff_y: 0.0, diff_r: 45.0 };
    let rail = FrameBox::new(V3::new(-500., 380., 200.), V3::new(500., 380., 200.), 50.0, 100.0);
    let m = Model::new(parallel_with_panhard(), V3::zeros(), vec![rail], shape, 0.01, true);
    // Rail underside at 150, tube top at 45: 105 mm of bump.
    let (t, status, bind) = m.limit(150.0, 0.0);
    assert_eq!(status, Status::Contact);
    assert_eq!(bind, 1000.0);
    assert!((t * 150.0 - 105.0).abs() < 0.1, "{}", t * 150.0);
}
