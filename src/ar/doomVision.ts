import {
  FilesetResolver,
  HandLandmarker,
  NormalizedLandmark,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import { Point2D, SpellType, TrackedBody, TrackedHand } from '../types/doom';

interface HandSnapSample {
  t: number;
  pinchRatio: number;
  middleY: number;
}

export interface VisionProcessResult {
  body: TrackedBody | null;
  hands: TrackedHand[];
  rightHandVisualSnap: boolean;
  rightHandPinchActive: boolean;
  rightHandPos: Point2D | null;
  segmentationCanvas: HTMLCanvasElement | null;
}

export class DoomVisionTracker {
  private poseLandmarker: PoseLandmarker | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private isReady = false;
  private lastVideoTime = -1;

  private maskCanvas: HTMLCanvasElement | null = null;
  private maskCtx: CanvasRenderingContext2D | null = null;
  private maskImgData: ImageData | null = null;
  private maskU32: Uint32Array | null = null;
  private lastSegmentationCanvas: HTMLCanvasElement | null = null;

  // Cached last tracking results so 60fps render ticks between 30fps webcam frames never flicker
  private lastBody: TrackedBody | null = null;
  private lastHands: TrackedHand[] = [];
  private lastRightHandPinchActive = false;
  private lastRightHandPos: Point2D | null = null;
  private lastPoseAt = 0;

  // Rolling history for visual right-hand snap detection
  private snapHistory: HandSnapSample[] = [];
  private lastSnapAt = 0;

  public async init(): Promise<void> {
    if (this.isReady) return;

    const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');

    const [pose, hand] = await Promise.all([
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/models/pose_landmarker_lite.task',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
        outputSegmentationMasks: true,
      }).catch(() =>
        PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: '/mediapipe/models/pose_landmarker_lite.task',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          outputSegmentationMasks: true,
        })
      ),
      HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/models/hand_landmarker.task',
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      }).catch(() =>
        HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: '/mediapipe/models/hand_landmarker.task',
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
        })
      ),
    ]);

    this.poseLandmarker = pose;
    this.handLandmarker = hand;
    this.isReady = true;
  }

  public dispose(): void {
    this.poseLandmarker?.close();
    this.handLandmarker?.close();
    this.poseLandmarker = null;
    this.handLandmarker = null;
    this.isReady = false;
  }

  public processVideoFrame(
    video: HTMLVideoElement,
    timestampMs: number,
    mirrored: boolean
  ): VisionProcessResult {
    if (!this.isReady || !this.poseLandmarker || !this.handLandmarker || video.readyState < 2) {
      return {
        body: this.lastBody,
        hands: this.lastHands,
        rightHandVisualSnap: false,
        rightHandPinchActive: this.lastRightHandPinchActive,
        rightHandPos: this.lastRightHandPos,
        segmentationCanvas: this.lastSegmentationCanvas,
      };
    }

    if (video.currentTime === this.lastVideoTime) {
      return {
        body: this.lastBody,
        hands: this.lastHands,
        rightHandVisualSnap: false,
        rightHandPinchActive: this.lastRightHandPinchActive,
        rightHandPos: this.lastRightHandPos,
        segmentationCanvas: this.lastSegmentationCanvas,
      };
    }
    this.lastVideoTime = video.currentTime;

    // Interleave heavy Pose+Segmentation (~18Hz) so every frame isn't blocked by both models
    const shouldRunPose = timestampMs - this.lastPoseAt >= 52 || !this.lastSegmentationCanvas;
    const poseResult = shouldRunPose ? this.poseLandmarker.detectForVideo(video, timestampMs) : null;
    const handResult = this.handLandmarker.detectForVideo(video, timestampMs);

    if (poseResult) {
      this.lastPoseAt = timestampMs;
      if (poseResult.segmentationMasks && poseResult.segmentationMasks.length > 0) {
        const seg = poseResult.segmentationMasks[0];
        const mw = seg.width;
        const mh = seg.height;
        if (mw > 0 && mh > 0) {
          const floats = seg.getAsFloat32Array();
          if (!this.maskCanvas) {
            this.maskCanvas = document.createElement('canvas');
            this.maskCtx = this.maskCanvas.getContext('2d');
          }
          if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
            this.maskCanvas.width = mw;
            this.maskCanvas.height = mh;
            this.maskImgData = this.maskCtx!.createImageData(mw, mh);
            this.maskU32 = new Uint32Array(this.maskImgData.data.buffer);
          }
          const u32 = this.maskU32!;
          for (let y = 0; y < mh; y++) {
            const rowOffset = y * mw;
            if (mirrored) {
              for (let x = 0; x < mw; x++) {
                const conf = floats[rowOffset + (mw - 1 - x)];
                const a = conf <= 0.34 ? 0 : conf >= 0.66 ? 255 : ((conf - 0.34) * 796) | 0;
                u32[rowOffset + x] = (a << 24) | 0x00ffffff;
              }
            } else {
              for (let x = 0; x < mw; x++) {
                const conf = floats[rowOffset + x];
                const a = conf <= 0.34 ? 0 : conf >= 0.66 ? 255 : ((conf - 0.34) * 796) | 0;
                u32[rowOffset + x] = (a << 24) | 0x00ffffff;
              }
            }
          }
          this.maskCtx!.putImageData(this.maskImgData!, 0, 0);
          this.lastSegmentationCanvas = this.maskCanvas;
        }
      }
    }

    const mapPt = (lm: NormalizedLandmark): Point2D => ({
      x: mirrored ? 1 - lm.x : lm.x,
      y: lm.y,
      z: lm.z,
      visibility: lm.visibility,
    });

    let body: TrackedBody | null = this.lastBody;
    if (poseResult && poseResult.landmarks && poseResult.landmarks.length > 0) {
      const p = poseResult.landmarks[0];
      const nose = mapPt(p[0]);
      const leftEye = mapPt(p[2]);
      const rightEye = mapPt(p[5]);
      const leftEar = mapPt(p[7]);
      const rightEar = mapPt(p[8]);
      const leftShoulder = mapPt(p[11]);
      const rightShoulder = mapPt(p[12]);
      const shoulderWidth = Math.max(
        0.16,
        Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y)
      );

      const rawLeftElbow = mapPt(p[13]);
      const rawRightElbow = mapPt(p[14]);
      const rawLeftWrist = mapPt(p[15]);
      const rawRightWrist = mapPt(p[16]);
      const rawLeftHip = mapPt(p[23]);
      const rawRightHip = mapPt(p[24]);
      const leftKnee = mapPt(p[25]);
      const rightKnee = mapPt(p[26]);

      // Synthesize clean anatomical torso & arm positions when lower body is below laptop webcam frame
      const leftHip: Point2D =
        (rawLeftHip.visibility ?? 0) > 0.42 && rawLeftHip.y > leftShoulder.y + shoulderWidth * 0.55
          ? rawLeftHip
          : {
              x: leftShoulder.x + (rightShoulder.x - leftShoulder.x) * 0.06,
              y: leftShoulder.y + shoulderWidth * 1.48,
              visibility: 0.85,
            };
      const rightHip: Point2D =
        (rawRightHip.visibility ?? 0) > 0.42 && rawRightHip.y > rightShoulder.y + shoulderWidth * 0.55
          ? rawRightHip
          : {
              x: rightShoulder.x - (rightShoulder.x - leftShoulder.x) * 0.06,
              y: rightShoulder.y + shoulderWidth * 1.48,
              visibility: 0.85,
            };

      const sDir = rightShoulder.x >= leftShoulder.x ? 1 : -1;
      const leftElbow: Point2D =
        (rawLeftElbow.visibility ?? 0) > 0.35
          ? rawLeftElbow
          : {
              x: leftShoulder.x - sDir * shoulderWidth * 0.16,
              y: leftShoulder.y + shoulderWidth * 0.72,
              visibility: 0.75,
            };
      const rightElbow: Point2D =
        (rawRightElbow.visibility ?? 0) > 0.35
          ? rawRightElbow
          : {
              x: rightShoulder.x + sDir * shoulderWidth * 0.16,
              y: rightShoulder.y + shoulderWidth * 0.72,
              visibility: 0.75,
            };
      const leftWrist: Point2D =
        (rawLeftWrist.visibility ?? 0) > 0.32
          ? rawLeftWrist
          : {
              x: leftElbow.x - sDir * shoulderWidth * 0.06,
              y: leftElbow.y + shoulderWidth * 0.68,
              visibility: 0.7,
            };
      const rightWrist: Point2D =
        (rawRightWrist.visibility ?? 0) > 0.32
          ? rawRightWrist
          : {
              x: rightElbow.x + sDir * shoulderWidth * 0.06,
              y: rightElbow.y + shoulderWidth * 0.68,
              visibility: 0.7,
            };

      const torsoHeight = Math.max(
        shoulderWidth * 1.35,
        Math.hypot(
          (leftHip.x + rightHip.x) * 0.5 - (leftShoulder.x + rightShoulder.x) * 0.5,
          (leftHip.y + rightHip.y) * 0.5 - (leftShoulder.y + rightShoulder.y) * 0.5
        )
      );
      const earDist = Math.hypot(rightEar.x - leftEar.x, rightEar.y - leftEar.y);
      const eyeDx = rightEye.x - leftEye.x;
      const eyeDy = rightEye.y - leftEye.y;
      const headRoll = Math.atan2(eyeDy, eyeDx) - (eyeDx < 0 ? Math.PI : 0);
      const eyeMidX = (leftEye.x + rightEye.x) * 0.5;
      const headYaw = Math.max(-1, Math.min(1, (nose.x - eyeMidX) / Math.max(0.03, earDist * 0.45)));

      body = {
        hasPose: true,
        nose,
        leftEye,
        rightEye,
        leftEar,
        rightEar,
        leftShoulder,
        rightShoulder,
        leftElbow,
        rightElbow,
        leftWrist,
        rightWrist,
        leftHip,
        rightHip,
        leftKnee,
        rightKnee,
        shoulderWidth,
        torsoHeight,
        headScale: Math.max(0.08, earDist),
        headRoll: Math.max(-0.55, Math.min(0.55, headRoll)),
        headYaw,
      };
    }

    const hands: TrackedHand[] = [];
    let rightHandVisualSnap = false;
    let rightHandPinchActive = false;
    let rightHandPos: Point2D | null = null;

    if (handResult.landmarks && handResult.landmarks.length > 0) {
      handResult.landmarks.forEach((rawLms, idx) => {
        const lms = rawLms.map(mapPt);
        const wrist = lms[0];
        const thumbTip = lms[4];
        const indexTip = lms[8];
        const middleTip = lms[12];
        const middleMcp = lms[9];

        const palmCenter: Point2D = {
          x: (wrist.x + lms[5].x + lms[9].x + lms[13].x + lms[17].x) / 5,
          y: (wrist.y + lms[5].y + lms[9].y + lms[13].y + lms[17].y) / 5,
        };

        const rawHandedness = handResult.handednesses?.[idx]?.[0]?.categoryName ?? 'Right';
        const confidence = handResult.handednesses?.[idx]?.[0]?.score ?? 0.8;

        // Anatomically verify user's RIGHT hand via Pose wrists or screen position relative to head
        let isUserRightHand: boolean;
        if (body && body.hasPose && (body.rightWrist.visibility ?? 0) > 0.35) {
          const distToRight = Math.hypot(wrist.x - body.rightWrist.x, wrist.y - body.rightWrist.y);
          const distToLeft = Math.hypot(wrist.x - body.leftWrist.x, wrist.y - body.leftWrist.y);
          isUserRightHand = distToRight < distToLeft;
        } else if (body && body.hasPose) {
          // In mirrored selfie view, user's right hand sits on viewer's right (>= nose.x - margin)
          isUserRightHand = mirrored ? palmCenter.x >= body.nose.x - 0.1 : palmCenter.x <= body.nose.x + 0.1;
        } else {
          // Without pose, check MediaPipe handedness OR single raised hand on right side of frame
          isUserRightHand =
            rawHandedness === 'Left' ||
            (handResult.landmarks.length === 1 && (mirrored ? palmCenter.x > 0.42 : palmCenter.x < 0.58));
        }

        const spell = this.classifyHandSpell(lms);

        hands.push({
          handedness: rawHandedness === 'Left' ? 'Left' : 'Right',
          isUserRightHand,
          landmarks: lms,
          palmCenter,
          wrist,
          thumbTip,
          indexTip,
          middleTip,
          spell,
          confidence,
        });

        if (isUserRightHand) {
          rightHandPos = palmCenter;
          const palmScale = Math.max(0.03, Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y));
          const pinchDistMiddle = Math.hypot(thumbTip.x - middleTip.x, thumbTip.y - middleTip.y);
          const pinchDistIndex = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
          const pinchRatio = Math.min(pinchDistMiddle, pinchDistIndex * 1.1) / palmScale;

          if (pinchRatio < 0.48) {
            rightHandPinchActive = true;
          }

          if (this.detectSnapGesture(timestampMs, pinchRatio, middleTip.y / palmScale)) {
            rightHandVisualSnap = true;
          }
        }
      });
    } else {
      this.snapHistory = this.snapHistory.filter((s) => timestampMs - s.t < 460);
    }

    poseResult?.close();

    this.lastBody = body;
    this.lastHands = hands;
    this.lastRightHandPinchActive = rightHandPinchActive;
    this.lastRightHandPos = rightHandPos;

    return {
      body,
      hands,
      rightHandVisualSnap,
      rightHandPinchActive,
      rightHandPos,
      segmentationCanvas: this.lastSegmentationCanvas,
    };
  }

  private detectSnapGesture(nowMs: number, pinchRatio: number, normMiddleY: number): boolean {
    this.snapHistory.push({ t: nowMs, pinchRatio, middleY: normMiddleY });
    this.snapHistory = this.snapHistory.filter((s) => nowMs - s.t <= 480);

    if (nowMs - this.lastSnapAt < 1100 || this.snapHistory.length < 3) {
      return false;
    }

    let minRecentPinch = Infinity;
    let minPinchIndex = -1;
    for (let i = 0; i < this.snapHistory.length - 1; i++) {
      if (this.snapHistory[i].pinchRatio < minRecentPinch) {
        minRecentPinch = this.snapHistory[i].pinchRatio;
        minPinchIndex = i;
      }
    }

    if (minRecentPinch < 0.5 && minPinchIndex >= 0) {
      const prevSample = this.snapHistory[minPinchIndex];
      const dt = nowMs - prevSample.t;
      const middleDrop = normMiddleY - prevSample.middleY;
      // Catch rapid snap separation or sharp downward middle-finger snap strike across 30fps webcams
      if (
        dt <= 450 &&
        ((pinchRatio > 0.52 && pinchRatio - minRecentPinch > 0.16) || middleDrop > 0.08)
      ) {
        this.lastSnapAt = nowMs;
        this.snapHistory = [];
        return true;
      }
    }

    return false;
  }

  private classifyHandSpell(lms: Point2D[]): SpellType {
    const wrist = lms[0];
    const dist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

    const isExtended = (tipIdx: number, pipIdx: number, mcpIdx: number) => {
      const dTip = dist(lms[tipIdx], wrist);
      const dPip = dist(lms[pipIdx], wrist);
      const dMcp = dist(lms[mcpIdx], wrist);
      return dTip > dPip * 1.06 && dTip > dMcp * 1.28;
    };

    const indexExt = isExtended(8, 6, 5);
    const middleExt = isExtended(12, 10, 9);
    const ringExt = isExtended(16, 14, 13);
    const pinkyExt = isExtended(20, 18, 17);

    const extendedCount =
      (indexExt ? 1 : 0) + (middleExt ? 1 : 0) + (ringExt ? 1 : 0) + (pinkyExt ? 1 : 0);

    // 1. Open Palm (3 or 4 main fingers extended) -> Eldritch Shield Mandala
    if (extendedCount >= 3) {
      return 'shield';
    }

    // 2. Index Point (Index extended, other 3 curled) -> Latverian Plasma Beam
    if (indexExt && !middleExt && !ringExt && !pinkyExt) {
      return 'beam';
    }

    // 3. Closed Fist (All 4 main fingers curled) -> Gravitational Surge Vortex
    if (extendedCount === 0) {
      return 'vortex';
    }

    return 'none';
  }
}
