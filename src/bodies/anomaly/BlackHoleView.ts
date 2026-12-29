import * as THREE from 'three';
import type { QualityLevel } from '../../render/quality';
import type { AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { COMMON_GLSL } from './glsl';
import { acquireNoise3D, releaseNoise3D } from '../../render/noise3d';
import type { BlackHoleParams } from './params';
import { band, ease, smooth } from './reveal';

/*
 * A black hole rendered by integrating bent light rays through a bounding sphere: Schwarzschild
 * photon paths (x'' = -1.5 rs h² x / r⁵, tapered to zero at the sphere so the lensed sky meets
 * the real one seamlessly), a thin accretion disc intersected procedurally at every crossing of
 * its plane (so the far side arches over and under the shadow and higher-order images hug the
 * photon ring), Doppler beaming and gravitational redshift, an analytic corona and jets, an
 * optional lensed companion star, a background galaxy mapped through the point-lens equation into
 * an Einstein ring, and the stage's sky (nebula cube map + procedural stars) for escaping rays.
 */

const VERT = /* glsl */ `
uniform float uHull;
varying vec3 vLocal;
void main() {
  vLocal = position * uHull;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.0);
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uCamLocal;
uniform mat3 uToWorld;
uniform mat4 uMVP;
uniform float uFootprint;
uniform float uRb;
uniform float uRm;
uniform float uRs;
uniform float uDiscIn;
uniform float uDiscOut;
uniform float uTime;
uniform float uKIn;
uniform float uKOut;
uniform vec3 uTint;
uniform float uBright;
uniform float uThick;
uniform float uTurb;
uniform float uArms;
uniform float uBeaming;
uniform float uSpin;
uniform vec3 uNoiseOff;
uniform float uDust;
uniform float uDustR;
uniform float uDustSpin;
uniform float uEmber;
uniform float uEmberR;
uniform float uIgnite;
uniform float uRingGlow;
uniform float uLensW;
uniform float uAlpha;
uniform float uJets;
uniform float uJetLen;
uniform vec3 uJetColor;
uniform vec4 uComp;
uniform vec3 uCompColor;
uniform vec4 uGalaxy;
uniform vec3 uGalaxyColor;
uniform vec3 uGalaxyU;
uniform vec3 uGalaxyV;
uniform float uQuasar;
uniform vec3 uWormA;
uniform vec3 uWormB;
uniform mat3 uWormRot;
uniform samplerCube uSky;
uniform float uSkyIntensity;
varying vec3 vLocal;

const float LAYER_T = 9.0;

// Turbulent gas, sheared by Keplerian rotation: two layers that wind up and cross-fade, so the
// streaks never over-wind. Features are long along the orbit and fine across it.
float discGas(float ang, float x, float lr, float dk) {
  float omega = 0.5 * pow(max(x, 0.75), -1.5);
  float n = 0.0;
  for (int j = 0; j < 2; j++) {
    float ph = fract(uTime / LAYER_T + float(j) * 0.5);
    float w = 1.0 - abs(2.0 * ph - 1.0);
    float a = ang - omega * (ph * LAYER_T) + float(j) * 2.1;
    vec3 q = vec3(cos(a) * 0.3, sin(a) * 0.3, lr * 1.5) + uNoiseOff + float(j) * vec3(0.37, 0.11, 0.53);
    float s = 0.62 * tnoise(q) + 0.38 * tnoise(q * vec3(2.2, 2.2, 3.8) + 0.29);
#if DETAIL
    // Close-ups: fine sheared magnetorotational plasma streaks, faded smoothly before aliasing.
    if (dk > 0.01) s += dk * 0.48 * (tnoise(q * vec3(8.5, 8.5, 16.0) + 0.61) - 0.5);
#endif
    n += w * s;
  }
  return n;
}

#if STYLE == 3
// Magnetically arrested flow: gas threads along tightly wound field lines into thin bright
// filaments, with knots where they reconnect.
float filaments(float ang, float x, float lr, float px) {
  float omega = 0.5 * pow(max(x, 0.75), -1.5);
  // A rigid winding with a bounded shear corrugation stays resolved at
  // arbitrary session times. The orbital phase is periodic in angle.
  float a = ang - 0.18*uTime - 1.21*omega*sin(uTime*0.27 + 3.*lr);
  float warp = tnoise(vec3(cos(a) * 0.25, sin(a) * 0.25, lr * 1.2) + uNoiseOff) - 0.5;
  float ph = 10.0 * a + 13.0 * lr + warp * 5.0;
  float ridge = pow(1.0 - abs(sin(ph)), 10.0);
  float ridge2 = pow(1.0 - abs(sin(ph * 0.5 + 1.3 + warp * 3.0)), 4.0);
  float knot = smoothstep(0.62, 0.8, tnoise(vec3(cos(a) * 0.6, sin(a) * 0.6, lr * 3.0) + uNoiseOff.yzx));
  float resolved = 1.0 - smoothstep(0.016, 0.055, px / max(x, 0.75));
  return mix(0.67, 0.19 + 1.12 * ridge * (0.55 + 0.8 * knot) + 0.3 * ridge2, resolved);
}
#endif

// One crossing of the disc plane: premultiplied colour and opacity.
vec4 discSample(vec3 pc, float rc, vec3 dir, float impact) {
  vec4 outc = vec4(0.0);
  if (rc < 1e-5) return outc;
  float ang = atan(pc.z, pc.x) * uSpin;
  // --- the stardust disc of the formation, spiralling inwards ---
  if (uDust > 0.001) {
    float xr = rc / uDustR;
    if (xr < 1.15 && xr > 0.04) {
      float arm = 0.5 + 0.5 * cos(3.0 * (ang + 3.0 * log(xr)) - uDustSpin);
      float spark = tnoise(vec3(pc.xz * 2.3, 0.37) + uNoiseOff);
      float grain = tnoise(vec3(pc.xz * 7.0, 0.71) + uNoiseOff);
      float fall = (1.0 - smoothstep(0.6, 1.15, xr)) * smoothstep(0.04, 0.2, xr);
      float d = fall * (0.2 + 0.8 * arm * arm) * (0.4 + 1.2 * smoothstep(0.5, 0.75, spark)) * (0.55 + 0.9 * grain);
      vec3 dc = mix(vec3(0.55, 0.66, 1.0), vec3(1.0, 0.84, 0.62), smoothstep(0.4, 0.8, grain));
      float a = clamp(d * 0.45 * uDust, 0.0, 0.8);
      outc += vec4(dc * a * (0.9 + 4.0 * smoothstep(0.74, 0.9, grain) * arm), a);
    }
  }
  if (uIgnite <= 0.001 || rc > uDiscOut) return outc;

  float x = rc / uDiscIn;
  float xo = uDiscOut / uDiscIn;
  // A grazing beam covers a longer strip of gas. Band-limit fine radial
  // lanes there and in the tiny higher-order images above the shadow.
  float stretch = inversesqrt(max(0.058,abs(dir.y)));
  // The image of a far-side strip is radially compressed as it wraps
  // around the critical curve. The same impact on the near side still
  // resolves the foreground gas. Estimate the footprint per crossing.
  vec3 beam = pc - uCamLocal;
  float behind = smoothstep(-.52,.35,dot(pc,beam)/max(rc*length(beam),1.e-6));
  float spread = rc / max(.11*rc, 1.38*abs(impact - 2.598076*uRs));
  float grazing = 1. - smoothstep(.06,.23,abs(dir.y));
  float px = length(beam) * uFootprint * stretch * (1. + .54*grazing + max(0.,spread-1.)*behind);
  float dk = 0.0;
#if DETAIL
  dk = 1.0 - smoothstep(0.006, 0.016, px);
#endif
  // The ignition front sweeps from the inner edge outwards.
  float front = mix(0.9, xo * 1.15, uIgnite);
  float lit = 1.0 - smoothstep(front - 0.3, front, x);
  if (lit <= 0.001) return outc;

  // Radial profile: a crisp hot inner edge, a soft outer fade; faint gas plunging inside the edge.
#if STYLE == 1
  // Hot: a razor-thin disc that blazes right at the innermost stable orbit.
  float edge = smoothstep(0.985, 1.02, x);
  float outer = 1.0 - smoothstep(0.5 * xo, xo, x);
  float innerLip = (x - 1.07) / 0.083;
  float prof = edge * outer * (0.49 * pow(x, -2.65) + 0.72 * exp(-innerLip * innerLip));
#elif STYLE == 3
  // Exotic: the field holds the disc off well outside the horizon; streams plunge across the gap.
  float edge = smoothstep(1.3, 1.75, x);
  float outer = 1.0 - smoothstep(0.55 * xo, xo, x);
  float prof = edge * outer * pow(x / 1.5, -1.9);
#else
  float edge = smoothstep(0.96, 1.05, x);
  float outer = 1.0 - smoothstep(0.55 * xo, xo, x);
  float prof = edge * outer * pow(x, -1.9);
#endif
  float lr = log(max(x, 0.5));

  float gas = discGas(ang, x, lr, dk);
  // Concentric lanes and slow spiral arms.
  float lanes = tnoise(vec3(lr * 5.5, 0.23, 0.61) + uNoiseOff.zxy);
  float arms = uArms > 0.5 ? 0.5 + 0.5 * cos(uArms * (ang - uTime * 0.07) + 4.5 * lr) : 0.5;
  float dens = clamp((gas - 0.5) * 2.6 + 0.6, 0.05, 1.7) * (0.7 + 0.6 * smoothstep(0.3, 0.7, lanes));
  dens = mix(1.0, dens, uTurb) * mix(1.0, 0.6 + 0.8 * arms, 0.5 * uTurb);
  float plunge = (1.0 - edge) * smoothstep(0.55, 1.0, x) * gas * gas;
#if STYLE == 1
  // Laminar: smooth gas, resolved into fine ringlets (faded out before they alias).
  float rk = 1.0 - smoothstep(0.012, 0.03, px * 10.0 / max(rc, 0.3));
  float ringlet = tnoise(vec3(lr * 11.0, 0.41, 0.17) + uNoiseOff.zxy);
  dens = mix(1.0, dens, 0.35) * (1.0 + rk * 0.9 * (smoothstep(0.3, 0.7, ringlet) - 0.5));
  plunge *= 0.3;
#elif STYLE == 3
  float fil = filaments(ang, x, lr, px / uDiscIn);
  dens = mix(dens, fil * (0.7 + 0.5 * gas), 0.85);
  // Streams spiral in from the truncation edge to the horizon.
  float inner = smoothstep(0.9, 1.1, x) * (1.0 - edge);
  plunge = inner * pow(1.0 - abs(sin(3.0 * ang + 6.0 * lr - uTime * 0.25)), 14.0) * 2.2;
#endif

  // Doppler beaming and gravitational redshift: the approaching side is brighter and bluer.
  vec3 phiHat = normalize(vec3(-pc.z, 0.0, pc.x)) * uSpin;
  float beta = clamp(sqrt(uRs / (2.0 * max(rc - uRs, 0.05))), 0.0, 0.8) * uBeaming;
  float dop = sqrt(1.0 - beta * beta) / (1.0 - beta * dot(phiHat, -dir));
  float grav = sqrt(max(1.0 - uRs / max(rc, 1e-3), 0.1));
  float g = clamp(dop * mix(1.0, grav, 0.5), 0.3, 2.4);
  float boost = mix(1.0, g * g * g, 0.55 + 0.3 * uBeaming);

  float t01 = clamp((1.0 / x - 1.0 / xo) / (1.0 - 1.0 / xo), 0.0, 1.0);
  // Differential rotation shears denser patches into braids. Use a bounded
  // radial phase gradient so long idle sessions never wind them into moire.
  float turn = ang - 0.19 * uTime + 2.4 * lr;
  vec3 uv = vec3(cos(turn), sin(turn), lr * 6.2);
  vec4 braid = tnoise4(uv * vec3(0.37, 0.37, 1.0) + uNoiseOff);
  float resolve = 1.0 - smoothstep(0.005, 0.024, px / max(rc, 0.05));
  float strand = (braid.r - 0.5) * 1.45 + (braid.b - 0.5) * 0.59;
  // Short turbulent wakes with a common orbital drift. Keep all angular
  // terms periodic at ±π and bound their shear over long exhibitions.
  vec3 eddy = vec3(uv.xy*0.83, lr*1.7) + (braid.xyz-0.5)*0.065 + uNoiseOff;
  vec4 corrugation = tnoise4(eddy);
  float shear = 3.4*(corrugation.y - 0.5) + 0.49*strand;
  float ridge = exp(-abs(corrugation.w - 0.54 + 0.14*strand)*20.) * resolve;
  float hatch = 0.;
#if DETAIL
  if (dk > 0.001) {
    vec3 micro = tnoise4(eddy*vec3(3.37,3.37,4.6) + 0.23*corrugation.rgb).zwy;
    hatch = (micro.x*0.61 + micro.z*0.39 - 0.5) * 1.35 * dk;
    ridge += 0.93*exp(-abs(micro.y - 0.48 + 0.17*hatch)*17.)*dk;
  }
#endif
  float pocket = smoothstep(0.14,0.97,0.69*gas + 0.35*corrugation.r + 0.19*hatch);
  float glow = 0.52*ridge + 0.34*shear + 0.75*hatch;
  dens *= max(0.135, 0.79 + resolve * (0.85*strand + glow + 0.32*(pocket-0.42)));
  float k = mix(uKOut, uKIn, pow(t01, 0.72)) + log2(g)*1.29;
  k += (0.61*resolve*strand + 0.57*glow - 0.45) * uIgnite;
  // Fresh gas glows dull red while the disc ignites.
  k -= (1.0 - smoothstep(0.25, 0.9, uIgnite)) * 1.4;
  vec3 col = heatRamp(k) * uTint;
#if STYLE == 3
  float aurora = 0.5 + 0.5*sin(7.7*lr + 2.1*gas);
  col = mix(col,mix(uTint*uTint, uTint.brg, aurora) * vec3(0.66,0.87,1.22),0.61);
#endif
  col = mix(col, col*vec3(0.4,0.63,1.2) + vec3(0.046,0.042,0.23)*ridge, uQuasar*0.81);
  float I = (prof * dens + plunge * 0.12) * boost * uBright * 3.2 * lit;
  // A brief over-brightening as the disc flashes on.
  I *= 1.0 + 1.5 * smoothstep(0.0, 0.15, uIgnite) * (1.0 - smoothstep(0.15, 0.55, uIgnite));
#if REFINED
  // Soft highlight roll-off before scene bloom, retaining channel ratios on the approaching side.
  I = I / (1.0 + I * 0.34);
#endif
  // Optically thick in the bright body of the disc, thin at the edges; slabs thicken at grazing angles.
  float tau = (edge * outer * (0.7 + 0.8 * min(dens, 1.2)) + plunge * 0.15) * lit * (1.1 + uThick);
  float a = 1.0 - exp(-tau / max(abs(dir.y), 0.08));
  outc.rgb += (1.0 - outc.a) * col * I * max(a, 0.2 * lit * edge * outer);
  outc.a += (1.0 - outc.a) * a;
  return outc;
}

// Light from the second sky. The real cube supplies fine grain and a
// rotated stellar band, with independent extinction channels in front.
vec3 otherSky(vec3 d, float fp) {
  vec3 bend = tnoise4(d*0.36 + uNoiseOff).rgb - 0.5;
  vec3 p = normalize(d + 0.18*bend);
  float y = p.y + 0.13*sin(p.z*3.1 + p.x*3.9) + 0.108*bend.y;
  float bandG = exp(-y*y*10.3);
  vec3 q = vec3(p.x*0.71, y*2.53,p.z*0.74) + 0.27*bend + uNoiseOff;
  vec4 ion = tnoise4(q);
  vec4 clouds = tnoise4(q*2.31 + ion.xyz*0.25);
  vec4 dust = tnoise4(q*5.63 + clouds.yzw*0.15);
  float lane = abs(y + (clouds.z-0.5)*0.17 + (ion.w-0.5)*0.14);
  float trace = exp(-lane*15.) * smoothstep(0.1,0.76,dust.r*0.34 + ion.y*0.47 + clouds.y*0.52);
  float thin = smoothstep(0.18,0.96,0.57*ion.g + 0.53*clouds.y + 0.21*dust.b - 0.11);
  float knots = smoothstep(0.51,0.88,0.55*ion.x + 0.38*clouds.z + 0.25*dust.a);
  vec3 deep = mix(uWormA*uWormA,vec3(0.09,0.27,0.94),0.47);
  vec3 bright = mix(uWormB,vec3(1.,0.44,0.21),0.31);
  vec3 gas = deep*(0.053 + 0.53*bandG)*thin*thin;
  gas += bright*(0.06 + 0.57*bandG*bandG)*knots*(0.53 + 0.52*dust.g);
  vec3 cube = textureLod(uSky,d,0.).rgb * uSkyIntensity;
  vec3 st = starField(d, fp)*1.75 + starField(d.zxy, fp)*(0.43 + 2.18*bandG);
  return (gas + 1.3*cube + st) * (1. - 0.89*trace);
}

#if JETS
// Relativistic jets along the spin axis, integrated analytically across a (straight) segment.
vec3 jetSeg(vec3 a, vec3 seg, float segLen) {
  vec2 b0 = seg.xz;
  float bb = max(dot(b0, b0), 1e-8);
  float sStar = clamp(-dot(a.xz, b0) / bb, 0.0, 1.0);
  vec3 qj = a + seg * sStar;
  float ay = abs(qj.y);
  float wj = 0.02 + ay * 0.06;
  float wc = wj * 3.0;
  float dmin2 = dot(qj.xz, qj.xz);
  if (dmin2 > 9.0 * wc * wc || ay < uRs * 1.2 || ay >= uJetLen) return vec3(0.0);
  float bl = sqrt(bb);
  // Length of the segment inside the beam and inside its soft cocoon (Gaussian-weighted).
  float acrossB = bl > 1e-4 ? min(0.886227 * wj / bl * (erfa(bl * (1.0 - sStar) / wj) + erfa(bl * sStar / wj)), 1.0) : 1.0;
  float acrossC = bl > 1e-4 ? min(0.886227 * wc / bl * (erfa(bl * (1.0 - sStar) / wc) + erfa(bl * sStar / wc)), 1.0) : 1.0;
  float along = smoothstep(uRs * 1.2, uRs * 3.5, ay) * (1.0 - smoothstep(uJetLen * 0.4, uJetLen, ay));
  float axis = ay * 8.2 - uTime * 2.6;
  float twist = dot(qj.xz/max(wj,0.01),vec2(cos(axis),sin(axis)));
  vec3 flow = vec3(qj.xz/(wc*2.9),0.26*ay - uTime*0.21) + uNoiseOff;
  vec4 jet = tnoise4(flow);
  float shock = exp(-abs(sin(axis*0.48 + jet.r))*5.);
  float pulse = 0.39 + 0.88*jet.z + 0.24*shock;
  float fade = 1.0 / (1.0 + ay * 0.8);
  float beam = exp(-dmin2 / (wj * wj)) * acrossB / wj * (1.0 + 2.0 * exp(-dmin2 / (wj * wj * 0.1)));
  float cocoon = exp(-dmin2 / (wc * wc)) * acrossC / wc * 0.35;
  float lace = exp(-abs(twist + jet.y*2. - 1.)*4.);
  vec3 spine = mix(uJetColor,vec3(0.87,0.94,1.),0.21) * beam * (0.87 + 0.46*lace);
  vec3 halo = uJetColor * uJetColor * cocoon * (0.65 + 2.27*lace + 1.8*shock);
  return (spine + halo) * segLen * along * pulse * fade * uJets * 0.135;
}
#endif

#if COMPANION
// The companion star along a segment: rgb = light, a = 1 when the segment hits the star
// (sHit = where along the segment, 0..1).
vec4 compSeg(vec3 a, vec3 seg, float segLen, out float sHit) {
  sHit = -1.0;
  if (uComp.w <= 0.0) return vec4(0.0);
  vec3 oc = uComp.xyz - a;
  float s = clamp(dot(oc, seg) / max(segLen * segLen, 1e-8), 0.0, 1.0);
  vec3 dq = a + seg * s - uComp.xyz;
  float d2 = dot(dq, dq);
  float rr = uComp.w * uComp.w;
  if (d2 > rr * 140.0) return vec4(0.0);
  // A soft corona around the star (it follows the bent rays, so it is lensed too).
  vec3 c = uCompColor * (rr / (d2 + rr * 0.5)) * exp(-d2 / (rr * 9.0)) * min(segLen, 6.0 * uComp.w) / uComp.w * 0.153;
  if (d2 < rr) {
    float mu = sqrt(1.0 - d2 / rr);
    sHit = max(s - mu * uComp.w / max(segLen, 1e-5), 0.0);
    vec3 normal = normalize(a + seg*sHit - uComp.xyz + 1e-6);
    vec3 ng = normal*0.31 + uNoiseOff + uTime*0.006;
    vec4 cell = tnoise4(ng);
    float plume = tnoise(ng*3.3 + cell.yzw*0.26);
    float mottled = 0.61*cell.x + 0.31*plume + 0.08*tnoise(ng*8.5);
    vec3 light = uCompColor * mix(uCompColor,vec3(1.),mottled);
    return vec4(c * 0.43 + light * (0.19 + mu*0.81) * (0.52 + 4.34*mottled*mottled),1.);
  }
  return vec4(c, 0.0);
}
#endif

void main() {
  vec3 ro = uCamLocal;
  vec3 rd = normalize(vLocal - uCamLocal);
  vec2 hit = sphereHit(ro, rd, uRb);
  if (hit.y <= 0.0) discard;
  float t0 = max(hit.x, 0.0);
  // Impact vector of the unbent ray (lens-plane position) and the conserved impact parameter.
  // Only the *forward* half ray can graze the photon sphere. Inside the
  // hull the reversed infinite line used to paint a second ring behind us.
  float towards = -dot(ro,rd);
  float frontWeight = smoothstep(0.,0.67,towards);
  vec3 q0 = ro + rd*max(0.,towards);
  float b = length(q0);
  float jitter = 0.5 + 0.024 * (ign(gl_FragCoord.xy) - 0.5);

  vec3 col = vec3(0.0);
  float T = 1.0;
  bool captured = false;
  float depthS = -1.0;
  float rsSafe = max(uRs, 1e-4);
  float sHit;

  // Outside the march sphere rays are straight: jets and the companion are integrated in one go.
  vec2 hm = sphereHit(ro, rd, uRm);
  bool enters = hm.y > 0.0 && hm.x < hm.y;
  float tIn = enters ? max(hm.x, t0) : hit.y;
  if (tIn > t0) {
    vec3 a = ro + rd * t0;
    vec3 seg = rd * (tIn - t0);
#if COMPANION
    vec4 cs = compSeg(a, seg, tIn - t0, sHit);
    col += cs.rgb;
    if (cs.a > 0.5) { T = 0.0; depthS = t0 + (tIn - t0) * sHit; }
#endif
#if JETS
    col += T * jetSeg(a, seg, tIn - t0);
#endif
  }

  vec3 p = ro + rd * tIn;
  vec3 v = rd;
  float path = tIn;
  if (enters && T > 0.01) {
    vec3 hv = cross(p, v);
    float kAcc = 1.5 * uRs * dot(hv, hv);
    float crossings = 0.0;
    float coronaH = 0.05 + 0.2 * uThick;
    float front = mix(0.9, uDiscOut / uDiscIn * 1.15, uIgnite);
    float coronaMax = min(uDiscIn*front, uDiscOut*1.05);
    vec3 coronaCol = heatRamp(uKIn - 1.03)*uTint;
    coronaCol = mix(coronaCol,vec3(0.22,0.31,0.91),0.81*uQuasar);
    float taperA = uRm * 0.5;
    float taperB = uRm * 0.98;
    float rs25 = 2.5 * rsSafe;
    float rs70 = 7.0 * rsSafe;
    float discIn85Sq = (uDiscIn * 0.85) * (uDiscIn * 0.85);
    float coronaMaxSq = coronaMax * coronaMax;
    // The second kick is at exactly the next step's starting position.
    // Reuse its acceleration instead of evaluating the same force twice.
    float r2 = max(dot(p,p),1e-12);
    float invR = inversesqrt(r2);
    float r = r2 * invR;
    float invR2 = invR * invR;
    float force = -kAcc * (r > taperA ? 1. - smoothstep(taperA, taperB, r) : 1.) * (invR2 * invR2 * invR);
    vec2 coronaSpin = vec2(cos(uTime*0.14),sin(uTime*0.14));
    for (int i = 0; i < STEPS; i++) {
      if (uRs > 1e-4 && r < uRs * 1.02) { captured = true; break; }
      if (r > uRm && dot(p, v) > 0.0) break;
      float dt = r * mix(0.06, 0.18, smoothstep(rs25, rs70, r)) * STEP_SCALE;
      if (i == 0) dt *= 0.25 + jitter;
      vec3 pPrev = p;
      // Leapfrog (kick-drift-kick); the pull fades out towards the march sphere.
      v += force*p*(0.5*dt);
      p += v * dt;
      r2 = max(dot(p,p),1e-12);
      invR = inversesqrt(r2);
      r = r2 * invR;
      invR2 = invR * invR;
      force = -kAcc * (r > taperA ? 1. - smoothstep(taperA, taperB, r) : 1.) * (invR2 * invR2 * invR);
      v += force*p*(0.5*dt);
      vec3 seg = p - pPrev;
      float segLen = length(seg);
      path += segLen;

      // Disc plane crossings (the thin disc and the formation's dust).
      if (pPrev.y * p.y < 0.0 && crossings < float(MAX_CROSS)) {
        float f = pPrev.y / (pPrev.y - p.y);
        vec3 pc = mix(pPrev, p, f);
        float rc = length(pc.xz);
        if (rc < max(uDiscOut, uDustR * 1.15)) {
          vec4 d = discSample(pc, rc, normalize(v), b);
          col += T * d.rgb;
          float Tn = T * (1.0 - d.a);
          if (T > 0.5 && Tn <= 0.5) depthS = path - segLen * (1.0 - f);
          T = Tn;
          crossings += 1.0;
        }
      }

      // Corona: a puffy glow above and below the disc, integrated analytically along the segment.
      if (uIgnite > 0.001 && T > 0.015) {
        vec3 mid = (p + pPrev) * 0.5;
        float rm2 = dot(mid.xz, mid.xz);
        if (rm2 > discIn85Sq && rm2 < coronaMaxSq) {
          float rm = sqrt(rm2);
          float h = coronaH * rm + 0.015;
          if (pPrev.y * p.y < 0.0 || min(abs(pPrev.y), abs(p.y)) < 3.5 * h) {
            float xm = rm / uDiscIn;
            float rad = smoothstep(0.85, 1.2, xm) / (xm*xm) * (1.0 - smoothstep(uDiscOut * 0.45, uDiscOut * 1.05, rm));
            rad *= 1.0 - smoothstep(front - 0.3, front, xm);
            float gs = gaussSeg(pPrev.y, p.y, h) * segLen;
            float shimmer = 0.71;
#if DETAIL
            if (rad > 0.015) {
              vec2 axis = mat2(coronaSpin,vec2(-coronaSpin.y,coronaSpin.x))*mid.xz;
              vec4 gas = tnoise4(vec3(axis*0.39,mid.y*1.82 + 0.17*xm) + uNoiseOff);
              shimmer *= 0.29 + 1.25*gas.b + 0.43*gas.x;
            }
#endif
            col += T*coronaCol * rad * gs * uBright * (0.16 + 0.73*uThick) * shimmer;
          }
        }
      }

#if STYLE == 2
      // Ember: a fat, smoky torus around the disc; clumps glow dull red and dust lanes absorb.
      if (uIgnite > 0.001 && T > 0.015) {
        vec3 mid = (p + pPrev) * 0.5;
        float rm = length(mid.xz);
        float h = 0.26 * rm + 0.04;
        float win = smoothstep(uDiscIn * 0.95, uDiscIn * 1.9, rm) * (1.0 - smoothstep(uDiscOut * 0.62, uDiscOut * 1.05, rm));
        float yy = mid.y / h;
        if (win > 0.001 && yy * yy < 6.0) {
          float am = -0.061*uTime + 0.41*sin(0.18*uTime + rm*2.8);
          vec2 uv = mat2(cos(am),sin(am),-sin(am),cos(am)) * vec2(mid.x,mid.z*uSpin);
          vec3 qt = vec3(uv.x * 0.55, mid.y * 1.6, uv.y * 0.55) + uNoiseOff;
          vec4 nz = tnoise4(qt);
          float dirt = tnoise(qt*2.81 + nz.gbr*0.21);
          float clump = smoothstep(0.26,0.81,nz.x*0.74 + 0.29*dirt);
          float rho = exp(-yy * yy) * win * uIgnite;
          // Lanes: thin sheets roughly parallel to the plane, rippled.
          float laneWave = 0.5 + 0.5 * cos(mid.y * 21.0 + rm * 5.4 + nz.y * 5.2);
          float lane = smoothstep(0.57, 0.9, mix(laneWave, nz.z, 0.45));
          vec3 emb = heatRamp(uKOut + 0.25 + 1.1 * clump * exp(-yy * yy * 2.0)) * uTint;
          col += T * emb * rho * (0.057 + 0.54*clump*clump)*(0.41 + 1.22*dirt) * segLen * min(uBright, 2.0);
          T *= exp(-rho * (0.32 + 2.3*lane) * segLen);
        }
      }
#endif

      // The collapsing ember of the formation.
      if (uEmber > 0.001) {
        float e = exp(-r2 / (uEmberR * uEmberR));
        col += T * mix(vec3(1.0, 0.55, 0.25), vec3(0.9, 0.92, 1.0), e * e) * e * segLen * uEmber / uEmberR;
      }
#if JETS
      col += T * jetSeg(pPrev, seg, segLen);
#endif
#if COMPANION
      vec4 cs = compSeg(pPrev, seg, segLen, sHit);
      col += T * cs.rgb;
      if (cs.a > 0.5) {
        if (depthS < 0.0) depthS = path - segLen * (1.0 - sHit);
        T = 0.0;
      }
#endif
      if (T < 0.01) break;
    }
  }

  vec3 dirF = normalize(v);
  // After the march sphere: straight again out to the hull.
  if (!captured && T > 0.01 && enters) {
    vec2 ho = sphereHit(p, dirF, uRb);
    float tOut = max(ho.y, 0.0);
    if (tOut > 1e-4) {
      vec3 seg = dirF * tOut;
#if COMPANION
      vec4 cs = compSeg(p, seg, tOut, sHit);
      col += T * cs.rgb;
      if (cs.a > 0.5) { if (depthS < 0.0) depthS = path + tOut * sHit; T = 0.0; }
#endif
#if JETS
      col += T * jetSeg(p, seg, tOut);
#endif
    }
  }

  // Photon ring: light that skims the photon sphere piles up just outside the shadow.
  float bc = 2.598076 * uRs;
  float px = length(uCamLocal) * uFootprint;
  if (uRs > 1e-4 && towards > 0. && abs(b-bc) < max(.10*bc,5.*px)) {
    float wOut = max(0.023 * bc, 1.17 * px);
    float wIn = max(0.012 * bc, 0.8 * px);
    float dx = b - bc;
    float ring = dx > 0.0 ? exp(-dx * dx / (wOut * wOut)) : exp(-dx * dx / (wIn * wIn));
    ring *= min(1.0, 0.027*bc/wOut) * frontWeight;
    float arc = tnoise(q0*0.32 + uNoiseOff + uTime*0.024);
    ring *= 0.65 + 0.73*arc;
    vec3 qd = vec3(q0.x, 0.0, q0.z);
    float approach = dot(normalize(vec3(-qd.z, 0.0, qd.x) + 1e-5) * uSpin, -rd) * step(1e-4, dot(qd, qd));
    float beam = 1.0 + 0.75 * uBeaming * approach;
    col += T * heatRamp(uKIn + 0.2 + 0.6 * approach * uBeaming) * uTint * ring * beam * uRingGlow * 1.67;
  }

  float alpha;
  if (captured || T < 0.01) {
    alpha = 1.0;
#if WORMHOLE
    if (captured) {
      // Through the throat: the centre looks straight ahead, the rim wraps the whole far sky.
      float uw = clamp(b / (2.598076 * rsSafe), 0.0, 0.999);
      float aw = uw * 1.6 - log(1.0 - uw) * 0.85;
      vec3 qh = b > 1e-5 ? q0 / b : vec3(0.0);
      vec3 od = rd * cos(aw) - qh * sin(aw);
      col += T * otherSky(uWormRot * od, uFootprint * (1.0 + 6.0 * uw * uw)) * uLensW;
    }
#endif
    if (captured && depthS < 0.0) depthS = path;
  } else {
    // Lensed sky, only where the bending is visible (elsewhere the real background shows through).
    float defl = length(cross(rd, dirF));
    float w = uLensW * smoothstep(0.0015, 0.015, defl);
    if (w > 0.001) {
      vec3 wdir = normalize(uToWorld * dirF);
      vec3 sky = uSkyIntensity > 0.0 ? textureLod(uSky, wdir, 0.0).rgb * uSkyIntensity : vec3(0.0);
      sky += starField(wdir, uFootprint);
      col += T * sky * w;
    }
    alpha = 1.0 - T * (1.0 - w);
#if GALAXY
    // Background galaxy lensed into organic broken arcs (shear + off-axis offset avoids a clinical 1px ring).
    float th2 = max(dot(q0, q0), 1e-6);
    vec3 beta3 = q0 - q0 * (uGalaxy.z * uGalaxy.z / th2);
    vec2 bs = vec2(dot(beta3, uGalaxyU), dot(beta3, uGalaxyV)) - (uGalaxy.xy + vec2(0.06, -0.04) * uGalaxy.z);
    vec2 be = vec2(bs.x, bs.y * 1.95);
    float gr = length(be) / max(uGalaxy.z, 1e-3);
    // At this radius the wider of the two exponential profiles is below 2e-8.
    if (gr < .69 && towards > 0.) {
      float ga = atan(be.y, abs(be.x)+abs(be.y) > 1e-6 ? be.x : 1.);
      float spiral = 0.55 + 0.45 * cos(2.0 * ga + gr * 18.0);
      float knots = 0.42 + 1.05 * tnoise(vec3(bs * 3.2 / max(uGalaxy.z, 1e-3), 0.41) + uNoiseOff);
      // Azimuthal break along the lens plane so arcs read as real galaxy images, not an artificial circle.
      float lensAng = atan(dot(q0,uGalaxyV), dot(q0,uGalaxyU) + 1e-6);
      float arcMod = 0.008 + 0.92 * smoothstep(0.06, 0.92, cos(lensAng * 2.0 + 0.9) + 0.35 * cos(lensAng * 3.0 - 0.4));
      float coreBulge = exp(-gr * gr * 460.0) * 0.57;
      float discArm = exp(-gr * 26.0) * (0.20 + 0.16 * spiral);
      float lace = tnoise(vec3(be * 6.0 / max(uGalaxy.z, 1e-3), 0.31) + uNoiseOff.yzx);
      float gal = (coreBulge + discArm * spiral) * knots * arcMod * (0.25 + 1.6 * lace * lace);
      vec3 galCol = mix(uGalaxyColor, mix(uGalaxyColor, vec3(0.68, 0.82, 1.0), 0.45), smoothstep(0.02, 0.14, gr));
      float edgeW = 1.0 - smoothstep(0.8, 0.98, b / uRb);
      float inside = smoothstep(0.83,1.82,length(ro)/uDiscOut);
      col += T * galCol * gal * uGalaxy.w * edgeW * uLensW * frontWeight * inside;
    }
#endif
  }
  // Quasar glare: a broad glow from the blinding core.
  float coreFalloff = exp(-abs(b - uDiscIn)*3.8/uDiscIn);
  col += frontWeight * uQuasar * vec3(0.24,0.42,0.99) * coreFalloff * uIgnite * 0.127;

  if (depthS > 0.0) {
    vec4 c = uMVP * vec4(ro + rd * depthS, 1.0);
    gl_FragDepth = clamp(c.z / c.w * 0.5 + 0.5, 0.0, 1.0);
  } else {
    gl_FragDepth = gl_FragCoord.z;
  }
#if REFINED
  // Photon's ring, jets and lensed light may overlap. Roll off only the combined highlight peak.
  float peak = max(col.r, max(col.g, col.b));
  col /= 1.0 + max(0.0, peak - 2.2) * 0.16;
#endif
  gl_FragColor = vec4(min(col, vec3(40.0)) * uAlpha, alpha * uAlpha);
}
`;

const HOT = new THREE.Color(0.75, 0.85, 1.0);

interface Quality {
  steps: number;
  stepScale: number;
  maxCross: number;
}

function qualityOf(level: QualityLevel, museum: boolean): Quality {
  if (museum || level === 'low') return { steps: 72, stepScale: 1.4, maxCross: 2 };
  if (level === 'medium') return { steps: 110, stepScale: 1.1, maxCross: 3 };
  return { steps: 150, stepScale: 0.9, maxCross: 3 };
}

export class BlackHoleView implements BodyView {
  readonly family = 'anomaly' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;
  private readonly body = new THREE.Group();
  private readonly frame = new THREE.Group();
  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly u: Record<string, THREE.IUniform>;
  private readonly p: BlackHoleParams;
  private readonly museum: boolean;
  private readonly traits: readonly string[];
  private readonly rbFree: number;
  private scale = 1;
  private reveal = 1;
  private contain: number | null = null;
  private compScale = 1;
  private readonly glow: BodyEmission = { color: new THREE.Color(), intensity: 0 };
  private readonly anchorList: BodyAnchor[] = [];
  private readonly anchorLocal: THREE.Vector3[] = [];
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();

  constructor(p: BlackHoleParams, opts: { quality: QualityLevel; role: 'hero' | 'museum'; traits: readonly string[] }) {
    this.p = p;
    this.museum = opts.role === 'museum';
    this.traits = opts.traits;
    const compOuter = p.companion ? p.companion.orbit + p.companion.radius * 1.5 : 0;
    this.extent = Math.max(p.discOut * 1.06, compOuter);
    // The march volume covers the disc, its lensed images, the companion's orbit and the jets.
    this.rbFree = Math.max(p.discOut * 1.45, compOuter + 0.3, p.jets > 0 ? p.jetLength + 0.15 : 0);

    this.root.add(this.body);
    this.body.add(this.frame);
    this.frame.rotation.set(p.tiltX, 0, p.tiltZ);

    const wormRot = new THREE.Matrix3();
    if (p.wormhole) wormRot.setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...p.wormhole.rot)));
    const g = p.lensedGalaxy;
    this.u = {
      uNoise: { value: acquireNoise3D() },
      uHull: { value: this.rbFree * 1.02 },
      uCamLocal: { value: new THREE.Vector3() },
      uToWorld: { value: new THREE.Matrix3() },
      uMVP: { value: new THREE.Matrix4() },
      uFootprint: { value: 0.001 },
      uRb: { value: this.rbFree },
      uRm: { value: p.discOut * 1.12 },
      uRs: { value: p.rs },
      uDiscIn: { value: p.discIn },
      uDiscOut: { value: p.discOut },
      uTime: { value: 0 },
      uKIn: { value: THREE.MathUtils.lerp(2.4, 3.8, p.temp) },
      uKOut: { value: THREE.MathUtils.lerp(0.45, 1.9, p.temp) },
      uTint: { value: new THREE.Vector3(...p.tint) },
      uBright: { value: p.bright },
      // Hot discs are razor-thin; embers keep their puffed corona.
      uThick: { value: p.accretionProfile && p.variant === 'hot' ? Math.min(p.thick, 0.06) : p.thick },
      uTurb: { value: p.turb },
      uArms: { value: p.arms },
      uBeaming: { value: p.beaming },
      uSpin: { value: p.spin },
      uNoiseOff: { value: new THREE.Vector3(...p.noise) },
      uDust: { value: 0 },
      uDustR: { value: 1 },
      uDustSpin: { value: 0 },
      uEmber: { value: 0 },
      uEmberR: { value: 0.1 },
      uIgnite: { value: 1 },
      uRingGlow: { value: 1 },
      uLensW: { value: 1 },
      uAlpha: { value: 1 },
      uJets: { value: p.jets },
      uJetLen: { value: p.jetLength },
      uJetColor: { value: new THREE.Vector3(...p.jetColor) },
      uComp: { value: new THREE.Vector4(0, 0, 0, 0) },
      uCompColor: { value: new THREE.Vector3(...(p.companion?.color ?? [1, 1, 1])) },
      // Galaxy: source offset in the lens plane (x, y), Einstein radius, brightness.
      uGalaxy: {
        value: new THREE.Vector4(
          g ? Math.cos(g.angle) * g.offset * 6 * p.discOut : 0,
          g ? Math.sin(g.angle) * g.offset * 6 * p.discOut : 0,
          p.discOut * 1.1,
          g ? g.bright : 0,
        ),
      },
      uGalaxyColor: { value: new THREE.Vector3(...(g?.color ?? [1, 1, 1])) },
      uGalaxyU: { value: new THREE.Vector3(1, 0, 0) },
      uGalaxyV: { value: new THREE.Vector3(0, 1, 0) },
      uQuasar: { value: p.quasar },
      uWormA: { value: new THREE.Vector3(...(p.wormhole?.skyA ?? [0, 0, 0])) },
      uWormB: { value: new THREE.Vector3(...(p.wormhole?.skyB ?? [0, 0, 0])) },
      uWormRot: { value: wormRot },
      uSky: { value: null },
      uSkyIntensity: { value: 0 },
    };
    this.material = this.makeMaterial(this.defines(opts.quality));
    const geo = new THREE.SphereGeometry(1, this.museum ? 24 : 40, this.museum ? 14 : 24);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), this.rbFree * 1.05);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.onBeforeRender = (renderer, scene, camera) => this.beforeRender(renderer, scene, camera);
    this.frame.add(this.mesh);

    this.buildAnchors();
    this.setReveal(1);
  }

  // Share uniforms during precompilation. Three cannot clone a cube
  // render target texture, and no per-probe sampler copies are needed.
  private makeMaterial(defines: Record<string, number>): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      name: 'BlackHole',
      uniforms: this.u,
      vertexShader: VERT,
      fragmentShader: FRAG,
      defines,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: true,
      depthTest: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  }

  private defines(level: QualityLevel): Record<string, number> {
    const q = qualityOf(level, this.museum);
    return {
      STEPS: q.steps,
      STEP_SCALE: q.stepScale,
      MAX_CROSS: q.maxCross,
      JETS: this.p.jets > 0 ? 1 : 0,
      COMPANION: this.p.companion ? 1 : 0,
      GALAXY: this.p.lensedGalaxy ? 1 : 0,
      WORMHOLE: this.p.wormhole ? 1 : 0,
      // Each disc variant is built differently, not only tinted (see discSample / the march).
      REFINED: this.p.accretionProfile ? 1 : 0,
      STYLE: !this.p.accretionProfile ? 0 : this.p.variant === 'hot' ? 1 : this.p.variant === 'ember' ? 2 : this.p.variant === 'exotic' ? 3 : 0,
      DETAIL: this.p.accretionProfile && !this.museum && level !== 'low' ? 1 : 0,
    };
  }

  private beforeRender(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const u = this.u;
    const bg = scene.background as THREE.CubeTexture | null;
    const isCube = !!bg && (bg as THREE.CubeTexture).isCubeTexture === true;
    u.uSky.value = isCube ? bg : null;
    u.uSkyIntensity.value = isCube ? scene.backgroundIntensity : 0;
    // Camera in the disc frame (object space of the march sphere = body units).
    const world = this.mesh.matrixWorld;
    const inv = this.tmpM.copy(world).invert();
    const camLocal = (u.uCamLocal.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    const toWorld = u.uToWorld.value as THREE.Matrix3;
    toWorld.setFromMatrix4(world);
    toWorld.multiplyScalar(1 / Math.max(world.getMaxScaleOnAxis(), 1e-9));
    (u.uMVP.value as THREE.Matrix4).multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(world);
    // Angular size of one pixel (anti-aliases the procedural stars and the photon ring).
    const rt = renderer.getRenderTarget();
    const h = Math.max(1, rt ? rt.height : renderer.domElement.height);
    u.uFootprint.value = 2 / Math.max(1, h * camera.projectionMatrix.elements[5]);
    if (this.p.lensedGalaxy) {
      // Lens-plane axes perpendicular to the line of sight, rolled by the galaxy's angle.
      const axis = this.tmpV.copy(camLocal).normalize();
      // Carry the camera's vertical through a pole crossing instead of
      // switching between unrelated world axes at an arbitrary latitude.
      const up = this.tmpV2.setFromMatrixColumn(camera.matrixWorld, 1).transformDirection(inv);
      if (Math.abs(axis.dot(up)) > 0.998) up.setFromMatrixColumn(camera.matrixWorld, 0).transformDirection(inv);
      const gu = (u.uGalaxyU.value as THREE.Vector3).crossVectors(up, axis).normalize();
      (u.uGalaxyV.value as THREE.Vector3).crossVectors(axis, gu).normalize();
      this.tmpQ.setFromAxisAngle(axis, 0.6);
      gu.applyQuaternion(this.tmpQ);
      (u.uGalaxyV.value as THREE.Vector3).applyQuaternion(this.tmpQ);
    }
  }

  setScale(scale: number): void {
    this.scale = scale;
    this.body.scale.setScalar(scale);
  }

  /**
   * Formation (pure in t): a stardust disc spirals in (0–0.36), collapses into a glowing ember
   * that goes dark as the horizon forms (0.3–0.5), the photon ring flashes (≈0.5), the disc
   * ignites from its inner edge outwards (0.5–0.86), then jets and the companion appear.
   */
  setReveal(t: number): void {
    t = THREE.MathUtils.clamp(t, 0, 1);
    this.reveal = t;
    const u = this.u;
    const p = this.p;
    const mass = ease(band(t, 0.33, 0.5));
    u.uRs.value = p.rs * mass;
    u.uDust.value = smooth(band(t, 0.0, 0.12)) * (1 - smooth(band(t, 0.3, 0.46)));
    u.uDustR.value = p.discOut * THREE.MathUtils.lerp(1.2, 0.15, ease(band(t, 0.02, 0.44)));
    u.uDustSpin.value = t * 30;
    const ember = smooth(band(t, 0.18, 0.34)) * (1 - smooth(band(t, 0.4, 0.475)));
    u.uEmber.value = ember * (1.4 + 2.0 * smooth(band(t, 0.3, 0.44)));
    u.uEmberR.value = THREE.MathUtils.lerp(0.5, 0.06, ease(band(t, 0.18, 0.46)));
    const flash = Math.exp(-(((t - 0.5) / 0.04) ** 2));
    u.uRingGlow.value = mass * (p.variant === 'wormhole' ? 1.8 : 1) + flash * 6;
    u.uIgnite.value = p.variant === 'wormhole' ? 0.4 * smooth(band(t, 0.55, 0.85)) : ease(band(t, 0.5, 0.88));
    u.uLensW.value = smooth(band(t, 0.26, 0.48));
    u.uAlpha.value = smooth(band(t, 0.0, 0.05));
    this.applyContainment();
    this.mesh.visible = t > 0.001;
  }

  setContainment(radius: number | null): void {
    this.contain = radius;
    this.applyContainment();
  }

  /** Jets, the companion's orbit and the march sphere squeeze into the glass orb (smoothly). */
  private applyContainment(): void {
    const p = this.p;
    const c = this.contain ?? Infinity;
    const t = this.reveal;
    const jetGrow = ease(band(t, 0.78, 0.98));
    const jetMax = Math.min(p.jetLength, Math.max(p.discOut, c * 0.97));
    this.u.uJetLen.value = Math.max(0.05, jetMax * (0.25 + 0.75 * jetGrow));
    this.u.uJets.value = p.jets * smooth(band(t, 0.76, 0.9));
    const rb = Math.min(this.rbFree, Math.max(c, p.discOut * 1.08));
    this.u.uRb.value = rb;
    this.u.uHull.value = rb * 1.02;
    // The march sphere holds the disc (and the formation's wider dust disc).
    const dustR = this.u.uDust.value > 0.001 ? this.u.uDustR.value * 1.2 : 0;
    this.u.uRm.value = Math.min(rb, Math.max(p.discOut * 1.12, dustR));
    this.compScale = p.companion ? Math.min(1, Math.max(0.5, (c * 0.94 - p.companion.radius) / p.companion.orbit)) : 1;
  }

  setSunDirection(_dir: THREE.Vector3): void {
    // Self-luminous: the key light doesn't matter.
  }

  setQuality(level: QualityLevel): void {
    const next = this.defines(level);
    const cur = this.material.defines;
    if (Object.entries(next).every(([k, v]) => cur[k] === v)) return;
    this.material.defines = next;
    this.material.needsUpdate = true;
  }

  qualityProbeObjects(level: QualityLevel): { objects: THREE.Object3D[]; dispose(): void } | null {
    const next = this.defines(level);
    const cur = this.material.defines;
    if (Object.entries(next).every(([k, v]) => cur[k] === v)) return null;
    const mat = this.makeMaterial(next);
    return {
      objects: [new THREE.Mesh(this.mesh.geometry, mat)],
      dispose: () => mat.dispose(),
    };
  }

  update(time: number): void {
    this.u.uTime.value = time;
    const c = this.p.companion;
    if (c) {
      const a = c.phase + (time / c.period) * Math.PI * 2;
      const r = c.orbit * this.compScale;
      const v = this.tmpV.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      v.applyAxisAngle(this.tmpV2.set(1, 0, 0), c.incl);
      const k = smooth(band(this.reveal, 0.6, 0.86));
      (this.u.uComp.value as THREE.Vector4).set(v.x, v.y, v.z, k > 0.001 ? c.radius * (0.2 + 0.8 * k) : 0);
    }
  }

  atmosphere(): AtmosphereSource | null {
    return null;
  }

  emission(): BodyEmission | null {
    const p = this.p;
    const k = smooth(band(this.reveal, 0.5, 0.9));
    if (k <= 0.001 || p.variant === 'wormhole') return null;
    this.glow.color.setRGB(1.0, 0.55, 0.2).lerp(HOT, p.temp);
    this.glow.intensity = p.accretionProfile
      ? k * (1.3 + Math.min(1.8, p.bright * 0.72) + p.quasar * 2.2)
      : k * (2.5 + p.bright * 1.5 + p.quasar * 5);
    return this.glow;
  }

  private buildAnchors(): void {
    const p = this.p;
    const add = (topic: BodyAnchor['topic'], v: THREE.Vector3, trait?: string) => {
      this.anchorList.push({ topic, position: [0, 0, 0], trait });
      this.anchorLocal.push(v);
    };
    add('scale', new THREE.Vector3(0, p.rs * 2.7, 0));
    add('energy', new THREE.Vector3(p.discIn * 1.25, 0, 0));
    add('minerals', new THREE.Vector3(-(p.discIn + p.discOut) * 0.38, 0, (p.discIn + p.discOut) * 0.38));
    for (const id of this.traits) {
      if (id === 'jets') add('trait', new THREE.Vector3(0, Math.min(p.jetLength, p.discOut * 1.2) * 0.7, 0), id);
      else if (id === 'companion' && p.companion) add('trait', new THREE.Vector3(p.companion.orbit, 0, 0), id);
      else if (id === 'einstein_ring') add('trait', new THREE.Vector3(0, -p.discOut * 1.1, 0), id);
      else if (id === 'blazing_disc') add('trait', new THREE.Vector3(-p.discIn * 1.4, 0, -p.discIn * 0.4), id);
      else if (id === 'quasar') add('trait', new THREE.Vector3(0, p.rs * 1.2, p.rs * 0.6), id);
      else if (id === 'wormhole') add('trait', new THREE.Vector3(0, 0, p.rs * 1.5), id);
    }
  }

  /** Anchors in root-local coordinates for the current frame (the companion moves). */
  orbitalPlane(normal: THREE.Vector3): number {
    this.frame.updateWorldMatrix(true, false);
    normal.set(0, 1, 0).transformDirection(this.frame.matrixWorld);
    return this.extent;
  }

  anchors(): BodyAnchor[] {
    const q = this.frame.quaternion;
    for (let i = 0; i < this.anchorList.length; i++) {
      const a = this.anchorList[i];
      const v = this.tmpV.copy(this.anchorLocal[i]);
      if (a.trait === 'companion') {
        const cu = this.u.uComp.value as THREE.Vector4;
        v.set(cu.x, cu.y, cu.z);
      }
      v.applyQuaternion(q).multiplyScalar(this.scale);
      a.position[0] = v.x;
      a.position[1] = v.y;
      a.position[2] = v.z;
    }
    return this.anchorList;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    releaseNoise3D();
  }
}
