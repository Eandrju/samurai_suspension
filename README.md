# Samurai / Y60 suspension planner

Place suspension links between Nissan Patrol Y60 axles and a Suzuki Samurai frame, and see how far the axle can move before something binds.

**https://eandrju.github.io/samurai_suspension/**

> Most dimensions are estimates, not Suzuki or Nissan data. Enter your own under *Dimensions* before relying on a result, and never cut or weld from the defaults.

## How it works

Each link has a fixed length and a joint at each end. A joint turns freely about its hinge and tolerates some misalignment. For each axle height and roll, the solver finds the fore-aft, sideways, pinion and steer position that keeps every link at its length. It works outwards from ride height until a joint reaches its limit, a part touches the frame, or the links cannot reach.

Assumptions:

- Joints are welded up relaxed at ride height, so misalignment is measured from there.
- A link may roll about its own length, which shares twist between its two joints.
- Contact uses simple shapes: box rails, a tube and sphere for the axle, and 44 mm links. The first 120 mm of each link at the frame end is ignored.
- Springs, steering, driveshafts, tyre rub, bushing stiffness and strength are not modelled.

Axes: x forward, y left, z up, in mm. The origin is above the front axle, level with the underside of the middle of the frame rail.

## Development

Needs Node 24 and rustup. The Rust version is pinned in `rust-toolchain.toml`.

```sh
npm install
npm run wasm     # Rust solver to WebAssembly
npm run dev
npm test         # solver tests
npm run build && npm run preview
node e2e/check.mjs http://localhost:4173/   # browser checks, needs Chrome
```

Pushing to `main` tests and deploys through GitHub Actions.

- `solver/`: kinematics in Rust
- `src/model.ts`: dimensions, presets and the saved file format
- `src/scene.ts`, `src/map.ts`, `src/main.ts`: 3D view, range map and interface
