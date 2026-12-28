import { NOISE_GLSL } from '../../render/shaders/noise';
import { COMMON, ENGRAVING, LIGHT } from './glsl';
import { HABITAT_LAND } from './habitat';

/** All interior elements are in a drum's rotating frame, with +Y pointing
 * down its long axis and "up" toward the daylight tube. */
const FIELD = /* glsl */ `
uniform highp sampler3D uWeatherNoise;
uniform float uDetail;
uniform float uRadius;
uniform float uHalf;
uniform float uRibs;
uniform float uRivers;
uniform float uCities;
uniform float uLife;
uniform vec3 uNoiseOff;
vec4 cellsAt(vec3 p) { return textureLod(uWeatherNoise,p,0.); }
vec3 landscape(vec3 p, vec2 st) {
  vec3 q = vec3(p.xz/uRadius*.57,p.y*1.07)+uNoiseOff;
  vec4 a = cellsAt(q*.68);
  vec4 b = cellsAt(q*1.38+a.agb*.11);
  float x = st.x*2.-1.;
  float wave = .173*sin(st.y*15.+uNoiseOff.z*19.) + .072*sin(st.y*41.+a.b*1.63) + (b.g-.5)*.19;
  float river = abs(x-wave)-uRivers*(.41+1.04*a.g);
  float shore = smoothstep(-.04,.39,river);
  float bank = smoothstep(.53,.71,abs(x));
  float h = shore*(.003+.051*max(0.,a.r+b.r*.7-.56));
  h = mix(h,.018,bank);
  return vec3(h,river,a.b);
}
`;

const PALETTE = /* glsl */ `
uniform vec3 uFrame;
uniform vec3 uGlow;
uniform vec3 uPanel;
uniform vec3 uSheen;
uniform float uGlowAmt;
uniform float uFade;
`;

const SHADOW = /* glsl */ `
#ifdef CABIN_SHADOW
uniform highp sampler2DShadow uSunDepth;
uniform mat4 uSolarView;
#endif
float solar(vec3 p, vec3 n) {
  float visibility = 1.;
#ifdef CABIN_SHADOW
  vec3 off = uScale*(n*.0027+uSunDir*.0029);
  vec3 t = (uSolarView*vec4(p+off,1.)).xyz*.5+.5;
  if (all(lessThan(abs(t-.5),vec3(.5)))) {
    visibility = .25*(textureOffset(uSunDepth,t,ivec2(0,-1))+textureOffset(uSunDepth,t,ivec2(0,1))
              + textureOffset(uSunDepth,t,ivec2(-1,0))+textureOffset(uSunDepth,t,ivec2(1,0)));
  }
#endif
  return visibility;
}
`;

