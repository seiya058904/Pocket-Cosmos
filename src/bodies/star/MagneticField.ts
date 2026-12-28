import * as THREE from 'three';
import { mixSeed, Rng } from '../../core/rng';
import type { QualityLevel } from '../../render/quality';
import type { MagnetarParams } from './params';

const POLES = /* glsl */ `
uniform vec3 uPole;
uniform vec3 uPole2;
uniform vec3 uIce;
uniform vec3 uFire;
uniform vec3 uQuake; // pulse strength, wave radius, afterglow
uniform float uTime;
uniform highp sampler3D uWeatherNoise;
`;

/** The radiating crust, its fractures, and two opposed polar ovals. */
export const CRUST_FRAG = /* glsl */ `
${POLES}
uniform highp sampler3D uCells;
uniform vec3 uSeedOff;
uniform float uHot;
varying vec3 vLocal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vec3 d = normalize(vLocal);
  vec3 eye = normalize(cameraPosition - vWorldPos);
  float mu = clamp(dot(eye, normalize(vWorldNormal)),0.,1.);
  float pole = dot(uPole,d);
  float other = dot(uPole2,d);
  float lat = max(abs(pole),abs(other));
  float north = smoothstep(-.36,.36,mix(pole,other,smoothstep(-.24,.24,abs(other)-abs(pole))));
  vec3 c = mix(uFire,uIce,north);
  vec3 p = d*.48 + fract(uSeedOff);
  vec4 band = texture(uWeatherNoise, p*.72 + uTime*.018);
  vec4 plume = texture(uWeatherNoise, p*2.87+band.bga*.127 - uTime*.029);
  vec4 fine = texture(uWeatherNoise, p*11.3 + plume.rbg*.29);
  vec4 tile = texture(uCells, p*.72 + band.bgr*.024 + plume.rgb*.018);
  vec4 shard = texture(uCells, p*1.963 + plume.gbr*.046 + fine.arg*.012);
  float pixel = length(fwidth(d));
  float detail = 1.-smoothstep(.0028,.014,pixel);
  vec4 sparks = texture(uWeatherNoise, p*24.2 + fine.agr*.13);
  vec4 flakes = texture(uCells,p*6.85 + plume.gba*.18+fine.arg*.065);
  float facets = smoothstep(.087,.29,flakes.g+.18*(sparks.b-.5));
  float mask = smoothstep(.2,.78,plume.r+band.g*.31);
  float fissure = 1.-smoothstep(.007,.075,tile.g);
  float cracks = 1.-smoothstep(.001,.053,shard.g);
  float seam = (1.-smoothstep(.0,.018,tile.g)) + cracks*.29;
  seam += detail*.135*(1.-facets)*smoothstep(.26,.87,sparks.g);
  float oval = abs(lat-.75+(band.a-.5)*.11+(plume.g-.5)*.064);
  float ring = exp(-29.*oval);
  float caps = smoothstep(.57,.96,lat+.062*band.g);
  float wave = abs(pole - 1.08 + uQuake.y*2.2);
  float tremor = uQuake.x + 1.35*exp(-wave*10.)*uQuake.z;
  float field = (.29+band.b) * (.39 + .82*plume.g) * (.68+fine.b*.65);
  float metal = .18 * tile.a + .34*tile.g + fine.b*.16;
  vec3 crust = mix(vec3(.025,.008,.059),vec3(.091,.084,.214),min(1.,metal));
  crust += c * (.135*field + caps*field*.43 + .083*shard.g);
  vec3 rim = mix(uFire,uIce,north*.63+.23);
  float veins = 1.-smoothstep(.01,.13,abs(shard.g+.34*plume.a-.23));
  float fleck = detail * veins * smoothstep(.32,.91,sparks.r);
  vec3 col = crust * (.37+.84*mu) * (1.+detail*((facets-.48)*.64+.57*(sparks.b-.5)));
  col += c * (ring * 1.93 + .17*caps + .36*cracks*mask + .54*fleck) * field;
  col += mix(c,vec3(1.,.83,.68),.34) * (seam + .93*fissure) * (.136+mask) * (.77+tremor*2.33);
  col += c * (fissure+.11) * mask * field * (.93+2.08*tremor);
  col *= 1.+detail*((sparks.g-.5)*.22 + .17*(facets-.47));
  col += rim*(.23+1.23*field)*pow(1.-mu,2.3);
  col += vec3(.82,.91,1.)*(pow(1.-mu,12.)*2.6 + .67*ring*field + uHot*2.);
  gl_FragColor = vec4(col,1.);
}
`;

