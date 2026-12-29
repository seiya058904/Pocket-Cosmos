/*
 * The renderer, camera, post-processing chain and frame loop for Pocket Cosmos.
 * Frame pacing, adaptive resolution, view insets and context-loss handling are adapted from
 * Tiny Planet's App (src/app/App.ts); see NOTICE.md.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GlobeControls } from '../app/GlobeControls';
import type { AtmosphereSource, BodyView } from '../bodies/BodyView';
import { GLASS_LAYER, PostFX } from '../render/PostFX';
import { qualitySettings, type QualityLevel, type QualitySettings } from '../render/quality';
import { SpaceBackground } from '../render/SpaceBackground';
import { reducedMotion } from '../ui/motion';

/** Anything with per-frame animation that is not a body (pods, particles, orbs, UI anchors…). */
export interface Animated {
  update(time: number, dt: number): void;
}

export const FOV = 35;
/** The observatory's sky and the lensed sky share a single galactic dust lane. */
export const SKY_SEED = 23;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: GlobeControls;
  readonly post: PostFX;
  readonly space: SpaceBackground;
  /** Key light shared by every body and standard material (world space, normalised). */
  readonly sunDir = new THREE.Vector3(0.62, 0.3, 0.72).normalize();
  private readonly skyLight = new THREE.Color(1, 0.95, 0.88);
  readonly sunColor = new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(2.4);
  readonly keyLight: THREE.DirectionalLight;
  readonly fillLight: THREE.HemisphereLight;
  /** Shared time uniform (seconds) for background and effects. */
  readonly timeUniform = { value: 0 };
  readonly bodies = new Set<BodyView>();
  private readonly museumBodies = new Set<BodyView>();
  private readonly compilingBodies = new Set<BodyView>();
  private readonly linkedPrograms = new WeakSet<WebGLProgram>();
  private parallelCompile: { COMPLETION_STATUS_KHR: number } | null = null;
  private readonly pendingDisposals: BodyView[] = [];
  private readonly pendingProbeDisposals: Array<{ framesLeft: number; dispose: () => void }> = [];
  private targetQuality: QualityLevel;
  private qualityRequestId = 0;
  readonly animated = new Set<Animated>();
  /** The body that casts sun shadows and is framed by the free camera. */
  hero: BodyView | null = null;
  /** When false, the stage leaves the camera alone (a director drives it). */
  freeCamera = true;
  /** When true (inspecting spherical worlds), zooming close tilts gently toward the planetary horizon. */
  closeUpHorizonTilt = false;
  tourTilt?: number;
  quality: QualitySettings;
  /** Called after updates and before rendering each frame. */
  onBeforeRender: ((time: number, dt: number) => void) | null = null;
  private horizonTilt = 0;

  private readonly container: HTMLElement;
  private pixelRatio = 1;
  private maxPixelRatio = 2;
  private readonly timer = new THREE.Timer();
  private time = 0;
  private frameTimes: number[] = [];
  private lastAdapt = 0;
  private viewW = 1;
  private viewH = 1;
  private insets = { right: 0, bottom: 0 };
  private targetInsets = { right: 0, bottom: 0 };
  private paused = document.hidden;
  private contextLost = false;
  private disposed = false;
  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private warmTarget: THREE.WebGLRenderTarget | null = null;
  private warmQueue: Promise<void> = Promise.resolve();
  private readonly warmCamera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 3000);
  private readonly warmKeyLight = new THREE.DirectionalLight(0xfff3e6, 2.6);
  private readonly warmFillLight = new THREE.HemisphereLight(0x8fa6ff, 0x120e18, 0.35);
  private glassVisible = false;
  private readonly atmospheres: AtmosphereSource[] = [];
  private resizeObserver: ResizeObserver | null = null;
  /** Set to render frames on demand only (tests / screenshots). */
  manualFrames = false;
  resolutionLocked = false;

  constructor(container: HTMLElement, level: QualityLevel) {
    this.container = container;
    this.quality = qualitySettings(level);
    this.targetQuality = level;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.parallelCompile = this.renderer.getContext().getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.classList.add('stage-canvas');
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 3000);
    this.camera.position.set(0, 1.4, 6.2);
    this.camera.layers.enable(GLASS_LAYER);

    this.controls = new GlobeControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.9;
    this.controls.minDistance = 1.35;
    this.controls.maxDistance = 30;

    // Standard materials (pods, stands, glass) get the same key light as the planet shaders.
    this.keyLight = new THREE.DirectionalLight(0xfff3e6, 2.6);
    this.keyLight.position.copy(this.sunDir).multiplyScalar(50);
    this.fillLight = new THREE.HemisphereLight(0x8fa6ff, 0x120e18, 0.35);
    this.scene.add(this.keyLight, this.fillLight);
    this.scene.environmentIntensity = 0.35;
    this.bakeEnvironment();

    this.space = new SpaceBackground(this.timeUniform);
    this.scene.add(this.space.group);

    this.post = new PostFX(this.renderer, { dir: this.sunDir, color: this.sunColor }, this.quality);
    this.post.setLook(0.55, 3.4);
    this.space.build(this.renderer, this.scene, SKY_SEED);
    this.space.setSun(this.sunDir, this.skyLight, 1.2);

    window.addEventListener('resize', this.onResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (container.clientWidth !== this.viewW || container.clientHeight !== this.viewH) this.onResize();
      });
      this.resizeObserver.observe(container);
    }
    document.addEventListener('visibilitychange', this.onVisibility);
    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.onResize();
  }

  private bakeEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    try {
      const target = pmrem.fromScene(room, 0.04);
      this.environmentTarget?.dispose();
      this.environmentTarget = target;
      this.scene.environment = target.texture;
    } finally {
      room.dispose();
      pmrem.dispose();
    }
  }

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    // A link started on the old context can settle after restoration.
    ++this.qualityRequestId;
    this.frameTimes.length = 0;
    this.scene.environment = null;
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.warmTarget?.dispose();
    this.warmTarget = null;
    this.post.releaseForContextLoss();
    this.space.releaseForContextLoss(this.scene);
  };

  private readonly onContextRestored = () => {
    // Three has rebuilt its GPU state. Render target pixels still need to be baked again.
    this.parallelCompile = this.renderer.getContext().getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    this.bakeEnvironment();
    this.space.restore(this.renderer, this.scene);
    this.applyQualityNow(this.targetQuality);
    this.timer.reset();
    this.contextLost = false;
  };

  get elapsed(): number {
    return this.time;
  }

  get viewport(): { width: number; height: number } {
    return { width: this.viewW, height: this.viewH };
  }

  start(): void {
    this.timer.connect(document);
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  addBody(body: BodyView, hero = false, museum = false): void {
    this.bodies.add(body);
    if (museum) this.museumBodies.add(body);
    body.setSunDirection(this.sunDir);
    if (!body.root.parent) this.scene.add(body.root);
    if (hero) this.hero = body;
  }

  removeBody(body: BodyView, dispose = true): void {
    this.bodies.delete(body);
    this.museumBodies.delete(body);
    if (this.hero === body) this.hero = null;
    body.root.removeFromParent();
    if (dispose) {
      if (this.manualFrames) {
        this.compilingBodies.delete(body);
        this.settleShaderLinks(true);
        body.dispose();
        return;
      }
      const allSettled = this.settleShaderLinks(false);
      if (this.compilingBodies.has(body) || !allSettled) {
        // Defer disposal while any async compile is in flight so ANGLE never deletes a mid-link program
        // and the main thread never stalls on LINK_STATUS.
        if (!this.pendingDisposals.includes(body)) this.pendingDisposals.push(body);
        return;
      }
      body.dispose();
    }
  }

  private settleShaderLinks(force = false): boolean {
    const gl = this.renderer.getContext();
    if (gl.isContextLost()) return true;
    const ext = this.parallelCompile;
    let allSettled = true;
    // ANGLE may still query a recently linked program when its last material is freed.
    // Resolve completed native links once while handles are valid, without blocking on in-flight async compiles.
    for (const entry of this.renderer.info.programs ?? []) {
      const program = entry.program;
      if (!(program instanceof WebGLProgram) || this.linkedPrograms.has(program)) continue;
      if (!gl.isProgram(program)) continue;
      if (!force && ext && !gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR)) {
        allSettled = false;
        continue;
      }
      gl.getProgramParameter(program, gl.LINK_STATUS);
      this.linkedPrograms.add(program);
    }
    return allSettled;
  }

  /**
   * Compile the shader programs of `objects` off screen (in a scratch scene, against the HDR
   * scene target and this stage's lights), so their first visible frame doesn't stall on a
   * synchronous compile. Each object goes back to its parent (or stays detached) and keeps its
   * visibility; bodies are kept out of the atmosphere list meanwhile.
   */
  async precompile(objects: readonly THREE.Object3D[], bodies: readonly BodyView[] = [], upload = false, pace = false): Promise<void> {
    if (this.contextLost || this.disposed) return;
    const scratch = new THREE.Scene();
    const restore = objects.map((o) => ({ o, parent: o.parent, visible: o.visible }));
    const before = this.quality.level;
    const listed = new Set<BodyView>();
    for (const b of bodies) {
      if (this.bodies.delete(b)) listed.add(b);
      this.compilingBodies.add(b);
    }
    for (const o of objects) {
      scratch.add(o);
      o.visible = true;
    }
    try {
      // Program parameters are fixed synchronously inside the call, against the current target.
      const r = this.renderer;
      const prev = r.getRenderTarget();
      let done: Promise<unknown>;
      try {
        // The first terrestrial shadow map enables full shadow sampling. Prepare it while the
        // body is offscreen so the same programs are ready at ignition.
        for (const b of bodies) b.prerender?.(r, scratch);
        r.setRenderTarget(this.post.sceneTarget);
        done = r.compileAsync(scratch, this.camera, this.scene);
      } finally {
        r.setRenderTarget(prev);
      }
      await done;
      for (const b of bodies) b.markCompiled?.();
      if (upload && !this.contextLost && !this.disposed) {
        // Compile alone leaves Three's onFirstUse() shader diagnostics/uniform lookups and
        // geometry/texture uploads until the first visible draw. Warm them offscreen in a 1x1
        // half-float target (matching sceneTarget's program cache key) without full-res fill cost.
        await this.warmUpload(scratch, bodies, pace);
      }
    } finally {
      for (const { o, parent, visible } of restore) {
        // Removed meanwhile (e.g. its body was disposed): leave it detached.
        if (o.parent !== scratch) continue;
        o.visible = visible;
        if (parent && !this.disposed) parent.add(o);
        else o.removeFromParent();
      }
      for (const b of bodies) {
        this.compilingBodies.delete(b);
        if (!listed.has(b) || this.disposed || !b.root.parent) continue;
        this.bodies.add(b);
        // A setting may have settled while this body was outside the live scene.
        if (this.quality.level !== before && !this.museumBodies.has(b)) b.setQuality(this.quality.level);
      }
    }
  }

  /** Trigger onFirstUse() + GPU buffer/texture uploads into a 1x1 HDR target, time-sliced when live. */
  private warmUpload(scratch: THREE.Scene, bodies: readonly BodyView[], pace: boolean): Promise<void> {
    // Serialize uploads so concurrent museum loads never steal warmKeyLight/warmFillLight
    // from another scratch scene or stack above the per-frame slice budget.
    const run = this.warmQueue.then(() => this.runWarmUpload(scratch, bodies, pace));
    this.warmQueue = run.catch(() => {});
    return run;
  }

  private async runWarmUpload(scratch: THREE.Scene, bodies: readonly BodyView[], pace: boolean): Promise<void> {
    if (this.disposed || this.contextLost) return;
    const r = this.renderer;
    this.warmTarget ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false });
    this.warmCamera.position.set(0, 0, 5);
    this.warmCamera.lookAt(0, 0, 0);
    this.warmCamera.layers.set(0);
    this.warmCamera.updateMatrixWorld();
    scratch.environment = this.scene.environment;
    scratch.environmentIntensity = this.scene.environmentIntensity;
    scratch.environmentRotation.copy(this.scene.environmentRotation);
    this.warmKeyLight.position.copy(this.keyLight.position);
    scratch.add(this.warmKeyLight, this.warmFillLight);

    const drawables: Array<{ obj: THREE.Object3D; culled: boolean }> = [];
    const walk = (node: THREE.Object3D): void => {
      if (!node.visible) return;
      if ((node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line) && node.layers.isEnabled(0)) {
        drawables.push({ obj: node, culled: node.frustumCulled });
      }
      for (const child of node.children) walk(child);
    };
    for (const child of scratch.children) {
      if (child !== this.warmKeyLight && child !== this.warmFillLight) walk(child);
    }
    if (!drawables.length) {
      scratch.remove(this.warmKeyLight, this.warmFillLight);
      return;
    }

    const slice = pace && !this.manualFrames && typeof requestAnimationFrame === 'function';
    const nextFrame = () => new Promise<void>((resolve) => {
      if (document.hidden) {
        window.setTimeout(resolve, 0);
        return;
      }
      const cap = window.setTimeout(resolve, 34);
      requestAnimationFrame(() => {
        window.clearTimeout(cap);
        resolve();
      });
    });

    try {
      if (!slice) {
        for (const d of drawables) d.obj.frustumCulled = false;
        const target = r.getRenderTarget();
        try {
          r.setRenderTarget(this.warmTarget);
          r.render(scratch, this.warmCamera);
        } finally {
          r.setRenderTarget(target);
        }
        return;
      }
      for (const d of drawables) {
        d.obj.visible = false;
        d.obj.frustumCulled = false;
      }
      let sliceStart = performance.now();
      for (let i = 0; i < drawables.length; i++) {
        if (this.disposed || this.contextLost) break;
        if (bodies.length && bodies.every((b) => this.pendingDisposals.includes(b))) break;
        const d = drawables[i];
        d.obj.visible = true;
        const target = r.getRenderTarget();
        try {
          r.setRenderTarget(this.warmTarget);
          r.render(scratch, this.warmCamera);
        } finally {
          r.setRenderTarget(target);
          d.obj.visible = false;
        }
        if (i + 1 < drawables.length && performance.now() - sliceStart >= 2.0) {
          await nextFrame();
          sliceStart = performance.now();
        }
      }
    } finally {
      for (const d of drawables) {
        d.obj.visible = true;
        d.obj.frustumCulled = d.culled;
      }
      scratch.remove(this.warmKeyLight, this.warmFillLight);
    }
  }

  /** Point the key light somewhere else (all bodies and standard materials follow). */
  setSunDirection(dir: THREE.Vector3): void {
    this.sunDir.copy(dir).normalize();
    this.keyLight.position.copy(this.sunDir).multiplyScalar(50);
    this.space.setSun(this.sunDir, this.skyLight, 1.2);
    for (const b of this.bodies) b.setSunDirection(this.sunDir);
  }

  /** Mark whether glass objects are on screen this frame (skips the glass pass otherwise). */
  setGlassVisible(visible: boolean): void {
    this.glassVisible = visible;
  }

  setQuality(level: QualityLevel): void {
    if (this.disposed) return;
    if (level === this.targetQuality) return;
    this.targetQuality = level;
    const reqId = ++this.qualityRequestId;
    // Returning to the live tier cancels a pending change with no new probes.
    if (level === this.quality.level || this.contextLost) return;
    if (this.manualFrames) {
      this.applyQualityNow(level);
      return;
    }
    void this.transitionQualityAsync(level, reqId);
  }

  private async transitionQualityAsync(level: QualityLevel, reqId: number): Promise<void> {
    const nextQ = qualitySettings(level);
    const probes: Array<{ objects: THREE.Object3D[]; dispose: () => void }> = [];
    for (const b of this.bodies) {
      if (this.museumBodies.has(b)) continue;
      const p = b.qualityProbeObjects?.(level);
      if (p) probes.push(p);
    }
    const disposeAll = () => {
      for (const p of probes) p.dispose();
    };
    // Both promises must settle before the temporary scene is released.
    // A failed precompile can still fall back to a synchronous first draw.
    await Promise.allSettled([
      this.post.preparePasses(nextQ),
      ...(probes.length ? [this.precompile(probes.flatMap((p) => p.objects))] : []),
    ]);
    if (reqId !== this.qualityRequestId || this.disposed || this.contextLost) {
      if (this.disposed || this.contextLost || this.settleShaderLinks(false)) disposeAll();
      else if (probes.length) this.pendingProbeDisposals.push({ framesLeft: 0, dispose: disposeAll });
      return;
    }
    this.applyQualityNow(level);
    // Keep probe materials alive for 2 rendered frames so live materials acquire the warm cached WebGLPrograms first.
    if (probes.length) this.pendingProbeDisposals.push({ framesLeft: 2, dispose: disposeAll });
  }

  private applyQualityNow(level: QualityLevel): void {
    if (level === this.quality.level) return;
    this.quality = qualitySettings(level);
    this.post.setQuality(this.quality);
    for (const b of this.bodies) if (!this.museumBodies.has(b)) b.setQuality(level);
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.pixelRatio = this.maxPixelRatio;
    this.onResize();
  }

  /** Render one frame immediately (tests, thumbnails). */
  renderOnce(dt = 0): void {
    if (this.disposed || this.contextLost) return;
    this.animateInsets(dt);
    this.step(dt);
  }

  private frame(timestamp: number): void {
    if (this.disposed || this.paused || this.contextLost) return;
    this.timer.update(timestamp);
    const dt = Math.min(this.timer.getDelta(), 0.1);
    if (this.manualFrames) return;
    this.animateInsets(dt);
    this.step(dt);
    this.adaptResolution(dt);
  }

  private step(dt: number): void {
    this.time += dt;
    const time = this.time;
    this.timeUniform.value = time;
    for (const a of this.animated) a.update(time, dt);
    if (this.freeCamera) {
      if (this.tourTilt !== undefined) {
        this.horizonTilt += (this.tourTilt - this.horizonTilt) * (reducedMotion() ? 1 : 1 - Math.exp(-dt * 12));
      } else if (this.closeUpHorizonTilt) {
        const dist = this.camera.position.distanceTo(this.controls.target);
        const r = Math.max(1, this.controls.subjectRadius);
        const nearD = Math.max(r * 1.16, this.controls.minDistance);
        const farD = Math.max(nearD + 0.6, r * 2.25);
        const raw = THREE.MathUtils.clamp((farD - dist) / (farD - nearD), 0, 1);
        const t = raw * raw * (3 - 2 * raw);
        this.controls.rotateSpeed = 1 - 0.32 * t;
        const wantTilt = t * (reducedMotion() ? 0.22 : 0.52);
        this.horizonTilt += (wantTilt - this.horizonTilt) * (1 - Math.exp(-dt * 9));
      } else {
        this.controls.rotateSpeed = 1;
        this.horizonTilt *= Math.exp(-dt * 12);
      }
      this.controls.update(dt);
      if (this.horizonTilt > 1e-4) this.camera.rotateX(this.horizonTilt);
    } else {
      this.horizonTilt = 0;
      this.tourTilt = undefined;
      this.controls.rotateSpeed = 1;
    }
    this.camera.updateMatrixWorld();
    for (const b of this.bodies) if (shownInScene(b.root)) b.update(time, dt, this.camera);
    this.onBeforeRender?.(time, dt);
    if (this.hero && this.bodies.has(this.hero) && shownInScene(this.hero.root)) this.hero.prerender?.(this.renderer, this.scene);
    this.atmospheres.length = 0;
    let daylight = 0;
    for (const b of this.bodies) {
      // A body hidden through a parent (a detached museum slot, the museum ring while away) must
      // not leave a ghost atmosphere behind.
      if (!shownInScene(b.root)) continue;
      const a = b.atmosphere();
      if (!a) continue;
      this.atmospheres.push(a);
      // Adapt the sky exposure only inside the lit part of an atmosphere.
      // Distance uses world coordinates, including scaled museum specimens.
      const eye = this.camera.position;
      const radius = eye.distanceTo(a.center);
      if (radius < a.outer && radius > 0 && a.outer > a.inner) {
        const light = a.sunDir ?? this.sunDir;
        const mu = (eye.dot(light) - a.center.dot(light)) / radius;
        const haze = 1 - THREE.MathUtils.smoothstep(radius, a.inner, a.outer);
        daylight = Math.max(daylight, haze * THREE.MathUtils.smoothstep(mu, -0.13, 0.3) * a.intensity);
      }
    }
    this.space.setVisibility(this.scene, Math.exp(-4.6 * daylight));
    this.post.render(this.scene, this.camera, this.atmospheres, this.glassVisible);
    this.flushDeferredDisposals();
  }

  private flushDeferredDisposals(): void {
    if (!this.pendingDisposals.length && !this.pendingProbeDisposals.length) return;
    const allSettled = this.settleShaderLinks(false);
    if (this.pendingDisposals.length && allSettled) {
      let write = 0;
      for (let i = 0; i < this.pendingDisposals.length; i++) {
        const b = this.pendingDisposals[i];
        if (this.compilingBodies.has(b)) {
          this.pendingDisposals[write++] = b;
        } else {
          b.dispose();
        }
      }
      this.pendingDisposals.length = write;
    }
    if (this.pendingProbeDisposals.length) {
      let write = 0;
      for (let i = 0; i < this.pendingProbeDisposals.length; i++) {
        const p = this.pendingProbeDisposals[i];
        if (p.framesLeft > 0) p.framesLeft--;
        if (p.framesLeft <= 0 && allSettled) {
          p.dispose();
        } else {
          this.pendingProbeDisposals[write++] = p;
        }
      }
      this.pendingProbeDisposals.length = write;
    }
  }

  /** Reserve screen space (px) covered by UI so the subject stays centred in the visible area. */
  setViewInsets(right: number, bottom: number): void {
    this.targetInsets = { right: Math.max(0, right), bottom: Math.max(0, bottom) };
  }

  private animateInsets(dt: number): void {
    const t = this.targetInsets;
    const c = this.insets;
    if (Math.abs(t.right - c.right) < 0.5 && Math.abs(t.bottom - c.bottom) < 0.5) {
      if (c.right !== t.right || c.bottom !== t.bottom) {
        this.insets = { ...t };
        this.applyView();
      }
      return;
    }
    const k = 1 - Math.exp(-dt * 9);
    c.right += (t.right - c.right) * k;
    c.bottom += (t.bottom - c.bottom) * k;
    this.applyView();
  }

  /** Base vertical field of view (degrees); the view offset for insets is derived from it. */
  fov = FOV;

  /** Flight owns the lens. Compose UI framing with it until the margins have settled. */
  applyFlightInsets(fov: number): void {
    if (this.insets.right || this.insets.bottom) this.applyView(fov);
  }

  applyView(fov = this.fov): void {
    const W = this.viewW;
    const H = this.viewH;
    const r = Math.min(this.insets.right, W * 0.6);
    const b = Math.min(this.insets.bottom, H * 0.7);
    const tanHalf = Math.tan((fov * Math.PI) / 360);
    this.camera.fov = (Math.atan(tanHalf * ((H + b) / H)) * 360) / Math.PI;
    this.camera.aspect = (W + r) / (H + b);
    if (r > 0 || b > 0) this.camera.setViewOffset(W + r, H + b, r, b, W, H);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** Camera distance that frames a sphere of `radius` with some margin in the visible area. */
  fitDistance(radius: number, fill = 0.72): number {
    const tanHalf = Math.tan((this.fov * Math.PI) / 360);
    const visH = Math.max(0.25, (this.viewH - Math.min(this.targetInsets.bottom, this.viewH * 0.7)) / this.viewH);
    const visW = Math.max(0.25, (this.viewW - Math.min(this.targetInsets.right, this.viewW * 0.6)) / this.viewH);
    return Math.max(radius / (tanHalf * visH * fill), radius / (tanHalf * visW * Math.min(fill * 1.17, 0.95)));
  }

  private readonly onVisibility = () => {
    this.paused = document.hidden;
    if (!this.paused) this.timer.reset();
  };

  private readonly onResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    this.pixelRatio = Math.min(this.pixelRatio, this.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.viewW = w;
    this.viewH = h;
    this.post.setSize(w * this.pixelRatio, h * this.pixelRatio);
    this.space.setPixelRatio(this.pixelRatio);
    this.applyView();
  };

  /** Lower the render resolution if the device can't keep up (and raise it again if it can). */
  private adaptResolution(dt: number): void {
    if (this.resolutionLocked) {
      this.frameTimes.length = 0;
      return;
    }
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const now = performance.now();
    if (now - this.lastAdapt < 2500) return;
    let next = this.pixelRatio;
    // Thresholds tolerate 30 Hz display caps (e.g. iOS Low Power Mode) without degrading resolution.
    if (avg > 1 / 28 && this.pixelRatio > 0.75) next = Math.max(0.75, this.pixelRatio - 0.25);
    else if (avg < 1 / 55 && this.pixelRatio < this.maxPixelRatio) next = Math.min(this.maxPixelRatio, this.pixelRatio + 0.25);
    if (next !== this.pixelRatio) {
      this.pixelRatio = next;
      this.lastAdapt = now;
      this.onResize();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.timer.dispose();
    window.removeEventListener('resize', this.onResize);
    this.resizeObserver?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.scene.environment = null;
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.warmTarget?.dispose();
    this.warmTarget = null;
    this.settleShaderLinks(true);
    for (const p of this.pendingProbeDisposals) p.dispose();
    this.pendingProbeDisposals.length = 0;
    for (const b of this.pendingDisposals) b.dispose();
    this.pendingDisposals.length = 0;
    for (const b of this.bodies) b.dispose();
    for (const b of this.compilingBodies) b.dispose();
    this.bodies.clear();
    this.museumBodies.clear();
    this.compilingBodies.clear();
    this.space.dispose();
    this.post.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}

/** True if the object and all of its ancestors are visible. */
function shownInScene(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}