// Pressure hulls are lathed around the docking axis. Unroll their
// circumference so the engraving continues around both curved lips.
export const HULL_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${ENGRAVING}
${PALETTE}
${SHADOW}
uniform float uRadius;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vN;
varying float vPart;
varying float vAO;
void main() {
  vec3 n = normalize(vN)*(gl_FrontFacing ? 1. : -1.);
  vec3 v = normalize(cameraPosition-vWorld);
  int part = int(vPart+.5);
  float r = length(vLocal.xz)/uRadius;
  float az = atan(vLocal.z, vLocal.x+1.e-7)*.15915494;
  vec2 polar = vec2(az*48.,12.*r+vLocal.y*11.);
  float f = pow(1.-sat(dot(n,v)),3.);
  float incidence = starIncidence(n,vWorld);
  vec3 c;
  if (part == 7) {
    float band = aaLines(vLocal.y*11.,.034);
    c = vec3(1.,.812,.604)*uGlowAmt*(3.56-1.87*f-1.45*band);
  } else if (part == 2 || part == 5) {
    c = (part==2 ? mix(uGlow,vec3(.21,.69,1.),.29) : vec3(1.,.623,.265))*uGlowAmt;
    c *= (2.01+.92*f)*(.91+.36*aaLines(az*24.+uTime*1.84,.15));
  } else {
    vec3 base = part==1 ? mix(uPanel,vec3(.018,.072,.14),.68) :
                part==3 ? vec3(.032,.041,.074) :
                part==4 ? vec3(.55,.48,.36) : mix(uFrame,vec3(.263,.301,.349),.42);
    vec3 dir = normalize(cross(n,vec3(.01,1.,.006))+.00001);
    c = frameLit(base,n,v,dir);
    c = mix(c,keyLit(base,n,v,aaShin(n,113.),.89),.42);
    float sunlight = solar(vWorld,n);
    c *= vAO*(.27+.73*sunlight);
    c += base*(.052+.56*incidence*uStarPower);
    vec3 env = studioEnv(reflect(-v,n),.18);
    // Broad end plates can reflect the entire studio key at once.
    // Compress the peak, retaining the colour of the alloy and its seams.
    c += env*(.12+.56*f);
    c /= 1. + (.64 + .42*smoothstep(.4,.56,r))*max(max(c.r,c.g),c.b);
    if (part == 6 || part == 1) {
      vec2 uv = r>.53 && abs(vLocal.y)>.72 ? vec2(az*64.,r*19.) : vLocal.xy*vec2(17.,31.);
      float cell = max(aaLines(uv.x,.019),aaLines(uv.y,.052));
      float lines = aaLines(uv.x*5.,.072);
      float tint = .54+.45*cos(6.28*dot(n,v));
      c *= .68+.29*aaLines(uv.x,.38);
      c += mix(vec3(.02,.041,.079),uSheen*.118,tint)+.065*lines;
      c *= 1.-.71*cell;
      c += cell*.12*uFrame;
      if (part==6) c += env*1.51;
    } else if (r>.45 && part!=3) {
      vec3 trim = mix(base,uSheen,.38);
      c = plate(polar,c,trim,uGlow*.38*uGlowAmt,uTime*.32);
      float rib = aaLines(polar.x*.25,.034);
      c *= 1.-rib*.34;
      c += .066*rib*uFrame;
    }
  }
  gl_FragColor = vec4(c*uFade,1.);
}
`;

export const BAND_VERT = /* glsl */ `
${COMMON}
${FIELD}
varying vec2 vUV;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vAxis;
varying vec3 vLocal;
void main() {
  vec3 n = normalize(vec3(-position.x,0.,-position.z));
  vec3 terrain = landscape(position,uv);
  vec3 p = position + n*(uRadius*terrain.x);
  vUV = uv;
  vLocal = position;
  vAxis = normalize(modelMatrix[1].xyz);
  vN = normalize(mat3(modelMatrix)*n);
  vec4 wp = modelMatrix*vec4(p,1.);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix*viewMatrix*wp;
}
`;
export const BAND_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${ENGRAVING}
${FIELD}
${PALETTE}
${SHADOW}
${NOISE_GLSL}
${HABITAT_LAND}
varying vec2 vUV;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vAxis;
varying vec3 vLocal;
void main() {
  vec3 v = normalize(cameraPosition-vWorld);
  vec3 n = normalize(vN);
  vec2 uv = vUV;
  vec2 segments = uv*vec2(5.,uRibs);
  if (!gl_FrontFacing) {
    // Outside, see insulated pressure panels, inset glazed galleries
    // and the running lights of the long-distance transport lines.
    n = -n;
    vec3 c = frameLit(mix(uFrame,vec3(.70,.77,.86),.72),n,v,vAxis);
    float r = abs(uv.x-.5);
    float spine = 1.-smoothstep(.078,.084,r);
    float inset = max(spine, smoothstep(.32,.33,r)-smoothstep(.42,.43,r));
    vec3 coat = keyLit(uPanel,n,v,81.,.62);
    c = mix(c,coat*.72+.38*uSheen*pow(1.-sat(dot(v,n)),2.),inset);
    c *= .33+.67*solar(vWorld,n);
    c = plate(segments*vec2(1.74,3.),c,uFrame,uGlow*.39,uTime*.11);
    float line = aaLines((r+.054)*5.7,.023);
    float drive = aaLines(segments.y*8.-uTime*1.14,.28);
    c += uGlow*uGlowAmt*(.47+1.98*drive)*line;
    c += uSheen*.24*inset*aaLines(segments.y*9.,.12);
    gl_FragColor = vec4(c*uFade,1.);
    return;
  }
  vec3 world = vLocal;
  vec3 field = landscape(world,uv);
  vec3 q = world*vec3(2.3,1.12,2.3)+uNoiseOff;
  float fw = length(fwidth(q));
  vec4 detail = crags(q*1.16,fw);
  vec4 small = cellsAt(q*17.+detail.x);
  float bank = abs(uv.x-.5)*2.;
  float shore = field.y + detail.x*.62;
  float edge = max(.005,fwidth(shore)*.85);
  float land = smoothstep(-edge,edge,shore);
  float rock = smoothstep(.018,.045,field.x+detail.x*.063);
  float trees = smoothstep(.27,.79,field.z+detail.y*.58+.22*detail.w);
  vec3 meadow = mix(vec3(.234,.251,.055),vec3(.17,.437,.094),uLife);
  vec3 slope = mix(meadow,vec3(.018,.123,.061),trees);
  slope = mix(slope,vec3(.32,.277,.22),rock);
  vec4 leaves = cellsAt(q*56.3+small.bra*.28);
  float micro = aaKeep(fw*370.);
  float tuft = .39*(small.b-.5) + .47*(leaves.r-.5)*micro;
  slope *= (.69+.55*small.g+tuft) * .72;
  slope += vec3(.093,.182,.027)*tuft*tuft;
  vec2 farm = uv*vec2(31.,63.);
  float terraces = max(aaLines(farm.x,.062),aaLines(farm.y,.029));
  float crop = hash11(floor(farm.x)*7.38+floor(farm.y));
  float belt = smoothstep(.35,.56,bank)*(1.-smoothstep(.62,.71,bank));
  slope = mix(slope,mix(vec3(.142,.269,.048),vec3(.35,.274,.056),crop)*(.38+.66*crop+.38*tuft) * (1.-.67*terraces),belt*aaKeep(length(fwidth(farm))));
  vec3 water = mix(vec3(.002,.034,.102),vec3(.011,.234,.296),smoothstep(-.16,0.,shore));
  float beach = 1.-smoothstep(.002,.035,abs(shore));
  vec3 albedo = mix(water,slope,land);
  albedo = mix(albedo,vec3(.72,.66,.427),beach*land);
  vec3 ripple = cellsAt(q*14.24 + vec3(.011,.034,.046)*uTime).rbg-.5;
  ripple += (cellsAt(q*vec3(32.,92.,32.) + vec3(0.,-.096,.016)*uTime).bar-.5)*.61*aaKeep(fw*162.);
  vec3 plane = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  float height = uRadius * (.024*detail.x + .0022*detail.y + .0014*tuft);
  vec3 terrainN = reliefNormal(normalize(mix(n,plane,.64)),vWorld,height);
  n = normalize(mix(n+.36*ripple,terrainN,land));
  float facing = sat(dot(n,v));
  float diurnal = smoothstep(-.67,.22,dot(vN,uSunDir)+.25);
  float axial = sat(dot(n,vN));
  float shade = 1.-.16*aaLines(segments.y,.033);
  float sun = .31 + 1.07*diurnal*(.19+.81*solar(vWorld,n));
  vec3 col = albedo*(.31 + sun*(.55+.38*axial+.27*sat(dot(n,uSunDir))))*shade;
  float spec = pow(sat(dot(reflect(-v,n),normalize(vN+.21*vAxis))),64.);
  vec3 refl = reflect(-v,n);
  float lightband = exp(-143.*pow(abs(dot(refl,cross(vN,vAxis))),2.));
  float shimmer = (.36+.41*lightband)*pow(1.-facing,2.7) + .84*spec;
  col += vec3(.41,.78,1.)*shimmer*(1.-land);
  float avenue = smoothstep(.575,.657,bank);
  vec3 lamps = settlements(q*1.76,uv*vec2(.5,1.4),.16,.1,avenue,fw);
  float lane = aaLines((bank-.629)*2.21,.013)*smoothstep(.55,.59,bank);
  float train = aaLines(uv.y*4.15-uTime*.68*sign(uv.x-.5),.044);
  col = mix(col,col*.08+vec3(.025,.034,.048),avenue*.94);
  col += lamps * (.16+.82*(1.-diurnal)) * uCities;
  col += lane*(uGlow*.26 + train*vec3(3.6,1.86,.46));
  col *= 1.-.42*smoothstep(.71,.96,bank);
  float haze = 1.-exp(-.39*length(cameraPosition-vWorld)/uScale);
  col = mix(col,vec3(.20,.366,.623),.18*haze);
  gl_FragColor = vec4(col*uFade,1.);
}
`;

