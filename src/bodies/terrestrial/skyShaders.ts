// Island-local meshes are built directly in the spin frame. The same
// directional key and distance scale as the terrain work in a glass orb.
const SKY = /* glsl */ `
uniform float uTime;
uniform float uBodyScale;
uniform float uPlanetRadius;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uPlanetCenter;
uniform vec3 uSeedOffset;
uniform vec3 uStone;
uniform vec3 uGrass;
uniform vec3 uLeaf;
uniform vec3 uCrown;
uniform vec3 uGlass;
uniform vec3 uSpring;
uniform float uMagic;
uniform float uSprout;
uniform highp sampler3D uWeatherNoise;
float sat1(float f) { return clamp(f,0.,1.); }
// Shadow of the solid world. Even a high hanging garden can spend
// a little longer in sunshine than the ocean directly below it.
float skyDay(vec3 world) {
  vec3 p = (world-uPlanetCenter)/max(.0001,uBodyScale);
  float cosine = dot(normalize(p),uSunDir);
  float tangent = sqrt(max(0.,1.-uPlanetRadius*uPlanetRadius/max(dot(p,p),.001)));
  return smoothstep(-.069,.074,cosine+tangent);
}
`;

export const CRAG_VERT = /* glsl */ `
${SKY}
attribute float aAO;
attribute float aPart;
attribute float aSway;
varying vec3 vPos;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vInfo;
void main() {
  vec3 p = position;
  vec3 n = normal;
  float variation = .52;
#ifdef USE_INSTANCING
  vec3 origin = instanceMatrix[3].xyz;
  float phase = dot(origin,vec3(19.27,16.33,37.56));
  float k = uTime*1.74+phase;
  variation = fract(phase*43.7);
  p.xz += aSway*vec2(sin(k)+.47*sin(k*2.6+.85),cos(k*.76))*.042;
  p.y *= .05+.95*uSprout;
  p = (instanceMatrix*vec4(p,1.)).xyz;
  n = mat3(instanceMatrix)*n;
#endif
  vPos = p;
  vNormal = normalize(mat3(modelMatrix)*n);
  vInfo = vec3(aAO,aPart,variation);
  vec4 wp = modelMatrix*vec4(p,1.);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix*viewMatrix*wp;
}
`;

