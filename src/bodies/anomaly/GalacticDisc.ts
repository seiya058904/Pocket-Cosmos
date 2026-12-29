import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Radially offset the gas shock, blue associations, and trailing red H II
 * regions. All four channels are optical columns, not pre-lit colours. The
 * field rotates with its galaxy, so the expensive arm warps need only one
 * evaluation per texel. Gallery miniatures evaluate it directly at low LOD.
 */
const FIELD = /* glsl */ `
uniform highp sampler3D uNoise;
uniform vec3 uOffset;
uniform float uArms;
uniform float uWinding;
uniform float uBar;
uniform int uKind;

float pulse(float x) { return exp2(-x*x); }

vec4 field(vec2 p) {
  float r = length(p);
  vec3 q = vec3(p.x, 0., p.y) + uOffset;
  vec4 n = textureLod(uNoise, q * 1.26, 0.) - .5;
  vec4 m = textureLod(uNoise, q * 3.74 + n.gba * .062, 0.) - .5;
  vec4 f = textureLod(uNoise, q * 11.31 + m.agr * .071, 0.) - .5;
  vec4 g = textureLod(uNoise, q * 31.65 + f.rba * .066, 0.) - .5;
  vec4 h = textureLod(uNoise, q * 76.37 + g.gba * .085, 0.) - .5;
  vec4 grain = n * .52 + m * .85 + f * .77 + g * .63 + h * .42;
  float twist = uWinding * log((r+.09) / (.09+uBar));
  if (uKind == 3) twist = uWinding * log((r+.16)/1.025);
  float phase = atan(p.y, p.x + 1.e-7) - twist;
  phase += (.167*n.r + .083*m.g + .038*f.a + .017*g.b) / (.28+r);
  float angle = phase * uArms;
  float u = sign(uWinding);
  float start = smoothstep(max(.06,uBar-.059), max(.155,uBar+.037), r);
  float end = 1.-smoothstep(.61,1.01,r + n.a*.097);
  float arms = exp2((cos(angle) - 1.) * 3.7) * start;
  float ridge = exp2((cos(angle + .68*u) - 1.) * 16.) * start;
  float trail = exp2((cos(angle - .34*u) - 1.) * 8.) * start;
  float spurs = exp2((cos(angle * 2. + 4.6*r + n.b) - 1.) * 5.) * start;
  float halo = exp2(-r*3.5);
  float old = halo * (.69 + .25*grain.a);
  if (uKind == 1) {
    vec2 bar = p/vec2(uBar, .056);
    float span = pulse(bar.x*bar.x) * pulse(bar.y+.29*bar.x);
    old += span * .69;
    ridge += .51 * pulse(2.6*(abs(bar.y + bar.x*.51)-.64))*pulse(bar.x*bar.x);
  } else if (uKind == 2) {
    // A ring wave with radial spokes and a displaced, expanding inner ring.
    float d = r - .722 + .032*sin(phase + twist) + .035*n.r + .017*m.g;
    float spoke = exp2((cos((phase+twist)*uArms + u*r*3.6)-1.)*6.);
    float mid = pulse((length(p + vec2(.055,-.031))-.249)*27.);
    arms = pulse(d*18.) + .49*mid + .234*spoke*smoothstep(.21,.45,r)*(1.-smoothstep(.68,.78,r));
    ridge = pulse((d-.051)*46.) + .33*spoke + .41*mid;
    trail = pulse((d+.018)*23.) + .41*mid;
    spurs = .56*spoke;
    old *= .67;
    end = 1. - smoothstep(.733,.928,r);
  } else if (uKind == 3) {
    vec2 rel = p - vec2(.865,0.);
    float s = length(rel);
    float arm = exp2((cos(2.*atan(rel.y,rel.x+1.e-7)+6.*log(s+.05))-1.)*3.8);
    end = max(1.-smoothstep(.58,.84,r),pulse(3.8*s));
    old += pulse(s*7.5)*.61;
    arms += .53*pulse(s*6.4)*(.47+arm);
    ridge += arm * .48 * pulse(s*6.4);
    // Stretch the leading arm into a cold bridge between the two nuclei.
    float bridge = pulse((p.y + .094*sin(5.4*(.865-p.x)) + .03*n.g)*23.)
      * smoothstep(.37,.64,p.x) * (1.-smoothstep(.82,.96,p.x));
    end = max(end,bridge);
    arms += bridge * .83;
    trail += bridge * .69;
  }
  float lanes = .037 + 1.44*ridge + .26*arms + spurs*.21;
  float clouds = clamp(.91 + grain.a*2.3 + m.b*.76, .008, 2.56);
  float blue = (.007 + .54*arms + .118*spurs + .057*trail)
    * clamp(.79 + grain.r*1.46 + f.g*.38,.022,1.63);
  // A few long complexes downstream of the dust front, with smaller
  // fragments on their rims. Bake the same sites at both resolutions.
  float nursery = .74*n.g + 1.09*m.g + .65*f.g;
  float hot = smoothstep(.255,.654,nursery + .67*g.b + .51*h.r);
  float hii = (.17*arms+1.32*trail) * hot;
  float dust = lanes * clouds * smoothstep(.038,.234,r);
  return clamp(vec4(old, blue, hii, dust) * end,0.,1.);
}
`;

