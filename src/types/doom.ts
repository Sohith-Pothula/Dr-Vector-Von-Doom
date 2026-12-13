export type TransformationPhase = 'normal' | 'transforming' | 'doom';

export type SpellType = 'none' | 'shield' | 'beam' | 'vortex' | 'rift';

export interface Point2D {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface TrackedHand {
  handedness: 'Left' | 'Right';
  /** True anatomical right hand taking camera mirroring into account */
  isUserRightHand: boolean;
  landmarks: Point2D[];
  palmCenter: Point2D;
  wrist: Point2D;
  thumbTip: Point2D;
  indexTip: Point2D;
  middleTip: Point2D;
  spell: SpellType;
  confidence: number;
}

export interface TrackedBody {
  hasPose: boolean;
  nose: Point2D;
  leftEye: Point2D;
  rightEye: Point2D;
  leftEar: Point2D;
  rightEar: Point2D;
  leftShoulder: Point2D;
  rightShoulder: Point2D;
  leftElbow: Point2D;
  rightElbow: Point2D;
  leftWrist: Point2D;
  rightWrist: Point2D;
  leftHip: Point2D;
  rightHip: Point2D;
  leftKnee: Point2D;
  rightKnee: Point2D;
  shoulderWidth: number;
  torsoHeight: number;
  headScale: number;
  headRoll: number;
  headYaw: number;
}

export interface SnapEvent {
  timestamp: number;
  x: number;
  y: number;
  source: 'visual' | 'audio+visual' | 'manual';
}

export interface ActiveSpellState {
  leftSpell: SpellType;
  rightSpell: SpellType;
  combinedSpell: SpellType;
  intensity: number;
}
