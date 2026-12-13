import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  BookOpen,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import { DoomARRenderer } from './ar/doomRenderer';
import { DoomSuitAssets, loadDoomSuitAssets } from './ar/doomSuitAssets';
import { DoomVisionTracker } from './ar/doomVision';
import { doomAudio } from './audio/doomAudioEngine';
import { SpellGuideDrawer } from './components/SpellGuideDrawer';
import { Point2D, SpellType, TransformationPhase } from './types/doom';

const SPELL_LABELS: Record<SpellType, string> = {
  none: '',
  shield: 'Eldritch Shield',
  beam: 'Latverian Plasma Beam',
  vortex: 'Gravitational Vortex',
  rift: 'Doomsday Reality Rift',
};

export default function App() {
  const [hasEntered, setHasEntered] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [phase, setPhase] = useState<TransformationPhase>('normal');
  const [activeSpell, setActiveSpell] = useState<SpellType>('none');
  const [guideOpen, setGuideOpen] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const trackerRef = useRef<DoomVisionTracker | null>(null);
  const rendererRef = useRef<DoomARRenderer | null>(null);
  const assetsRef = useRef<DoomSuitAssets | null>(null);
  const rafRef = useRef<number | null>(null);

  // Mutable animation state read inside 60fps rAF loop
  const phaseRef = useRef<TransformationPhase>('normal');
  const transformProgressRef = useRef<number>(0);
  const snapOriginRef = useRef<Point2D>({ x: 0.65, y: 0.5 });
  const mirroredRef = useRef<boolean>(true);
  const lastSnapTriggerRef = useRef<number>(0);
  const lastRightHandSeenAtRef = useRef<number>(0);
  const lastRightHandPosRef = useRef<Point2D>({ x: 0.65, y: 0.5 });

  const summonDoom = useCallback((origin?: Point2D) => {
    if (phaseRef.current !== 'normal') return;
    const now = performance.now();
    if (now - lastSnapTriggerRef.current < 1000) return;
    lastSnapTriggerRef.current = now;

    const canvas = canvasRef.current;
    const w = canvas?.width ?? window.innerWidth;
    const h = canvas?.height ?? window.innerHeight;
    const snapPt = origin ?? lastRightHandPosRef.current ?? { x: 0.62, y: 0.5 };
    snapOriginRef.current = snapPt;

    phaseRef.current = 'transforming';
    setPhase('transforming');
    rendererRef.current?.triggerShockwave(snapPt.x * w, snapPt.y * h, Math.hypot(w, h) * 0.9);
    void doomAudio.triggerTransformationBurst();
  }, []);

  const triggerTransformation = useCallback(
    (origin?: Point2D) => {
      const now = performance.now();
      if (now - lastSnapTriggerRef.current < 800) return;
      lastSnapTriggerRef.current = now;

      if (phaseRef.current === 'normal') {
        lastSnapTriggerRef.current = 0; // Allow summonDoom to execute immediately
        summonDoom(origin);
      } else {
        phaseRef.current = 'normal';
        setPhase('normal');
        setActiveSpell('none');
        doomAudio.triggerRevertToNormal();
      }
    },
    [summonDoom]
  );

  // Keyboard Spacebar fallback to snap/transform or revert
  useEffect(() => {
    if (!hasEntered) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !guideOpen) {
        e.preventDefault();
        triggerTransformation();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasEntered, guideOpen, triggerTransformation]);

  const startExperience = useCallback(async () => {
    setIsInitializing(true);
    setCameraError(null);

    try {
      // Unlock audio context & preload Doomsday MP3 immediately on user click
      await doomAudio.unlock();

      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 960 },
          height: { ideal: 540 },
          frameRate: { ideal: 60, min: 30 },
        },
        audio: false,
      });

      streamRef.current = videoStream;

      const micOk = await doomAudio.attachMicrophone();
      setMicEnabled(micOk);

      const tracker = new DoomVisionTracker();
      const [, suitAssets] = await Promise.all([tracker.init(), loadDoomSuitAssets()]);
      trackerRef.current = tracker;
      assetsRef.current = suitAssets;
      rendererRef.current = new DoomARRenderer();

      setHasEntered(true);
      setIsInitializing(false);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Camera permission is required for the live AR mirror.';
      setCameraError(msg);
      setIsInitializing(false);
    }
  }, []);

  // Attach video stream & launch 60fps AR render loop once entered
  useEffect(() => {
    if (!hasEntered || !videoRef.current || !streamRef.current) return;

    const video = videoRef.current;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {});

    let lastTime = performance.now();
    let prevSpell: SpellType = 'none';

    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
      const rawW = window.innerWidth * dpr;
      const rawH = window.innerHeight * dpr;
      const capScale = rawW > 1600 ? 1600 / rawW : 1;
      const targetW = Math.max(1, Math.floor(rawW * capScale));
      const targetH = Math.max(1, Math.floor(rawH * capScale));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    const loop = (now: number) => {
      rafRef.current = requestAnimationFrame(loop);

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const canvas = canvasRef.current;
      const tracker = trackerRef.current;
      const renderer = rendererRef.current;
      if (!canvas || !tracker || !renderer) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (phaseRef.current === 'transforming') {
        transformProgressRef.current = Math.min(1, transformProgressRef.current + dt * 2.1);
        if (transformProgressRef.current >= 1) {
          phaseRef.current = 'doom';
          setPhase('doom');
        }
      } else if (phaseRef.current === 'doom') {
        transformProgressRef.current = 1;
      } else {
        transformProgressRef.current = Math.max(0, transformProgressRef.current - dt * 2.6);
      }

      const vision = tracker.processVideoFrame(video, now, mirroredRef.current);

      if (vision.rightHandPos) {
        lastRightHandSeenAtRef.current = now;
        lastRightHandPosRef.current = vision.rightHandPos;
      } else if (vision.hands.length > 0) {
        lastRightHandSeenAtRef.current = now;
      }

      // Snap (visual OR acoustic) only summons Doom while in normal attire—never auto-reverts
      if (phaseRef.current === 'normal') {
        const acousticSnap = doomAudio.pollAcousticSnap();
        const handRecentlyPresent =
          vision.hands.length > 0 ||
          vision.rightHandPinchActive ||
          now - lastRightHandSeenAtRef.current < 1600;

        if (vision.rightHandVisualSnap || (acousticSnap && handRecentlyPresent)) {
          summonDoom(vision.rightHandPos ?? lastRightHandPosRef.current);
        }
      }

      let combinedSpell: SpellType = 'none';
      let spellPanX = 0;

      if (transformProgressRef.current > 0.35 && vision.hands.length > 0) {
        const castingHands = vision.hands.filter((h) => h.spell !== 'none');
        if (castingHands.length >= 2) {
          combinedSpell = 'rift';
          spellPanX =
            ((castingHands[0].palmCenter.x + castingHands[1].palmCenter.x) * 0.5 - 0.5) * 2;
        } else if (castingHands.length === 1) {
          combinedSpell = castingHands[0].spell;
          spellPanX = (castingHands[0].palmCenter.x - 0.5) * 2;
        }
      }

      if (combinedSpell !== prevSpell) {
        prevSpell = combinedSpell;
        setActiveSpell(combinedSpell);
      }

      doomAudio.setSpellIntensity(
        combinedSpell === 'rift' ? 1 : combinedSpell !== 'none' ? 0.65 : 0
      );
      doomAudio.updateSpellSurround(combinedSpell, spellPanX);

      renderer.renderFrame({
        ctx,
        video,
        width: canvas.width,
        height: canvas.height,
        mirrored: mirroredRef.current,
        timeMs: now,
        dt,
        transformProgress: transformProgressRef.current,
        snapOrigin: snapOriginRef.current,
        body: vision.body,
        hands: vision.hands,
        combinedSpell,
        showMask: false,
        assets: assetsRef.current,
        segmentationCanvas: vision.segmentationCanvas,
        audioEnergy: doomAudio.getAudioEnergy(),
      });
    };

    rafRef.current = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [hasEntered, triggerTransformation]);

  // Cleanup camera, mic, and MediaPipe on unmount
  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      doomAudio.detachMicrophone();
      doomAudio.stopOrchestralMusic();
      trackerRef.current?.dispose();
    };
  }, []);

  if (!hasEntered) {
    return (
      <main className="relative w-full h-full bg-[#060807] text-[#e6ece8] overflow-y-auto flex items-center justify-center p-6 md:p-12">
        {/* Subtle emerald ambient radial gradient */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_50%_30%,rgba(16,185,129,0.14),rgba(6,8,7,0.96)_70%)]"
        />

        <div className="relative z-10 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <section className="lg:col-span-7 flex flex-col gap-6">
            <p className="text-xs font-medium tracking-widest uppercase text-emerald-400">
              Real-Time AR Transformation Mirror
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.1] text-balance">
              Snap Your Fingers to Enter the Throne Room
            </h1>
            <p className="text-base text-[#b0bdb5] leading-relaxed max-w-xl">
              Step into the camera frame as yourself. The moment you snap your right hand, your
              background shifts into the Doomsday Cathedral Throne Room with dark shadows, emerald
              particles, surround orchestral BGM, and hand-gesture sorcery.
            </p>

            <div className="flex flex-col gap-2.5 text-sm text-[#9aa8a0] pt-1">
              <p>
                <span className="text-emerald-400 font-medium">Right-hand snap</span> — Shifts the
                background into the Throne Room and starts the Doomsday score
              </p>
              <p>
                <span className="text-emerald-400 font-medium">Open palm · Point · Fist</span> —
                Casts shields, plasma beams, and gravitational vortices at 60fps
              </p>
            </div>

            {cameraError && (
              <div
                role="alert"
                className="p-4 rounded-lg bg-red-950/60 border border-red-500/30 text-sm text-red-200"
              >
                {cameraError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={startExperience}
                disabled={isInitializing}
                className="inline-flex items-center gap-2.5 px-6 py-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                <Camera className="w-4 h-4" />
                <span>{isInitializing ? 'Preparing AR Mirror...' : 'Enter Camera View'}</span>
              </button>
              <span className="text-xs text-[#809087]">
                Uses live webcam and optional microphone for snap detection
              </span>
            </div>
          </section>

          <section className="lg:col-span-5 grid grid-cols-1 gap-4 items-stretch">
            <div className="aspect-video rounded-xl overflow-hidden bg-[#0e1511] border border-white/10 shadow-2xl">
              <img
                src="/assets/aistudio/image_6f42dc0b.png"
                alt="Cathedral stained-glass throne room background"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </section>
        </div>

        <span className="fixed bottom-3 right-4 sm:bottom-6 sm:right-6 z-20 pointer-events-none select-none font-display text-xs sm:text-sm tracking-[0.16em] text-white/45">
          Sohith Pothula
        </span>
      </main>
    );
  }

  return (
    <div className="relative w-screen h-screen bg-[#060807] overflow-hidden select-none">
      {/* Hidden raw webcam element processed by MediaPipe + Canvas */}
      <video ref={videoRef} playsInline muted className="hidden" />

      {/* Full-viewport 60fps AR composite canvas */}
      <canvas ref={canvasRef} className="block w-full h-full object-cover" />

      {/* Floating Guide Button Only */}
      <button
        type="button"
        onClick={() => setGuideOpen(true)}
        className="fixed top-4 right-4 sm:top-6 sm:right-6 z-20 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-black/50 hover:bg-black/70 backdrop-blur-md border border-white/10 text-xs font-medium text-[#e6ece8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <BookOpen className="w-4 h-4 text-emerald-400" />
        <span>Guide</span>
      </button>

      {/* Bottom Floating Interaction Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-20 px-4 pt-4 pb-10 sm:p-6 flex flex-col items-center gap-3 pointer-events-none">
        {activeSpell !== 'none' && (
          <div className="px-4 py-1.5 rounded-lg bg-emerald-950/75 backdrop-blur-md border border-emerald-400/30 text-xs font-semibold tracking-wide text-emerald-200">
            {SPELL_LABELS[activeSpell]}
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-3 px-4 py-2.5 rounded-xl bg-black/55 backdrop-blur-md border border-white/10">
          <p className="text-xs sm:text-sm text-[#cbd6cf]">
            {phase === 'normal'
              ? micEnabled
                ? 'Snap your right-hand fingers (or press Space) to shift background & start music'
                : 'Snap your right-hand fingers in view (or press Space) to shift background'
              : 'Raise open palm, point index, or clench fist to cast spells'}
          </p>
          <button
            type="button"
            onClick={() => triggerTransformation()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {phase === 'normal' ? (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Transform</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Revert</span>
              </>
            )}
          </button>
        </div>
      </footer>

      {/* Bottom-Right Watermark */}
      <span className="fixed bottom-3 right-4 sm:bottom-6 sm:right-6 z-20 pointer-events-none select-none font-display text-xs sm:text-sm tracking-[0.16em] text-white/45 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
        Sohith Pothula
      </span>

      <SpellGuideDrawer open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