const MAP_SIZE = 2.34;

export class GalacticDisc {
  private readonly quad: FullScreenQuad;
  private readonly material: THREE.ShaderMaterial;
  private readonly target: THREE.WebGLRenderTarget;
  // Three recreates the GL property store on context restoration.
  // Cached render-target contents must be generated again in that case.
  private bakedOn?: THREE.WebGLRenderer['properties'];

  constructor(uniforms: Record<string, THREE.IUniform>) {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    });
    this.target.texture.name = 'GalacticColumns';
    this.material = new THREE.ShaderMaterial({
      name: 'GalacticArmField',
      uniforms,
      depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: /* glsl */ `
        varying vec2 vPlane;
        void main() {
          vPlane = (uv-.5)*${MAP_SIZE};
          gl_Position = vec4(position.xy,0.,1.);
        }`,
      fragmentShader: /* glsl */ `
        ${FIELD}
        varying vec2 vPlane;
        void main() { gl_FragColor = field(vPlane); }`,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(size: number): void {
    if (this.target.width === size) return;
    this.material.uniforms.uColumns.value = null;
    this.bakedOn = undefined;
    this.target.setSize(size, size);
  }

  render(renderer: THREE.WebGLRenderer): void {
    if (this.bakedOn === renderer.properties) return;
    const prev = renderer.getRenderTarget();
    try {
      // Avoid generating a full pyramid of zeroes when Three creates
      // the attachment. Bake level zero first, then generate mipmaps once.
      this.target.texture.generateMipmaps = false;
      renderer.setRenderTarget(this.target);
      this.target.texture.generateMipmaps = true;
      this.quad.render(renderer);
      this.material.uniforms.uColumns.value = this.target.texture;
      this.bakedOn = renderer.properties;
    } finally {
      renderer.setRenderTarget(prev);
    }
  }

  dispose(): void {
    this.material.uniforms.uColumns.value = null;
    this.material.dispose();
    this.quad.dispose();
    this.target.dispose();
  }
}

export const GALAXY_VERT = /* glsl */ `
varying vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
}
`;

export const GALAXY_FRAG = /* glsl */ `
${FIELD}
varying vec3 vLocal;
uniform vec3 uEye;
uniform vec3 uOld;
uniform vec3 uYoung;
uniform vec3 uHii;
uniform float uActivity;
uniform float uDust;
uniform float uHeight;
uniform float uFront;
uniform float uLight;
uniform float uClock;
uniform float uPixel;
uniform float uSteps;
uniform sampler2D uColumns;

// Clip to a circular slab, including an eye inside the star field.
vec2 interval(vec3 eye, vec3 rd) {
  float a = dot(rd.xz,rd.xz);
  float b = dot(eye.xz,rd.xz);
  float c = dot(eye.xz,eye.xz) - 1.31;
  float h = b*b - a*c;
  if (h < 0.) return vec2(1.,0.);
  float s = sqrt(h);
  vec2 roots = (-b + vec2(-s,s)) / max(1.e-10,a);
  if (a < 1.e-8) roots = c < 0. ? vec2(-1.e4,1.e4) : vec2(1.,0.);
  float halfHeight = .167 * uHeight;
  vec2 ends = (vec2(-halfHeight, halfHeight) - eye.y) / (abs(rd.y) < 1.e-7 ? 1.e-7 : rd.y);
  return vec2(max(0.,max(roots.x,min(ends.x,ends.y))),min(roots.y,max(ends.x,ends.y)));
}

// Analytic projection of the unresolved, very compact central component.
// The optical depth is accumulated only up to this light's own depth.
vec3 nucleus(vec3 delta, vec3 rd, float t) {
  vec3 point = delta + rd * max(0.,t);
  float r2 = dot(point,point);
  float r = sqrt(r2);
  float envelope = exp(-r*12.4);
  float bulge = 1.74 * exp(-r*28.);
  float core = 4.9 * exp(-r*117.);
  float hot = 11.4 * exp(-r2 * 71134.);
  vec3 col = uOld * (.38*envelope + bulge + core);
  col += vec3(1.,.893,.732) * hot;
  return col * smoothstep(-.058,.052,t);
}

void main() {
  vec3 rd = normalize(vLocal - uEye);
  vec2 limits = interval(uEye,rd);
  float tBulge = dot(-uEye,rd);
  float tOther = dot(vec3(.865,.018,0.)-uEye,rd);
  vec3 light = vec3(0.);
  float trans = 1.;
  float nearTau = 0., farTau = 0.;
  if (limits.y > limits.x) {
    float span = limits.y - limits.x;
    // Spend more samples at the midplane, where gas is an order of
    // magnitude thinner than the old population. The asinh substitution
    // becomes linear in the limit of a ray parallel to the disc.
    float nearView = 1.-smoothstep(.63,1.82,limits.x);
    float count = min(uSteps,11. + span*(uSteps-11.)*.46 + nearView*uSteps*.31);
    #ifdef MINIATURE
      count = 6.;
    #endif
    float invCount = 1./count;
    float mid = .5*(limits.x+limits.y);
    bool sloped = abs(rd.y) > .001;
    float invSlope = sloped ? 1./rd.y : 1.;
    float shape = .031*uHeight;
    vec2 heights = (uEye.y + limits * rd.y)/shape;
    vec2 ends = asinh(heights);
    float du = (ends.y - ends.x) * invCount;
    float sdu = sloped ? sinh(du) : 0.;
    float cdu = sloped ? cosh(du) : 1.;
    float sh = heights.x;
    float ch = sqrt(1. + sh * sh);
    float invHeight = 1. / uHeight;
    float actSqrt = sqrt(uActivity);
    float tauScale = 137. * uDust * invHeight;
    float emScale = 26.3 * invHeight;
    float invMapSize = 1. / ${MAP_SIZE};
    vec3 hsh = fract(gl_FragCoord.xyx*vec3(.1031,.11369,.13787));
    hsh += dot(hsh,hsh.yzx+19.19);
    float jitter = fract((hsh.x+hsh.y)*hsh.z);
    float footprint = uPixel * mid * 603.;
    float inPlane = length(rd.xz);
    float prev = limits.x;
    for (int i = 0; i < 84; i++) {
      if (float(i) >= count || trans < .007) break;
      float nextT;
      if (sloped) {
        if (float(i + 1) >= count) {
          nextT = limits.y;
        } else {
          float nsh = sh * cdu + ch * sdu;
          ch = ch * cdu + sh * sdu;
          sh = nsh;
          nextT = (shape * sh - uEye.y) * invSlope;
        }
      } else {
        nextT = limits.x + min(1., (float(i) + 1.) * invCount) * span;
      }
      float ds = max(.0000001,nextT-prev);
      float t = prev + (.319+.362*jitter)*ds;
      jitter = fract(jitter+.618034);
      prev = nextT;
      vec3 pos = uEye + rd*t;
      float r = length(pos.xz);
      float cover = 1.-smoothstep(uFront-.14, uFront, r);
      if (cover <= 0. || (uKind != 3 && r > 1.09)) continue;
      #ifdef MINIATURE
        vec4 map = field(pos.xz);
        vec4 detail = vec4(.5), wisps = vec4(.5), swirl = vec4(.5);
        float yMid = pos.y * invHeight;
      #else
        // Single-level volume. Implicit derivatives are undefined when
        // neighbouring rays leave the integration loop at different steps.
        vec4 swirl = textureLod(uNoise, pos*1.37+uOffset, 0.);
        vec4 detail = textureLod(uNoise, pos*5.6+uOffset + .13*swirl.rgb, 0.);
        float yMid = pos.y * invHeight - (swirl.b-.5)*.044 - (detail.a-.5)*.023;
        // High above the thin gas/dust midplane (|y| > 0.072 => h.y < 1.5e-5, h.z < 2e-9),
        // only the smooth old stellar halo survives and wisps has negligible contribution.
        vec4 wisps = abs(yMid) > .072 ? vec4(.5)
          : mix(textureLod(uNoise, pos*16.2+detail.gra*.21, 0.), vec4(.5), .87*smoothstep(.007,.035,ds));
        float lod = log2(max(1.,max(footprint,inPlane*ds*157.)));
        vec2 warp = (detail.rb-.5)*.032+(wisps.ga-.5)*.018;
        vec4 map = textureLod(uColumns,(pos.xz+warp)*invMapSize+.5,lod);
      #endif
      float y = yMid - (wisps.r-.5)*.008;
      float y2 = y * y;
      float mass = clamp(.51+1.94*(swirl.r-.5)+1.28*(detail.g-.5)+.87*(wisps.b-.5),0.,1.55);
      vec3 h = exp2(vec3(-648.,-3471.,-6176.) * y2);
      h.x = mix(h.x,exp2(-201.*y2),.39*exp(-r*3.8));
      float old = map.r * h.x * (.87+mass*.29);
      vec3 emission = uOld * (.102*old);
      float tau = 0.;
      if (h.y > 1.e-5) {
        float young = (.72*map.g + .011*map.r) * h.y * (.23 + 1.42*detail.b) * (.43+mass);
        float knot = map.b * h.y * actSqrt * (1.21 + 4.2*wisps.g) * (.23 + mass);
        float wave = sin(6.3*swirl.g + 1.65*detail.g + uClock*.44);
        emission += uYoung * young * (1.+.15*wave) + uHii * knot * (.89+.21*wave);
        if (h.z > 1.e-6 && map.a > 1.e-4) {
          tau = ds * h.z * map.a * (.27 + 1.41 * mass) * tauScale * cover;
        }
      }
      emission *= emScale * ds * cover;
      if (tau > 1.e-6) {
        float halfTrans = exp(-tau*.5);
        light += emission * (trans * halfTrans);
        nearTau += tau * clamp(.5 + (tBulge-t)/ds,0.,1.);
        if (uKind == 3) farTau += tau * clamp(.5 + (tOther-t)/ds,0.,1.);
        trans *= halfTrans * halfTrans;
      } else {
        light += emission * trans;
      }
    }
  }
  vec3 focus = nucleus(uEye, rd, tBulge);
  light += focus * exp(-nearTau);
  if (uKind == 3) {
    vec3 satellite = nucleus((uEye-vec3(.865,.018,0.))*2.5,rd,tOther*2.5);
    light += satellite * exp(-farTau) * smoothstep(.72,1.,uFront) * .72;
  }
  gl_FragColor = vec4(light*uLight,(1.-trans)*uLight);
}
`;
