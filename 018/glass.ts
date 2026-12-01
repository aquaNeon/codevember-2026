// GLASS
// old crystal
export const GLASS = {
  ior: 1.66,
  spread: 0.07, // change rainbow width here
  bands: 24,
  wave: 0.039, // change waviness here
  bevel: 0.007,
  absorb: [0.279, 0.189, 0.207],
  contrast: 1.325,
  gain: 2.6, // change patch strength here, 1 is physical
  glow: 0.9, // change halo strength here
  cloud: 2.475, // change cloudiness here
  prism: 0.184, // change how far the wall jumps between faces
  inner: 0.145,
  shade: 0.945,
  bubbles: 0.55,
} as const;
