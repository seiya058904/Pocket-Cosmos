/**
 * Measurable facts about a generated body, filled in by its family's `measure()`. The appraisal
 * turns these into the attributes the player sees, so every number on the appraisal card traces
 * back to something actually present on the body. Fields that don't apply stay 0.
 * All fractions/indices are 0..1 unless stated otherwise.
 */
export interface BodyFeatures {
  /** Claimed physical radius in km (flavour, but consistent with the body type and size). */
  radiusKm: number;
  /** Mass in Earth masses (flavour). */
  massEarths: number;
  /** Mean surface / photosphere temperature in kelvin. */
  temperatureK: number;

  // surface
  oceanFraction: number;
  landFraction: number;
  iceFraction: number;
  /** Vegetated share of the surface (forests, grassland, jungle, alien flora). */
  vegetation: number;
  /** Number of distinct biomes present, normalised (0 = one biome … 1 = every biome). */
  biodiversity: number;
  /** How comfortable the climate is for life. */
  habitability: number;
  /** Mountain relief. */
  relief: number;
  /** Crater density. */
  craters: number;
  /** Volcanic / lava activity. */
  volcanism: number;
  /** Crystal formations. */
  crystals: number;
  /** Atmosphere density. */
  atmosphere: number;
  /** Cloud cover. */
  clouds: number;

  // structures & life
  /** Number of settlements (villages, cities, habitats). */
  settlements: number;
  /** Artificial structures (megastructure completeness, city cover). */
  artifice: number;

  // energy & matter
  /** Luminosity in solar units (stars, discs); 0 for dark bodies. */
  luminosity: number;
  /** Extractable gas / fusion fuel (giants). */
  gasReserve: number;
  /** Strangeness of the physics on display (anomalies). */
  exotic: number;

  // companions
  rings: number;
  moons: number;

  /**
   * Optional family-specific measurements (counts, sub-fractions, e.g. `trees`, `villages`,
   * `rockFraction`) used for appraisal explanations and resources. Plain numbers only.
   */
  extra?: Record<string, number>;
}

export function emptyFeatures(): BodyFeatures {
  return {
    radiusKm: 0,
    massEarths: 0,
    temperatureK: 0,
    oceanFraction: 0,
    landFraction: 0,
    iceFraction: 0,
    vegetation: 0,
    biodiversity: 0,
    habitability: 0,
    relief: 0,
    craters: 0,
    volcanism: 0,
    crystals: 0,
    atmosphere: 0,
    clouds: 0,
    settlements: 0,
    artifice: 0,
    luminosity: 0,
    gasReserve: 0,
    exotic: 0,
    rings: 0,
    moons: 0,
  };
}