// Each line follows a dipole r = L sin²(theta). Start at the crust rather
// than the singularity, then wind the meridian around its magnetic axis.
// All strands keep their feet fixed as their middles writhe and reconnect.
const LINE_VERT = /* glsl */ `
${POLES}
attribute vec4 aLoop;    // shell radius, meridian, twist, pole index
attribute vec4 aStrand;  // phase, spread, width, radiance
uniform float uRadius;
uniform float uGrow;
uniform float uPixel;
uniform float uLimit;
varying vec4 vCord;
varying float vLight;
vec3 orbit(float t, vec3 axis, vec3 lateral, vec3 radial) {
  float s = sin(3.14159265*t);
  float wave = (aStrand.x + t*12.56) + uTime*(.81 + .14*aLoop.y);
  float turn = sin(aStrand.x + 15.9*t - uTime*.73);
  float drift = .045*sin(wave) + .011*cos(2.04*wave + uTime*.84);
  float apex = min(uLimit,aLoop.x + s*s*(aStrand.y*.048*turn + .029*sin(wave*.68) + .05*uQuake.x));
  float L = mix(uRadius*1.06,max(uRadius*1.04,apex),uGrow);
  float start = asin(sqrt(clamp(.987*uRadius/L,0.,.992)));
  float theta = mix(start,3.14159265-start,t);
  float phi = aLoop.y + aLoop.z*(t-.5) + s*(drift + aStrand.y*.094*cos(wave));
  float k = sin(theta);
  vec3 d = axis*cos(theta) + k*(lateral*cos(phi)+radial*sin(phi));
  return d * L * k*k;
}
void main() {
  vec3 axis = mix(uPole,uPole2,aLoop.w);
  vec3 lateral = normalize(cross(axis,vec3(0.,0.,1.)));
  vec3 radial = cross(lateral,axis);
  float t = position.x;
  vec3 center = orbit(t,axis,lateral,radial);
  vec3 tangent = orbit(t+.0016,axis,lateral,radial) - center;
  vec4 mv = modelViewMatrix*vec4(center,1.);
  vec3 T = normalize(mat3(modelViewMatrix)*tangent);
  vec3 side = cross(normalize(-mv.xyz),T);
  float mag = length(side);
  side /= max(.02,mag);
  float scale = length(modelViewMatrix[0].xyz);
  float width = aStrand.z * scale * (.33 + sin(t*3.14159)*.97);
  float footprint = max(.0000001,-mv.z*uPixel);
  float size = max(width,footprint*1.29);
  mv.xyz += side * position.y*size;
  gl_Position = projectionMatrix*mv;
  float gain = min(1.,width/size)*smoothstep(.02,.14,mag)*uGrow;
  vCord = vec4(t,position.y,aStrand.x,aLoop.y);
  vLight = aStrand.w * gain;
}
`;
const LINE_FRAG = /* glsl */ `
${POLES}
varying vec4 vCord;
varying float vLight;
void main() {
  float t = vCord.x;
  float x = vCord.y;
  float phase = vCord.z;
  float cold = 1.-smoothstep(.19,.81,t);
  vec3 base = mix(uFire,uIce,cold);
  float flow = uTime*(1.42+.04*phase);
  float pulse = sin(22.*t+phase*.62+flow*2.16);
  float strand = cos(46.*t+phase-flow*3.);
  float sparks = pow(max(.0,.5+.5*strand),11.) * max(0.,pulse);
  float cusp = pow(abs(t*2.-1.),4.);
  float wave = abs(t - uQuake.y*1.21);
  float echo = uQuake.z*exp(-wave*19.)*2.41;
  vec4 plasma = texture(uWeatherNoise,vec3(t*2.4-flow*.06,x*.52,phase+vCord.w));
  float twist = vCord.z*8.1 + t*71. - flow*1.15;
  float grain = texture(uWeatherNoise,vec3(t*5.18+flow*.09,x*1.41,phase)).a;
  float textureLight = (.21 + .45*plasma.r + .21*plasma.a + .163*grain);
  x += .083*(plasma.g-.5)+.043*(grain-.5);
  float ribbon = exp(-x*x*6.);
  float filament = cos(twist+x*21.+3.2*plasma.b);
  ribbon *= 1.+.41*filament*(1.-smoothstep(.18,.45,fwidth(x)));
  float light = max(.03,.51 + .19*pulse + .078*strand + sparks*1.82 + cusp*1.38);
  vec3 white = vec3(.71,.89,1.);
  vec3 color = mix(base,white,.065+.33*sparks+.25*cusp+.21*echo);
  color *= vLight * light * ribbon * textureLight * (.87+.64*uQuake.x+echo);
  gl_FragColor = vec4(color,0.);
}
`;

