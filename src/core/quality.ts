// Quality tiers. SMOOTH is the integrated-GPU 60 fps floor; dynamic
// resolution moves within [minScale, 1] of the tier's pixel ratio, and the
// auto governor steps tiers down when resolution alone cannot hold 60.

export type TierName = 'ULTRA' | 'HIGH' | 'SMOOTH';
export interface Tier {
  name: TierName;
  maxPixelRatio: number;
  minScale: number;
  shadowMap: number;     // 0 = shadows off
  shadowRadius: number;
  shadowExtent: number;  // half-size of the sun shadow frustum (m)
  post: boolean;         // bloom + SMAA composer
  bloom: number;         // strength
  mirror: boolean;       // garage floor reflection clone
  interior: 'always' | 'cockpit';
  envSize: number;       // PMREM cube size
  anisotropy: number;
}

export const TIERS: Record<TierName, Tier> = {
  ULTRA: { name: 'ULTRA', maxPixelRatio: 2, minScale: 0.7, shadowMap: 4096, shadowRadius: 4, shadowExtent: 34, post: true, bloom: 0.28, mirror: true, interior: 'always', envSize: 256, anisotropy: 8 },
  HIGH: { name: 'HIGH', maxPixelRatio: 1.5, minScale: 0.65, shadowMap: 2048, shadowRadius: 3, shadowExtent: 28, post: true, bloom: 0.22, mirror: true, interior: 'always', envSize: 256, anisotropy: 4 },
  SMOOTH: { name: 'SMOOTH', maxPixelRatio: 1, minScale: 0.6, shadowMap: 1024, shadowRadius: 2, shadowExtent: 22, post: false, bloom: 0, mirror: false, interior: 'cockpit', envSize: 128, anisotropy: 2 },
};
export const TIER_ORDER: TierName[] = ['ULTRA', 'HIGH', 'SMOOTH'];

/** Pick a starting tier from URL (?q=ultra|high|smooth) or a GPU heuristic. */
export function initialTier(renderer: { getContext(): WebGLRenderingContext | WebGL2RenderingContext }): { tier: TierName; locked: boolean } {
  const q = new URLSearchParams(location.search).get('q')?.toUpperCase();
  if (q && q in TIERS) return { tier: q as TierName, locked: true };
  const saved = localStorage.getItem('dk.quality');
  if (saved && saved in TIERS) return { tier: saved as TierName, locked: true };
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  const mobile = matchMedia('(pointer: coarse)').matches;
  const weak = /intel|uhd|iris|mali|adreno [1-5]|powervr|swiftshader|llvmpipe|apple gpu/i.test(gpu) || mobile;
  const strong = /rtx|radeon rx|geforce gtx 1[0-9]{3}|apple m[1-9] (pro|max|ultra)/i.test(gpu);
  return { tier: strong ? 'ULTRA' : weak ? 'SMOOTH' : 'HIGH', locked: false };
}
