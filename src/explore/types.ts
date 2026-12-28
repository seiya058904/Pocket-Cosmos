import type { FlightCamera } from './cameraArc';
import type * as THREE from 'three';

export type ExploreKind = 'surface' | 'orbital' | 'habitat';
export type ExploreViewMode = 'chase' | 'cockpit';
export type ExploreLightMode = 'follow' | 'natural';

export interface ExploreInputState {
  /** -1 (left) .. +1 (right) */
  turn: number;
  /** -1 (descend / dive) .. +1 (climb / rise) */
  climb: number;
  /** Thruster boost (high-speed cruise). */
  boost: boolean;
  /** Gentle hover-brake (slow sightseeing glide). */
  brake: boolean;
  /** Optional subtle camera look offset from pointer drag (-1..1). */
  lookYaw: number;
  lookPitch: number;
}

export interface ExploreTelemetry {
  kind: ExploreKind;
  modeLabel: string;
  /** Approximate ground clearance in km, or distance to centre for orbits. */
  altitudeKm: number;
  /** Local heading in degrees clockwise from north. */
  heading: number;
  /** 0..1 normalized altitude within the allowed flight band. */
  altitudeNorm: number;
  /** 0..1 normalized speed indicator (cruise ~0.55, boost ~1.0, brake ~0.22). */
  speedNorm: number;
  /** Smoothed 0..1 boost state. */
  boost: number;
  overWater: boolean;
  overLava: boolean;
  nearestLandmark: string | null;
  /** Unavailable when absent. Null while the pilot has manual control. */
  guideTarget?: string | null;
  viewMode: ExploreViewMode;
  lightMode: ExploreLightMode;
  lightSupported: boolean;
  pureView: boolean;
}

export interface FlightAudioState {
  /** 0..1 normalized airspeed / cruise speed. */
  speed: number;
  /** 0..1 boost thrust. */
  boost: number;
  /** 0..1 altitude fraction (low = stronger wind/surface presence). */
  altitude: number;
  /** 0..1 atmospheric density (0 in vacuum / orbital space). */
  atmospheric: number;
  /** Signed bank, positive for a right turn. */
  bank?: number;
  /** Near-field sound under the craft. */
  surface?: 'water' | 'lava' | 'cloud' | 'hull';
  presence?: number;
}

export interface ExploreSession {
  readonly kind: ExploreKind;
  readonly modeLabel: string;
  readonly telemetry: ExploreTelemetry;

  setViewMode(mode: ExploreViewMode): void;
  toggleGuide?(): void;
  setLightMode(mode: ExploreLightMode): void;
  /** 0 = orbital framing (before dive / after pullout), 1 = full active flight camera. */
  setDiveBlend(t: number): void;
  readonly flightCamera: FlightCamera;
  syncOrbitPose(camPos: THREE.Vector3, camUp: THREE.Vector3, fov: number, orientation?: THREE.Quaternion): void;
  /** Advance simulation and apply camera framing for this frame. */
  update(
    time: number,
    dt: number,
    input: ExploreInputState,
    camera: THREE.PerspectiveCamera,
    viewportW: number,
    viewportH: number,
  ): void;
  /** Current synthesized audio modulation parameters. */
  audioState(): FlightAudioState;
  /** Release all GPU resources, listeners, and restore any temporary body state. */
  dispose(): void;
}