// A moving, non-spherical radiation front with a broken outer shell.
const WAVE_VERT = /* glsl */ `
${POLES}
uniform float uRadius;
uniform float uLimit;
varying vec3 vDir;
varying float vView;
void main() {
  vec3 n = normalize(position);
  vDir = n;
  float pole = dot(n,uPole);
  float wind = texture(uWeatherNoise,n*.83 - uTime*.031).g;
  float radius = min(uLimit, uRadius + (1.14-uRadius) * uQuake.y * (.972+.23*pole+.102*wind));
  vec4 eye = modelViewMatrix * vec4(n*radius,1.);
  gl_Position = projectionMatrix * eye;
  vView = abs(dot(normalize(mat3(modelViewMatrix)*n),normalize(-eye.xyz)));
}
`;
const WAVE_FRAG = /* glsl */ `
${POLES}
varying vec3 vDir;
varying float vView;
void main() {
  vec3 n = normalize(vDir);
  vec4 a = texture(uWeatherNoise,n*.8 - uTime*.031);
  vec4 b = texture(uWeatherNoise,n*1.83+a.bgr*.29);
  vec4 c = texture(uWeatherNoise, n*4.21+b.rgb*.19);
  float d = vView + .13*(b.b-.5) + .063*(c.g-.5);
  float edge = .68*exp(-abs(d)*(9.+4.*a.g));
  edge += .27*exp(-abs(d-.27)*32.) + .11*exp(-abs(d-.39)*26.);
  float gain = smoothstep(.36,.86,a.g+.39*b.r+.22*(c.a-.5))*uQuake.z;
  vec3 light = mix(uFire,uIce,.5+.5*dot(n,uPole));
  gl_FragColor = vec4(light * (edge+.056*b.g)*gain,0.);
}
`;

export class MagneticField {
  readonly lines: THREE.Mesh<THREE.InstancedBufferGeometry,THREE.ShaderMaterial>;
  readonly wave: THREE.Mesh<THREE.IcosahedronGeometry,THREE.ShaderMaterial> | null;
  readonly axis: THREE.Vector3;
  readonly cross: THREE.Vector3;
  private readonly u: Record<string,THREE.IUniform>;
  private readonly layers: number;