export const CRAG_FRAG = /* glsl */ `
${SKY}
varying vec3 vPos;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vInfo;
#ifdef SKY_SHADOW
uniform highp sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform vec2 uShadowTexel;
uniform float uShadowOn;
#endif
float mountainShadow(vec3 world, vec3 n) {
  float visibility = 1.;
#ifdef SKY_SHADOW
  vec3 offset = n*uShadowTexel.y*(1.+1.5*(1.-sat1(dot(n,uSunDir))));
  vec3 c = .5+.5*(uShadowMatrix*vec4(world+offset,1.)).xyz;
  c.z -= .00042;
  float lit = textureOffset(uShadowMap,c,ivec2(1,0))+textureOffset(uShadowMap,c,ivec2(-1,0))
    + textureOffset(uShadowMap,c,ivec2(0,1))+textureOffset(uShadowMap,c,ivec2(0,-1));
  visibility = mix(1.,lit*.25,uShadowOn);
#endif
  return visibility;
}

void main() {
  vec3 n = normalize(vNormal);
  vec3 up = normalize(vWorld-uPlanetCenter);
  vec3 v = normalize(cameraPosition-vWorld);
  vec3 q = vPos*5.14 + uSeedOffset*.134;
  float f = length(fwidth(q));
  vec4 t = textureLod(uWeatherNoise,q,0.);
  vec4 m = textureLod(uWeatherNoise,q*3.83+t.bgr*.104,0.);
  vec4 detail = textureLod(uWeatherNoise,q*19.+m.bra*.211,0.);
  float high = 1.-smoothstep(.003,.014,f);
  float day = skyDay(vWorld);
  vec3 plane = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  int part = int(vInfo.y+.5);
  float rim = pow(1.-sat1(dot(n,v)),2.8);
  float wet = 0.;
  vec3 base;
  vec3 glow = vec3(0.);
  if (part==0) {
    n = normalize(mix(n,plane,.65));
    // Broken layers follow altitude, not latitude.
    float strata = length(vPos)*253.+t.r*3.83+1.49*m.b+.58*detail.a*high;
    float band = smoothstep(.11,.94,.44+.43*cos(strata)+.13*cos(strata*3.4));
    float upward = dot(n,up);
    float moss = smoothstep(.48,.72,upward+.44*(m.x-.5)+.62*(t.b-.5));
    float crack = smoothstep(.26,.54,abs(m.r-.5)+.28*abs(t.g-.5));
    base = mix(uStone*.65,vec3(.291,.162,.158),t.y*.94);
    base *= (.48+.76*m.a+.36*band)*(1.-.59*crack);
    base = mix(base,uGrass*.81,moss);
    glow = uGlass*.42*uMagic*crack*crack;
    glow += (.032+.048*day)*mix(uGlass,vec3(.29,.399,.764),.81)*smoothstep(.27,.79,rim);
    wet = .064+.086*band;
  } else if (part==1) {
    float meadow = smoothstep(.33,.72,t.r-.19+.42*m.a);
    base = mix(uGrass,vec3(.052,.164,.071),meadow);
    base *= .74+.52*m.y;
    base += vec3(.48,.33,.046)*smoothstep(.774,.881,detail.y)*high;
  } else if (part==2 || (part==5 && uMagic>.5)) {
    float ray = smoothstep(.12,.88,dot(reflect(-v,n),uSunDir));
    float seam = smoothstep(.54,.76,.46*t.b+.69*m.a);
    vec3 inside = mix(uGlass,uCrown,sat1(.34+.52*dot(n,up)));
    base = inside*(.45+1.32*ray+seam*.36);
    glow = (.17+.77*rim+.43*seam+pow(ray,6.)*.73)*inside;
    wet = 1.93;
  } else if (part==3) {
    base = vec3(.165,.071,.046)*(.41+.99*m.r);
  } else if (part==4 || part==5) {
    float leaf = vInfo.z*.76+(part==5 ? .23 : -.13);
    base = mix(uLeaf,uCrown,sat1(leaf))*(.55+.97*m.b);
    float back = pow(sat1(dot(-uSunDir,v)),3.)*day;
    glow += base*(.34*back+.15*rim*day);
  } else if (part==6) {
    float tile = .5+.5*sin(1730.*length(vPos)+.41*detail.r);
    base = mix(vec3(.019,.041,.092),vec3(.053,.176,.176),tile);
    wet = .38;
  } else if (part==7) {
    base = vec3(.761,.316,.103);
    glow = vec3(1.,.438,.136)*(2.21-day*1.41)*uSprout;
  } else {
    base = vec3(.871,.414,.103);
    wet = 1.56;
    glow = base*.066;
  }
  float nl = dot(n,uSunDir);
  float ao = vInfo.x*(.86+.26*t.z+.54*high*(detail.w-.5));
  float solar = day*mountainShadow(vWorld,n);
  float wrap = sat1(.18+.82*nl);
  vec3 light = uSunColor*(.38+.62*wrap)*wrap*solar;
  float h = dot(up,n)*.5+.5;
  // Cool light reflected by the sea reaches the undersides of cliffs.
  vec3 indirect = mix(vec3(.064,.141,.268),vec3(.268,.337,.461),h);
  indirect *= .52+.63*smoothstep(-.58,.58,dot(up,uSunDir));
  indirect += vec3(.145,.217,.377)*(1.-h)*(.53+.47*day);
  vec3 col = base*ao*(light+indirect);
  float spec = pow(sat1(dot(n,normalize(v+uSunDir))),81.);
  col += wet*solar*(uSunColor*spec+.32*rim*vec3(.56,.81,.96));
  col += glow*ao;
  gl_FragColor = vec4(col,1.);
}
`;

export const FLOW_VERT = /* glsl */ `
attribute vec3 aFlow;
varying vec3 vFlow;
varying vec3 vWorld;
void main() {
  vFlow = aFlow;
  vec4 wp = modelMatrix*vec4(position,1.);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix*viewMatrix*wp;
}
`;

