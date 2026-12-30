import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { AXLES, axleDims, frameBoxes, hingeAxis, type AxleId, type Box, type Dims, type Link, type Vec3 } from './model';
import { rotate, toWorld, type Pose } from './kin';

const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
const v3 = (v: Vec3) => new THREE.Vector3(...v);
const mat = (color: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: 0.25, ...o });
export type End = 'a' | 'b';
export type Hit = { kind: 'frame' | AxleId; point: Vec3; normal: Vec3 } | null;

export class Scene3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 10, 40000);
  private orbit: OrbitControls;
  private gizmo: TransformControls;
  private handle = new THREE.Object3D();
  private frame = new THREE.Group();
  private axles: Record<AxleId, THREE.Group> = { front: new THREE.Group(), rear: new THREE.Group() };
  private tyres: Record<AxleId, THREE.Group> = { front: new THREE.Group(), rear: new THREE.Group() };
  private ghosts = new THREE.Group();
  private linkGroup = new THREE.Group();
  private marker = new THREE.Mesh(new THREE.SphereGeometry(16), new THREE.MeshBasicMaterial({ color: 0xffd34d, depthTest: false }));
  private grid = new THREE.GridHelper(6000, 60, 0x474745, 0x2c2c2a);
  private queued = false;
  private dims!: Dims;
  private mats = {
    frame: mat(0x8a949e), front: mat(0x8c7a5e), rear: mat(0x8c7a5e), hub: mat(0x55524c), tyre: mat(0x6b6b68, { transparent: true, opacity: 0.22, depthWrite: false }),
    link: mat(0xd9d7cc), selected: mat(0xffd34d), over: mat(0xd95926), joint: mat(0x2f6fbd), ghost: mat(0x3987e5, { transparent: true, opacity: 0.18, depthWrite: false }),
  };
  onDrag: (world: Vec3) => void = () => {};
  onDragEnd: () => void = () => {};
  onPickJoint: (id: string, end: End | null) => void = () => {};
  onSurface: (hit: Hit) => void = () => {};
  /** Which surface a click may attach to; null outside placing mode. */
  placing: 'frame' | AxleId | null = null;

  constructor(host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.append(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x141413);
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x555047, 2));
    for (const [x, y, z, i] of [[2000, 3000, 5000, 2.2], [-4000, -2500, 1500, 1]]) { const l = new THREE.DirectionalLight(0xffffff, i); l.position.set(x, y, z); this.scene.add(l); }
    this.grid.rotation.x = Math.PI / 2;
    this.marker.visible = false; this.marker.renderOrder = 9;
    this.scene.add(this.grid, this.frame, this.axles.front, this.axles.rear, this.ghosts, this.linkGroup, this.handle, this.marker);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.maxPolarAngle = Math.PI; this.orbit.minDistance = 150; this.orbit.maxDistance = 15000;
    this.orbit.addEventListener('change', () => this.invalidate());
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(0.7);
    this.gizmo.addEventListener('change', () => this.invalidate());
    this.gizmo.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; if (!e.value) this.onDragEnd(); });
    this.gizmo.addEventListener('objectChange', () => this.onDrag(this.handle.position.toArray() as Vec3));
    this.scene.add(this.gizmo.getHelper());
    this.pointer();
    new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.invalidate();
    }).observe(host);
  }

  invalidate() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.renderer.render(this.scene, this.camera); });
  }

  private pointer() {
    const el = this.renderer.domElement, ray = new THREE.Raycaster();
    let down: [number, number] | null = null;
    const cast = (e: PointerEvent, objs: THREE.Object3D[]) => {
      const b = el.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.camera);
      return ray.intersectObjects(objs, true);
    };
    const surface = (e: PointerEvent): Hit => {
      if (!this.placing) return null;
      const h = cast(e, [this.placing === 'frame' ? this.frame : this.axles[this.placing]])[0];
      if (!h?.face) return null;
      return { kind: this.placing, point: h.point.toArray() as Vec3, normal: h.face.normal.clone().transformDirection(h.object.matrixWorld).toArray() as Vec3 };
    };
    el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    el.addEventListener('pointermove', (e) => {
      if (!this.placing || e.buttons) return;
      const h = surface(e);
      this.marker.visible = !!h;
      if (h) this.marker.position.set(...h.point);
      this.invalidate();
    });
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || this.gizmo.dragging) return;
      if (this.placing) { const h = surface(e); if (h) { this.marker.visible = false; this.onSurface(h); } return; }
      if (this.gizmo.object && this.gizmo.axis) return;
      const u = cast(e, [this.linkGroup])[0]?.object.userData;
      if (u?.link) this.onPickJoint(u.link, u.end ?? null);
    });
  }

  setPlacing(p: Scene3D['placing']) {
    this.placing = p; if (!p) this.marker.visible = false;
    this.mats.frame.emissive.setHex(p === 'frame' ? 0x33290a : 0);
    for (const a of AXLES) this.mats[a].emissive.setHex(p === a ? 0x33290a : 0);
    this.renderer.domElement.style.cursor = p ? 'crosshair' : '';
    this.invalidate();
  }

  private static clear(g: THREE.Object3D) {
    g.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    g.clear();
  }
  private static box(b: Box, m: THREE.Material) {
    const x = v3(b.b).sub(v3(b.a)), len = x.length(); x.normalize();
    const y = Z.clone().cross(x).normalize(), z = x.clone().cross(y);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, b.w, b.h), m);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    mesh.position.copy(v3(b.a).add(v3(b.b)).multiplyScalar(0.5));
    return mesh;
  }
  private static rod(a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material, seg = 20) {
    const d = b.clone().sub(a), mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), seg), m);
    mesh.quaternion.setFromUnitVectors(Y, d.normalize());
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    return mesh;
  }

  /** Housing in axle coordinates. */
  private housing(d: Dims, axle: AxleId, ghost: boolean) {
    const a = axleDims(d, axle), g = new THREE.Group(), m = ghost ? this.mats.ghost : this.mats[axle], hub = ghost ? this.mats.ghost : this.mats.hub;
    const p = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), h = a.wms / 2;
    g.add(Scene3D.rod(p(0, -h + 90, 0), p(0, h - 90, 0), a.tube / 2, m));
    const diff = new THREE.Mesh(new THREE.SphereGeometry(a.diffR, 28, 18), m);
    diff.scale.set(1, 0.72, 1); diff.position.y = a.diffY; g.add(diff);
    const s = axle === 'front' ? -1 : 1, t = (a.pinion * Math.PI) / 180, l = a.diffR + 130;
    g.add(Scene3D.rod(p(0, a.diffY, 0), p(s * l * Math.cos(t), a.diffY, l * Math.sin(t)), 55, m));
    for (const side of [1, -1]) {
      if (axle === 'front') { const k = new THREE.Mesh(new THREE.SphereGeometry(a.tube * 0.95, 20, 14), hub); k.position.y = side * (h - 130); g.add(k); }
      g.add(Scene3D.rod(p(0, side * (h - 90), 0), p(0, side * h, 0), 85, hub));
    }
    return g;
  }

  setDims(d: Dims) {
    this.dims = d;
    Scene3D.clear(this.frame);
    for (const b of frameBoxes(d)) this.frame.add(Scene3D.box(b, this.mats.frame));
    for (const axle of AXLES) {
      Scene3D.clear(this.axles[axle]); Scene3D.clear(this.tyres[axle]);
      this.axles[axle].add(...this.housing(d, axle, false).children);
      const h = axleDims(d, axle).wms / 2;
      for (const s of [1, -1]) {
        const t = new THREE.Mesh(new THREE.CylinderGeometry(d.tyreDia / 2, d.tyreDia / 2, d.tyreWidth, 48), this.mats.tyre);
        t.position.y = s * (h + d.tyreWidth * 0.1); this.tyres[axle].add(t);
      }
      this.scene.add(this.tyres[axle]);
    }
    this.grid.position.set(-d.wheelbase / 2, 0, -d.rideFront - d.tyreDia / 2);
    this.invalidate();
  }
  showTyres(on: boolean) { for (const a of AXLES) this.tyres[a].visible = on; this.invalidate(); }

  private static apply(o: THREE.Object3D, p: Pose) { o.position.set(...p.pos); o.rotation.set(p.roll, p.pitch, p.yaw, 'ZYX'); }
  setGhosts(axle: AxleId, poses: Pose[]) {
    Scene3D.clear(this.ghosts);
    for (const p of poses) { const g = this.housing(this.dims, axle, true); Scene3D.apply(g, p); this.ghosts.add(g); }
    this.invalidate();
  }

  setPoses(poses: Record<AxleId, Pose>, links: Link[], selected: string | null, end: End | null) {
    Scene3D.clear(this.linkGroup);
    for (const axle of AXLES) {
      const p = poses[axle];
      Scene3D.apply(this.axles[axle], p); Scene3D.apply(this.tyres[axle], p);
      links.filter((l) => l.axle === axle).forEach((l, i) => {
        const a = v3(l.a), b = v3(toWorld(p, l.b)), sel = l.id === selected, over = (p.joints[i]?.util ?? 0) > 1.000001;
        const rod = Scene3D.rod(a, b, 20, over ? this.mats.over : sel ? this.mats.selected : this.mats.link);
        rod.userData = { link: l.id }; this.linkGroup.add(rod);
        for (const [e, at, ax] of [['a', a, hingeAxis(l.hingeA)], ['b', b, rotate(p, hingeAxis(l.hingeB))]] as [End, THREE.Vector3, Vec3][]) {
          const u = v3(ax).multiplyScalar(38);
          const j = Scene3D.rod(at.clone().sub(u), at.clone().add(u), 32, sel && e === end ? this.mats.selected : this.mats.joint);
          const u2 = u.clone().multiplyScalar(1.6);
          const bolt = Scene3D.rod(at.clone().sub(u2), at.clone().add(u2), 8, this.mats.hub, 10);
          j.userData = bolt.userData = { link: l.id, end: e }; this.linkGroup.add(j, bolt);
        }
        if (sel && end && !this.gizmo.dragging) this.handle.position.copy(end === 'a' ? a : b);
      });
    }
    if (selected && end) { if (this.gizmo.object !== this.handle) this.gizmo.attach(this.handle); } else this.gizmo.detach();
    this.invalidate();
  }

  view(kind: 'iso' | 'side' | 'front' | 'top', focus: AxleId | null) {
    const x = focus === 'front' ? -300 : focus === 'rear' ? -this.dims.wheelbase + 300 : -this.dims.wheelbase / 2;
    const r = (focus ? 2900 : 4700) * Math.max(1, 1.3 / this.camera.aspect), t = new THREE.Vector3(x, 0, -60);
    const dir = { iso: [focus === 'rear' ? -0.7 : 0.7, 0.75, 0.55], side: [0, 1, 0], front: [focus === 'rear' ? -1 : 1, 0, 0.0], top: [-0.001, 0, 1] }[kind];
    this.orbit.target.copy(t);
    this.camera.position.copy(t).add(new THREE.Vector3(...dir).normalize().multiplyScalar(r));
    this.orbit.update(); this.invalidate();
  }
}