  constructor(readonly params: MagnetarParams, seed: number, photo: THREE.ShaderMaterial, hero: boolean) {
    const p = params;
    const x = this.axis = new THREE.Vector3(Math.sin(p.obliquity),Math.cos(p.obliquity),0);
    this.cross = new THREE.Vector3(x.y,-x.x,.22).normalize();
    const common = {
      uPole: { value: x },
      uPole2: { value: p.variant === 'crossed' ? this.cross : new THREE.Vector3() },
      uIce: { value: new THREE.Color(p.ice) },
      uFire: { value: new THREE.Color(p.fire) },
      uQuake: { value: new THREE.Vector3() },
    };
    Object.assign(photo.uniforms,common);
    this.u = {
      ...common, uWeatherNoise: photo.uniforms.uWeatherNoise,
      uTime: photo.uniforms.uTime, uRadius: photo.uniforms.uRadius,
      uLimit: { value: 10 }, uGrow: { value: 1 }, uPixel: { value: .001 },
    };
    const material = (name: string, vertexShader: string, fragmentShader: string) => new THREE.ShaderMaterial({
      name, vertexShader, fragmentShader, uniforms: this.u,
      blending: THREE.AdditiveBlending, premultipliedAlpha: true, transparent: true,
      depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    });
    const rng = new Rng(mixSeed(seed,0x9da7));
    const rows = hero ? 136 : 42;
    const pos: number[] = [], index: number[] = [];
    for (let i = 0; i <= rows; i++) {
      pos.push(i/rows,-1,0,i/rows,1,0);
      const k = 2*i;
      if (i > 0) index.push(k-2,k,k+1,k-2,k+1,k-1);
    }
    const meridians = Array.from({ length: p.loops },(_,i) => ({
      phi: p.phase + 6.2831853*i/p.loops + rng.range(-.19,.19),
      shell: p.height * (i === 0 ? 1 : rng.range(.67,.997)),
      twist: p.twist*rng.range(.68,1.21),
      crossed: p.variant === 'crossed' && i%2 === 1 ? 1 : 0,
    }));
    const bundles: number[] = [], strands: number[] = [];
    this.layers = hero ? 21 : 6;
    for (let i = 0; i < this.layers; i++) for (const m of meridians) {
      const spread = i < 2 ? 0 : rng.range(-1,1);
      const phase = rng.range(0,6.283);
      bundles.push(m.shell*(1+.13*spread),m.phi+.17*spread,m.twist+.28*spread,m.crossed);
      const width = i === 0 ? .104 : i === 1 ? .014 : rng.range(.0018,.0098);
      const gain = i === 0 ? .213 : i === 1 ? .94 : rng.range(.16,.61);
      strands.push(phase,spread,width,gain);
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setIndex(index);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute('aLoop', new THREE.InstancedBufferAttribute(new Float32Array(bundles),4));
    geo.setAttribute('aStrand', new THREE.InstancedBufferAttribute(new Float32Array(strands),4));
    geo.instanceCount = bundles.length/4;
    this.lines = new THREE.Mesh(geo,material('TwistedFlux',LINE_VERT,LINE_FRAG));
    this.lines.frustumCulled = false;
    this.lines.name = 'TwistedFlux';
    this.lines.renderOrder = 4;
    this.lines.onBeforeRender = (renderer,_scene,cam) => {
      const h = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
      this.u.uPixel.value = 2/Math.max(1,h*cam.projectionMatrix.elements[5]);
    };
    this.wave = null;
    if (hero && p.seismic > 0) {
      this.wave = new THREE.Mesh(new THREE.IcosahedronGeometry(1,22),material('QuakeFront',WAVE_VERT,WAVE_FRAG));
      this.wave.name = 'QuakeFront';
      this.wave.frustumCulled = false;
      this.wave.renderOrder = 5;
    }
  }

  setReveal(t: number): void {
    this.u.uGrow.value = t;
    this.lines.visible = t > .001;
  }

  setLimit(radius: number): void { this.u.uLimit.value = radius; }

  setQuality(level: QualityLevel): void {
    const n = level === 'high' ? 21 : level === 'medium' ? 14 : 8;
    this.lines.geometry.instanceCount = this.params.loops * Math.min(n,this.layers);
  }

  update(time: number): void {
    const p = this.params;
    const t = ((time+p.phase) % p.period);
    const gain = p.seismic * this.u.uGrow.value;
    const peak = THREE.MathUtils.smoothstep(t,0,.29)*Math.exp(-Math.max(0,t-.29)*2.9);
    const front = THREE.MathUtils.smoothstep(t,.21,2.42);
    const glow = THREE.MathUtils.smoothstep(t,.28,.56)*(1.-THREE.MathUtils.smoothstep(t,.67,2.34));
    this.u.uQuake.value.set(peak*gain,front,glow*gain);
    if (this.wave) this.wave.visible = glow*gain > .0001;
  }

  dispose(): void {
    this.lines.geometry.dispose();
    this.lines.material.dispose();
    this.wave?.geometry.dispose();
    this.wave?.material.dispose();
  }
}
