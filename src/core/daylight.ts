// Daylight rig for driveable worlds: Preetham sky dome with clouds, a
// PMREM environment baked from that sky (reflections + IBL), a shadow-
// casting sun that follows the car with texel-snapped shadow frustum.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { Tier } from './quality';
import type { SunSetup } from '../world/world';

export class Daylight {
  readonly sky = new Sky();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private extent = 30;
  private texel = 1;

  constructor(private scene: THREE.Scene, private setup: SunSetup) {
    this.sky.scale.setScalar(4000);
    // Preetham output is very hot in HDR; scale it at the source so the
    // backdrop and the env baked from it stay in range under ACES + bloom
    const mat = this.sky.material;
    mat.uniforms.skyIntensity = { value: setup.skyIntensity ?? 0.32 };
    mat.fragmentShader = 'uniform float skyIntensity;\n' + mat.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( texColor * skyIntensity, 1.0 );');
    mat.needsUpdate = true;
    const u = this.sky.material.uniforms;
    // moderate Rayleigh + tight, weak Mie: deep blue zenith and a small sun
    // halo instead of the milky white haze that flooded the chase view
    u.rayleigh.value = 1.15;
    u.mieCoefficient.value = 0.0018 * (setup.turbidity ?? 3) / 2;
    u.mieDirectionalG.value = 0.86;
    u.cloudCoverage.value = 0.32;
    u.cloudDensity.value = 0.45;
    u.cloudElevation.value = 0.55;
    u.sunPosition.value.copy(setup.dir).multiplyScalar(1000);
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(setup.color, setup.intensity);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.025;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(setup.hemiSky ?? 0xa9c4e8, setup.hemiGround ?? 0x6b5a44, setup.hemiIntensity ?? 0.3);
    scene.add(this.hemi);
  }

  /** Bake the sky into a PMREM environment (call after tier change too). */
  bakeEnv(pmrem: THREE.PMREMGenerator, size: number) {
    const u = this.sky.material.uniforms;
    u.showSunDisc.value = 0;
    const envScene = new THREE.Scene();
    this.scene.remove(this.sky);
    envScene.add(this.sky);
    // ground bounce so reflections show warm ground below the horizon
    const ground = new THREE.Mesh(new THREE.CircleGeometry(300, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: this.setup.hemiGround ?? 0x45413b }));
    ground.position.y = -3; envScene.add(ground);
    this.envRT?.dispose();
    this.envRT = pmrem.fromScene(envScene, 0.02, 0.5, 5000, { size });
    envScene.remove(this.sky);
    this.scene.add(this.sky);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = this.setup.envIntensity ?? 0.75;
    u.showSunDisc.value = 1;
    ground.geometry.dispose(); (ground.material as THREE.Material).dispose();
  }

  applyTier(t: Tier) {
    const s = this.sun.shadow;
    this.extent = t.shadowExtent;
    this.sun.castShadow = t.shadowMap > 0;
    if (s.mapSize.x !== t.shadowMap && t.shadowMap > 0) {
      s.mapSize.set(t.shadowMap, t.shadowMap);
      s.map?.dispose(); s.map = null as never;
    }
    s.radius = t.shadowRadius;
    const c = s.camera;
    c.left = c.bottom = -this.extent; c.right = c.top = this.extent;
    c.near = 1; c.far = 260;
    c.updateProjectionMatrix();
    this.texel = (this.extent * 2) / Math.max(1, t.shadowMap);
  }

  /** Keep the shadow frustum centred on the focus point, snapped to texels. */
  follow(focus: THREE.Vector3) {
    const d = this.setup.dir;
    // snap in light space to avoid shimmering
    const fx = Math.round(focus.x / this.texel) * this.texel;
    const fz = Math.round(focus.z / this.texel) * this.texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx + d.x * 120, focus.y + d.y * 120, fz + d.z * 120);
    this.sun.target.updateMatrixWorld();
  }

  dispose() {
    this.envRT?.dispose();
    this.scene.remove(this.sky, this.sun, this.sun.target, this.hemi);
    this.sky.geometry.dispose(); this.sky.material.dispose();
  }
}