export const FLOW_FRAG = /* glsl */ `
${SKY}
varying vec3 vFlow;
varying vec3 vWorld;
void main() {
  float k = vFlow.y;
  float x = vFlow.x;
  float seed = vFlow.z;
  if (seed < -1.5) {
    float r = length(vFlow.xy);
    vec3 spray = textureLod(uWeatherNoise,vec3(vFlow.xy*.76,seed+uTime*.193),0.).rgb-.5;
    float d = r+.076*spray.r+.028*spray.g;
    float wave = sin(d*43.-uTime*5.7+seed);
    float filterK = 1.-smoothstep(.018,.117,fwidth(d));
    float crest = filterK*smoothstep(.61,.99,wave)*(.36+spray.r);
    float white = 1.-smoothstep(.12,.54,d+spray.g*.32);
    float edge = (1.-smoothstep(.34,.97,d))*(.067+white*.69+crest*.77);
    vec3 c = mix(uSpring,vec3(1.),sat1(.39+.43*white+spray.g));
    gl_FragColor = vec4(c*(.44+1.43*skyDay(vWorld)),edge*smoothstep(.86,.968,uSprout));
    return;
  }
  bool pool = seed < 0.;
  float fall = pool ? 0. : smoothstep(-.121,.11,k);
  vec3 v = normalize(cameraPosition-vWorld);
  vec3 n = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  float day = skyDay(vWorld);
  vec3 uv = pool ? vec3(vFlow.xy*.26,uTime*.054) :
    vec3(.346*x+.046*sin(7.1*k+seed+uTime*2.),k*.484-uTime*.517,seed);
  vec4 noise = textureLod(uWeatherNoise,uv,0.);
  vec3 jitter = textureLod(uWeatherNoise,vec3(uv.x+uv.y,uv.x-uv.y,seed+uTime*.063)*2.47,0.).rgb-.5;
  n = normalize(n+.31*(noise.rag-.5)+.19*jitter);
  vec4 thread = textureLod(uWeatherNoise,uv*vec3(6.3,1.6,1.)+noise.r*.095,0.);
  float fw = fwidth(x);
  float wall = pool ? length(vFlow.xy) : abs(x);
  float split = (noise.r-.5)*.79 + (thread.g-.5)*.49;
  float edge = 1.-smoothstep(.63,.996,wall+split*(.18+.82*fall));
  float strand = mix(.51,smoothstep(.19,.84,thread.b),1.-smoothstep(.038,.21,fw));
  strand = mix(.41+.21*noise.r+.25*jitter.r,strand,.27+.35*fall);
  float spray = smoothstep(.36,.79,noise.g-.19+.45*strand);
  float foam = sat1(.248*fall+spray*(.08+.14*fall)+.246*strand+.21*wall);
  vec3 deep = uSpring*mix(.174,.567,fall);
  vec3 c = mix(deep,vec3(.62,.899,1.),foam*foam);
  vec3 refl = reflect(-v,n);
  float glint = pow(sat1(dot(refl,uSunDir)),59.);
  c *= (.29+day*.77)*(.54+.57*strand+.16*dot(n,uSunDir));
  c += uSpring*(.059+.133*strand)*(.68+uMagic*.49);
  c += day*glint*1.16;
  c += day*vec3(.38,.54,.71)*pow(1.-sat1(abs(dot(v,n))),3.)*(1.-fall);
  float dissolve = smoothstep(.61,1.,k)*sat1(.26+.96*noise.r);
  float alpha = edge*sat1(.966+.53*(strand-.52)*fall-.36*dissolve);
  if (!pool) alpha *= 1.-smoothstep(.871,1.02,k+.037*noise.r-.058*strand);
  float grow = pool ? 1. : smoothstep(k,k+.16,uSprout*1.2);
  gl_FragColor = vec4(c,alpha*grow*uSprout);
}
`;

export const MIST_VERT = /* glsl */ `
${SKY}
uniform float uPixels;
attribute vec3 aTrail;
varying vec4 vTint;
varying float vPetal;
varying float vAngle;
void main() {
  float seed = aTrail.x;
  float r = aTrail.y;
  float kind = aTrail.z;
  vec3 up = normalize(position);
  vec3 right = normalize(vec3(up.z,0.,-up.x)+vec3(.0001,0.,0.));
  vec3 south = cross(right,up);
  float phi = 133.*seed;
  vec3 dir = right*cos(phi)+south*sin(phi);
  float t = fract(seed+uTime*(kind>2.5 ? .236 : .61)+.061*sin(phi));
  float size;
  vec3 p = position;
  bool petal = kind>2.5;
  float alpha = sin(t*3.14159265);
  if (petal) {
    p += r*(right*(.484*t+.091*sin(phi+t*12.))+dir*.306*t+up*(.15-.533*t));
    size = .024*r;
  } else if (kind>1.5) {
    p += r*(dir*.083-up*.149*t);
    size = .014*r;
    alpha *= .47;
  } else {
    p += r*(dir*(.031+.29*t)+up*(t*(1.-t)*(.47+.45*abs(sin(phi)))));
    size = (kind>.5 ? .027 : .29)*r;
    if(kind<.5) alpha *= .17;
  }
  vec4 world = modelMatrix*vec4(p,1.);
  vec4 mv = viewMatrix*world;
  gl_Position = projectionMatrix*mv;
  float w = size*uBodyScale*projectionMatrix[1].y*uPixels*.5/max(.0001,-mv.z);
  gl_PointSize = clamp(w,1.,91.);
  alpha *= min(w,1.)*uSprout;
  float day = skyDay(world.xyz);
  vec3 tint = petal ? vec3(1.,.35,.601) : mix(uSpring,vec3(1.),.57);
  vTint = vec4(tint*(.36+1.36*day),alpha);
  vPetal = petal ? 1. : 0.;
  vAngle = seed*33.+uTime*2.2;
}
`;

export const MIST_FRAG = /* glsl */ `
varying vec4 vTint;
varying float vPetal;
varying float vAngle;
void main() {
  vec2 p = gl_PointCoord*2.-1.;
  if(vPetal>.5) {
    float s = sin(vAngle), c = cos(vAngle);
    p = mat2(c,s,-s,c)*p;
    p.x *= 1.47+.64*abs(c);
  }
  float a = 1.-smoothstep(.019,.99,dot(p,p));
  gl_FragColor = vec4(vTint.rgb,vTint.a*a);
}
`;
