// Render core: one WebGLRenderer for every stage (garage, drive), ACES
// tone mapping, optional bloom + SMAA composer, quality tiers and a
// frame-time driven dynamic-resolution governor.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TIERS, TIER_ORDER, initialTier, type Tier, type TierName } from './quality';

const params = new URLSearchParams(location.search);

export class RenderCore {
  readonly renderer: THREE.WebGLRenderer;
  readonly pmrem: THREE.PMREMGenerator;
  tier: Tier;
  tierLocked: boolean;
  /** Dynamic-resolution scale within [tier.minScale, 1]. */
  scale = 1;
  fps = 60;
  private fixedPR: number | null = params.has('pr') ? Math.max(0.25, +params.get('pr')!) : null;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private scene: THREE.Scene = new THREE.Scene();
  private camera: THREE.Camera = new THREE.PerspectiveCamera();
  private listeners: ((t: Tier) => void)[] = [];
  // governor state
  private acc = 0; private frames = 0; private slowWindows = 0; private fastWindows = 0;
  private ceiling = 1; private ceilingUntil = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.info.autoReset = false; // composer issues several renders per frame
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const init = initialTier(this.renderer);
    this.tier = TIERS[init.tier];
    this.tierLocked = init.locked || this.fixedPR !== null;
    this.buildPost();
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  onTier(fn: (t: Tier) => void) { this.listeners.push(fn); fn(this.tier); }

  setTier(name: TierName, lock = true) {
    if (this.tier.name === name) return;
    this.tier = TIERS[name];
    if (lock) { this.tierLocked = true; localStorage.setItem('dk.quality', name); }
    this.scale = 1; this.ceiling = 1;
    this.buildPost();
    this.resize();
    this.listeners.forEach(f => f(this.tier));
  }

  cycleTier() {
    const i = TIER_ORDER.indexOf(this.tier.name);
    this.setTier(TIER_ORDER[(i + 1) % TIER_ORDER.length]);
  }

  setView(scene: THREE.Scene, camera: THREE.Camera) {
    this.scene = scene; this.camera = camera;
    if (this.renderPass) { this.renderPass.scene = scene; this.renderPass.camera = camera; }
  }

  get pixelRatio() {
    return this.fixedPR ?? Math.min(devicePixelRatio, this.tier.maxPixelRatio) * this.scale;
  }

  private buildPost() {
    this.composer?.dispose();
    this.composer = null; this.renderPass = null; this.bloom = null;
    if (!this.tier.post) return;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    const c = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    c.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), this.tier.bloom, 0.35, 1.6);
    c.addPass(this.bloom);
    c.addPass(new SMAAPass());
    c.addPass(new OutputPass());
    this.composer = c;
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    if (this.composer) { this.composer.setPixelRatio(this.pixelRatio); this.composer.setSize(w, h); }
    const cam = this.camera as THREE.PerspectiveCamera;
    if (cam.isPerspectiveCamera) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  }

  /** Render the current view; dt is the real frame time in seconds. */
  render(dt: number) {
    this.renderer.info.reset();
    const cam = this.camera as THREE.PerspectiveCamera;
    const aspect = innerWidth / innerHeight;
    if (cam.isPerspectiveCamera && Math.abs(cam.aspect - aspect) > 1e-3) { cam.aspect = aspect; cam.updateProjectionMatrix(); }
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.govern(dt);
  }

  /** Dynamic resolution + automatic tier fallback. */
  private govern(dt: number) {
    if (dt <= 0 || dt > 0.5) return;
    this.acc += dt; this.frames++;
    if (this.acc < 1) return;
    const ms = (this.acc / this.frames) * 1000;
    this.fps = Math.round(this.frames / this.acc);
    this.acc = 0; this.frames = 0;
    if (this.fixedPR !== null) return;
    const now = performance.now();
    if (now > this.ceilingUntil) this.ceiling = 1;
    let next = this.scale;
    if (ms > 18.6) {
      this.fastWindows = 0;
      if (this.scale > this.tier.minScale + 1e-3) {
        next = Math.max(this.tier.minScale, this.scale - (ms > 28 ? 0.15 : 0.08));
        this.ceiling = this.scale; this.ceilingUntil = now + 12000;
      } else if (!this.tierLocked && ++this.slowWindows >= 2) {
        const i = TIER_ORDER.indexOf(this.tier.name);
        if (i < TIER_ORDER.length - 1) { this.setTier(TIER_ORDER[i + 1], false); this.slowWindows = 0; }
        return;
      }
    } else {
      this.slowWindows = 0;
      if (ms < 17.4 && ++this.fastWindows >= 3) {
        next = Math.min(1, this.ceiling - 0.02, this.scale + 0.05);
        if (next < this.scale) next = this.scale;
        this.fastWindows = 0;
      }
    }
    if (Math.abs(next - this.scale) > 0.01) { this.scale = next; this.resize(); }
  }
}
