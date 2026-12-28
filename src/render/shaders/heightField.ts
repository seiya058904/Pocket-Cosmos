export const HEIGHT_FIELD_GLSL = /* glsl */ `
#ifdef HEIGHT_FIELD
uniform highp samplerCube uHeightField;
uniform float uHeightFieldInset;

// The shared edge directions are stored at the outer texel centers, not at the
// texture boundary. Inset the two minor components on the selected cube face.
vec2 sampleHeightField(vec3 dir) {
  vec3 a = abs(dir);
  vec3 lookup = dir * uHeightFieldInset;
  if (a.x >= max(a.y, a.z)) lookup.x = dir.x;
  else if (a.y >= a.z) lookup.y = dir.y;
  else lookup.z = dir.z;
  return textureLod(uHeightField, lookup, 0.).rg;
}
#endif
`;