export const TOWER_VERT = /* glsl */ `
${COMMON}
uniform float uRadius;
uniform float uRaised;
attribute vec4 aLayout;
attribute vec3 aSize;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vLocal;
varying vec3 vInfo;
void main() {
  vec3 up = vec3(-cos(aLayout.x),0.,-sin(aLayout.x));
  vec3 right = vec3(-up.z,0.,up.x);
  vec3 axis = vec3(0.,1.,0.);
  float h = aLayout.z * uRaised;
  vec3 base = vec3(0.,aLayout.y,0.)-up*(uRadius*.989);
  vec3 p = base + axis*(aSize.y*position.z) + right*(aSize.x*position.x) + up*(h*(position.y+.5));
  vec4 wp = modelMatrix*vec4(p,1.);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix)*(right*normal.x+axis*normal.z+up*normal.y));
  vLocal = position;
  vInfo = vec3(aSize.z,aLayout.w,aLayout.z/uRadius);
  gl_Position = projectionMatrix*viewMatrix*wp;
}
`;

export const TOWER_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${PALETTE}
${SHADOW}
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vLocal;
varying vec3 vInfo;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition-vWorld);
  vec3 base = mix(vec3(.024,.048,.069),vec3(.294,.317,.369),vInfo.x);
  vec3 c = keyLit(base,n,v,68.,.61)*(.22+.78*solar(vWorld,n));
  float rim = pow(1.-sat(dot(n,v)),3.);
  float sill = aaLines(vLocal.y*6.31,.066);
  vec3 reflected = studioEnv(reflect(-v,n),.23);
  float ambient = sat(dot(n,normalize(uStarPos-vWorld)));
  c += reflected*(.16+.49*rim) + base*(.04+.39*ambient);
  c *= (.62+.38*smoothstep(-.45,.31,vLocal.y))*(1.-.28*sill);
  vec2 grid = vec2((vLocal.x+vLocal.z)*3.,vLocal.y*(8.+95.*vInfo.z));
  float lamp = (1.-aaLines(grid.x,.146))*aaLines(grid.y,.307);
  float mask = aaKeep(length(fwidth(grid)));
  float lit = hash11(vInfo.y*33.+floor(grid.x)*3.+floor(grid.y));
  float win = lamp*(1.-smoothstep(.455,.48,abs(vLocal.y)))*mix(.52,smoothstep(.34,.59,lit),mask);
  c += mix(vec3(.41,.79,1.),vec3(1.,.52,.21),step(.63,vInfo.y)) * win * .68;
  c += .27*uFrame*(1.-smoothstep(.0,.028,abs(vLocal.y-.324)));
  c += .34*uGlow*smoothstep(.46,.499,vLocal.y)*step(.084,vInfo.z);
  gl_FragColor = vec4(c*uFade,1.);
}
`;

export const GROVE_VERT = /* glsl */ `
${COMMON}
${FIELD}
attribute vec4 aGrove;
uniform vec2 uAngle;
uniform float uRaised;
varying vec3 vTree;
void main() {
  float a = (aGrove.z+(aGrove.x-.5)*uAngle.x)*uAngle.y;
  vec3 up = vec3(-cos(a),0.,-sin(a));
  vec3 right = vec3(-up.z,0.,up.x);
  vec3 axis = vec3(0.,1.,0.);
  vec3 root = vec3(0.,(2.*aGrove.y-1.)*uHalf,0.)-up*uRadius;
  vec3 field = landscape(root,aGrove.xy);
  float grow = smoothstep(.019,.137,field.y)*uRaised;
  float h = (.015+.027*aGrove.w)*grow;
  vec3 offset = (.21+.09*fract(aGrove.w*56.1))*h*(right*position.x+axis*position.z);
  offset += up*(field.x-.004+h*(position.y+.5));
  vec3 n = normalize(mat3(modelMatrix)*(right*normal.x+axis*normal.z+up*normal.y));
  float light = .16+.58*sat(dot(n,uSunDir))+.42*(position.y+.5);
  vec3 canopy = mix(vec3(.018,.094,.052),vec3(.164,.309,.024),fract(aGrove.w*25.));
  vTree = light*mix(vec3(.044,.021,.006),canopy,max(step(.161,length(position.xz)),step(.019,position.y)));
  gl_Position = projectionMatrix*modelViewMatrix*vec4(root+offset*uRadius,1.);
}
`;
export const GROVE_FRAG = /* glsl */ `
varying vec3 vTree;
void main() { gl_FragColor = vec4(vTree,1.); }
`;

export const GLASS_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUV;
void main() {
  vec4 wp = modelMatrix*vec4(position,1.);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix)*normal);
  vUV = uv;
  gl_Position = projectionMatrix*viewMatrix*wp;
}
`;
export const GLASS_FRAG = /* glsl */ `
${COMMON}
${LIGHT}
${PALETTE}
uniform float uRibs;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUV;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition-vWorld);
  float rim = pow(1.-sat(abs(dot(n,v))),3.);
  vec3 env = studioEnv(reflect(-v,n),.148);
  vec2 uv = vUV * vec2(52.,3.*uRibs);
  float glass = max(aaLines(uv.x,.008),aaLines(uv.y,.012));
  float sun = pow(sat(dot(reflect(-v,n),uSunDir)),56.);
  float haze = .026+.24*rim+.346*sun+.106*glass;
  vec3 c = mix(uSheen,vec3(.561,.816,1.),.69)*(.41+1.17*rim+.67*glass)+env*.86;
  gl_FragColor = vec4(c,uFade*haze);
}
`;
