import { Point2D, SpellType, TrackedBody, TrackedHand } from '../types/doom';
import { DoomSuitAssets } from './doomSuitAssets';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind: 'orbit' | 'ember' | 'spark' | 'vortex';
  angle: number;
  radius: number;
  speed: number;
  hueShift: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  lineWidth: number;
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  video: HTMLVideoElement;
  width: number;
  height: number;
  mirrored: boolean;
  timeMs: number;
  dt: number;
  transformProgress: number;
  snapOrigin: Point2D;
  body: TrackedBody | null;
  hands: TrackedHand[];
  combinedSpell: SpellType;
  showMask: boolean;
  assets: DoomSuitAssets | null;
  segmentationCanvas: HTMLCanvasElement | null;
  audioEnergy: number;
}

const RUNES = ['ᚦ', 'ᚱ', 'ᚲ', 'ᚷ', 'ᚹ', 'ᚺ', 'ᛁ', 'ᛃ', 'ᛈ', 'ᛉ', 'ᛊ', 'ᛏ', 'ᛒ', 'ᛖ', 'ᛗ', 'ᛚ', 'ᛜ', 'ᛞ', 'ᛟ'];

export class DoomARRenderer {
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private smoothedBody: TrackedBody | null = null;

  // Offscreen buffer for real-user silhouette segmentation (capped at ~720p for zero lag)
  private personCanvas: HTMLCanvasElement | null = null;
  private personCtx: CanvasRenderingContext2D | null = null;

  // Pre-rendered glowing particle sprite to eliminate slow per-particle shadowBlur
  private glowSprite: HTMLCanvasElement | null = null;

  private getGlowSprite(): HTMLCanvasElement {
    if (this.glowSprite) return this.glowSprite;
    const c = document.createElement('canvas');
    c.width = 40;
    c.height = 40;
    const gctx = c.getContext('2d')!;
    const grad = gctx.createRadialGradient(20, 20, 1, 20, 20, 20);
    grad.addColorStop(0, 'rgba(236, 253, 245, 1)');
    grad.addColorStop(0.28, 'rgba(52, 211, 153, 0.85)');
    grad.addColorStop(0.62, 'rgba(16, 185, 129, 0.28)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, 40, 40);
    this.glowSprite = c;
    return c;
  }

  public triggerShockwave(x: number, y: number, maxRadius: number): void {
    this.shockwaves.push({
      x,
      y,
      radius: 10,
      maxRadius,
      alpha: 1,
      lineWidth: 18,
    });
    for (let i = 0; i < 60; i++) {
      const a = (Math.PI * 2 * i) / 60 + (Math.random() - 0.5) * 0.2;
      const spd = 280 + Math.random() * 520;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0,
        maxLife: 0.5 + Math.random() * 0.45,
        size: 2.6 + Math.random() * 4.0,
        kind: 'spark',
        angle: a,
        radius: 0,
        speed: spd,
        hueShift: Math.random() * 24,
      });
    }
  }

  public reset(): void {
    this.particles = [];
    this.shockwaves = [];
    this.smoothedBody = null;
  }

  private smoothBody(target: TrackedBody | null): TrackedBody | null {
    if (!target || !target.hasPose) return this.smoothedBody;
    if (!this.smoothedBody) {
      this.smoothedBody = structuredClone(target);
      return this.smoothedBody;
    }

    const alpha = 0.44;
    const lerpPt = (a: Point2D, b: Point2D): Point2D => ({
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      z: (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * alpha,
      visibility: b.visibility,
    });

    const s = this.smoothedBody;
    s.hasPose = true;
    s.nose = lerpPt(s.nose, target.nose);
    s.leftEye = lerpPt(s.leftEye, target.leftEye);
    s.rightEye = lerpPt(s.rightEye, target.rightEye);
    s.leftEar = lerpPt(s.leftEar, target.leftEar);
    s.rightEar = lerpPt(s.rightEar, target.rightEar);
    s.leftShoulder = lerpPt(s.leftShoulder, target.leftShoulder);
    s.rightShoulder = lerpPt(s.rightShoulder, target.rightShoulder);
    s.leftElbow = lerpPt(s.leftElbow, target.leftElbow);
    s.rightElbow = lerpPt(s.rightElbow, target.rightElbow);
    s.leftWrist = lerpPt(s.leftWrist, target.leftWrist);
    s.rightWrist = lerpPt(s.rightWrist, target.rightWrist);
    s.leftHip = lerpPt(s.leftHip, target.leftHip);
    s.rightHip = lerpPt(s.rightHip, target.rightHip);
    s.leftKnee = lerpPt(s.leftKnee, target.leftKnee);
    s.rightKnee = lerpPt(s.rightKnee, target.rightKnee);
    s.shoulderWidth = s.shoulderWidth + (target.shoulderWidth - s.shoulderWidth) * alpha;
    s.torsoHeight = s.torsoHeight + (target.torsoHeight - s.torsoHeight) * alpha;
    s.headScale = s.headScale + (target.headScale - s.headScale) * alpha;
    s.headRoll = s.headRoll + (target.headRoll - s.headRoll) * alpha;
    s.headYaw = s.headYaw + (target.headYaw - s.headYaw) * alpha;
    return s;
  }

  public renderFrame(params: RenderFrameParams): void {
    const {
      ctx,
      video,
      width,
      height,
      mirrored,
      timeMs,
      dt,
      transformProgress,
      snapOrigin,
      hands,
      combinedSpell,
      assets,
      segmentationCanvas,
      audioEnergy,
    } = params;

    const t = timeMs * 0.001;
    const body = this.smoothBody(params.body);

    ctx.save();
    ctx.clearRect(0, 0, width, height);

    // 1. Base Normal Camera Feed (hardware GPU blit, zero expensive CSS filters)
    if (transformProgress < 0.99) {
      this.drawFastVideo(ctx, video, width, height, mirrored, transformProgress * 0.35);
    }

    // 2. Transformed Background World Layer (only background shifts; user attire stays unchanged)
    if (transformProgress > 0.01) {
      ctx.save();
      if (transformProgress < 0.99) {
        const maxDist = Math.hypot(width, height) * 1.15;
        const ease = 1 - Math.pow(1 - transformProgress, 3);
        const revealR = ease * maxDist;
        ctx.beginPath();
        ctx.arc(snapOrigin.x * width, snapOrigin.y * height, revealR, 0, Math.PI * 2);
        ctx.clip();
      }

      // 2a. Cathedral Throne Room Background
      if (assets?.ready) {
        this.drawThroneBackdrop(ctx, width, height, assets.throneBg, t, audioEnergy, combinedSpell);
      } else {
        this.drawFastVideo(ctx, video, width, height, mirrored, 0.45);
      }

      // 2b. Dramatic Doomsday Shadow & Emerald Atmospheric Mist
      this.drawDoomsdayLighting(ctx, width, height, transformProgress, t, combinedSpell, body, audioEnergy);

      // 2c. User in their own real clothes cleanly segmented over the throne room
      if (segmentationCanvas) {
        this.drawSegmentedUser(ctx, video, segmentationCanvas, width, height, mirrored);
      } else {
        this.drawFastVideo(ctx, video, width, height, mirrored, 0.15);
      }

      ctx.restore();

      // Glowing emerald dissolve boundary ring during snap transition (layered stroke, no shadowBlur)
      if (transformProgress > 0.03 && transformProgress < 0.94) {
        const maxDist = Math.hypot(width, height) * 1.15;
        const ease = 1 - Math.pow(1 - transformProgress, 3);
        const revealR = ease * maxDist;
        const ringAlpha = 1 - transformProgress;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgba(16, 185, 129, ${ringAlpha * 0.35})`;
        ctx.lineWidth = 18 + ringAlpha * 24;
        ctx.beginPath();
        ctx.arc(snapOrigin.x * width, snapOrigin.y * height, revealR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(110, 231, 183, ${ringAlpha * 0.92})`;
        ctx.lineWidth = 4 + ringAlpha * 8;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Swirling Emerald Aura Particles (sprite-accelerated, 60fps locked)
    this.updateAndDrawParticles(ctx, width, height, dt, transformProgress, body, hands, combinedSpell, audioEnergy);

    // 4. Classic Hand-Gesture Magic Spells (Open Palm, Index Point, Closed Fist, Both Hands)
    if (transformProgress > 0.25) {
      this.drawHandSpells(ctx, width, height, hands, combinedSpell, t, transformProgress);
    }

    // 5. Snap Shockwave Rings
    this.updateAndDrawShockwaves(ctx, dt);

    ctx.restore();
  }

  private drawThroneBackdrop(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    throneBg: HTMLCanvasElement,
    t: number,
    audioEnergy: number,
    spell: SpellType
  ): void {
    const scale = Math.max(width / throneBg.width, height / throneBg.height);
    const dw = throneBg.width * scale;
    const dh = throneBg.height * scale;
    const dx = (width - dw) * 0.5;
    const dy = (height - dh) * 0.5;

    ctx.save();
    ctx.drawImage(throneBg, dx, dy, dw, dh);

    const pulse = 0.14 + audioEnergy * 0.28 + (spell !== 'none' ? 0.14 : 0);
    const rays = ctx.createRadialGradient(
      width * 0.5,
      height * 0.3,
      30,
      width * 0.5,
      height * 0.45,
      Math.max(width, height) * 0.7
    );
    rays.addColorStop(0, `rgba(52, 211, 153, ${pulse})`);
    rays.addColorStop(0.5, `rgba(16, 185, 129, ${pulse * 0.35})`);
    rays.addColorStop(1, 'rgba(3, 8, 5, 0.72)');
    ctx.fillStyle = rays;
    ctx.fillRect(0, 0, width, height);

    ctx.globalCompositeOperation = 'lighter';
    const floorGlow = ctx.createRadialGradient(
      width * 0.5 + Math.sin(t * 0.7) * 40,
      height * 0.92,
      20,
      width * 0.5,
      height * 0.92,
      width * 0.48
    );
    floorGlow.addColorStop(0, `rgba(34, 197, 94, ${0.22 + audioEnergy * 0.25})`);
    floorGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = floorGlow;
    ctx.fillRect(0, height * 0.65, width, height * 0.35);
    ctx.restore();
  }

  /**
   * Hardware-accelerated person segmentation composite without CPU canvas filters.
   * Uses a compact <= 960px offscreen buffer so compositing runs under 1ms per frame.
   */
  private drawSegmentedUser(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    segMask: HTMLCanvasElement,
    width: number,
    height: number,
    mirrored: boolean
  ): void {
    if (video.readyState < 2 || video.videoWidth === 0) return;

    const maxSegW = 960;
    const downScale = width > maxSegW ? maxSegW / width : 1;
    const pw = Math.max(1, Math.round(width * downScale));
    const ph = Math.max(1, Math.round(height * downScale));

    if (!this.personCanvas) {
      this.personCanvas = document.createElement('canvas');
      this.personCtx = this.personCanvas.getContext('2d');
    }
    if (this.personCanvas.width !== pw || this.personCanvas.height !== ph) {
      this.personCanvas.width = pw;
      this.personCanvas.height = ph;
    }

    const pCtx = this.personCtx!;
    pCtx.save();
    pCtx.clearRect(0, 0, pw, ph);

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(pw / vw, ph / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (pw - dw) * 0.5;
    const dy = (ph - dh) * 0.5;

    // Bilinear draw from low-res segMask naturally feathers edges without slow blur filter
    pCtx.drawImage(segMask, dx, dy, dw, dh);

    pCtx.globalCompositeOperation = 'source-in';
    pCtx.save();
    if (mirrored) {
      pCtx.translate(pw, 0);
      pCtx.scale(-1, 1);
    }
    pCtx.drawImage(video, dx, dy, dw, dh);
    pCtx.restore();

    // Fast single-pass atmospheric tone overlay matching the dark throne room
    pCtx.globalCompositeOperation = 'source-atop';
    pCtx.fillStyle = 'rgba(6, 20, 12, 0.14)';
    pCtx.fillRect(0, 0, pw, ph);
    pCtx.restore();

    ctx.drawImage(this.personCanvas, 0, 0, width, height);
  }

  private drawFastVideo(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    width: number,
    height: number,
    mirrored: boolean,
    darkenAlpha: number
  ): void {
    if (video.readyState < 2 || video.videoWidth === 0) {
      ctx.fillStyle = '#060807';
      ctx.fillRect(0, 0, width, height);
      return;
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(width / vw, height / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (width - dw) * 0.5;
    const dy = (height - dh) * 0.5;

    ctx.save();
    if (mirrored) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, dx, dy, dw, dh);
    ctx.restore();

    if (darkenAlpha > 0.01) {
      ctx.fillStyle = `rgba(4, 10, 7, ${darkenAlpha.toFixed(2)})`;
      ctx.fillRect(0, 0, width, height);
    }
  }

  private drawDoomsdayLighting(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    p: number,
    t: number,
    spell: SpellType,
    body: TrackedBody | null,
    audioEnergy: number
  ): void {
    ctx.save();

    const centerX = body ? body.nose.x * width : width * 0.5;
    const centerY = body ? body.nose.y * height + height * 0.15 : height * 0.45;
    const vig = ctx.createRadialGradient(
      centerX,
      centerY,
      Math.min(width, height) * 0.22,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.82
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(0.6, `rgba(2, 10, 6, ${0.34 * p})`);
    vig.addColorStop(1, `rgba(1, 4, 3, ${0.84 * p})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    const auraIntensity =
      (0.24 + audioEnergy * 0.22 + (spell !== 'none' ? 0.18 : 0) + Math.sin(t * 2.4) * 0.03) * p;
    const backGlow = ctx.createRadialGradient(
      centerX,
      centerY,
      15,
      centerX,
      centerY,
      Math.max(width, height) * 0.52
    );
    backGlow.addColorStop(0, `rgba(34, 197, 94, ${auraIntensity})`);
    backGlow.addColorStop(0.45, `rgba(16, 185, 129, ${auraIntensity * 0.4})`);
    backGlow.addColorStop(1, 'rgba(6, 78, 59, 0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = backGlow;
    ctx.fillRect(0, 0, width, height);

    ctx.restore();
  }

  private updateAndDrawParticles(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    dt: number,
    p: number,
    body: TrackedBody | null,
    hands: TrackedHand[],
    spell: SpellType,
    audioEnergy: number
  ): void {
    if (p < 0.08) {
      this.particles = [];
      return;
    }

    const centerX = body ? ((body.leftShoulder.x + body.rightShoulder.x) * 0.5) * w : w * 0.5;
    const centerY = body ? ((body.leftShoulder.y + body.leftHip.y) * 0.5) * h : h * 0.55;
    const orbitRadiusX = body ? Math.max(130, body.shoulderWidth * w * 1.0) : 190;
    const orbitRadiusY = body ? Math.max(170, body.torsoHeight * h * 0.95) : 250;

    const targetCount = Math.floor(70 * p + audioEnergy * 30 + (spell !== 'none' ? 35 : 0));
    while (this.particles.length < targetCount) {
      const isOrbit = Math.random() < 0.58;
      const angle = Math.random() * Math.PI * 2;
      this.particles.push({
        x: centerX + Math.cos(angle) * orbitRadiusX,
        y: centerY + Math.sin(angle) * orbitRadiusY * 0.4,
        vx: (Math.random() - 0.5) * 35,
        vy: -30 - Math.random() * 65,
        life: Math.random() * 1.2,
        maxLife: 1.8 + Math.random() * 1.8,
        size: isOrbit ? 2.2 + Math.random() * 3.0 : 2.5 + Math.random() * 3.8,
        kind: isOrbit ? 'orbit' : 'ember',
        angle,
        radius: 0.72 + Math.random() * 0.58,
        speed: (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random() * 1.6),
        hueShift: Math.random() * 22,
      });
    }

    if (spell !== 'none' && hands.length > 0 && this.particles.length < 155) {
      hands.forEach((hand) => {
        if (hand.spell === 'none') return;
        const hx = hand.palmCenter.x * w;
        const hy = hand.palmCenter.y * h;
        for (let k = 0; k < 2; k++) {
          const a = Math.random() * Math.PI * 2;
          const dist = spell === 'vortex' ? 95 + Math.random() * 55 : 14 + Math.random() * 22;
          this.particles.push({
            x: hx + Math.cos(a) * dist,
            y: hy + Math.sin(a) * dist,
            vx: spell === 'vortex' ? -Math.cos(a) * 180 : Math.cos(a) * 140,
            vy: spell === 'vortex' ? -Math.sin(a) * 180 : Math.sin(a) * 140 - 40,
            life: 0,
            maxLife: 0.45 + Math.random() * 0.4,
            size: 2.6 + Math.random() * 3.8,
            kind: 'vortex',
            angle: a,
            radius: dist,
            speed: 4,
            hueShift: Math.random() * 30,
          });
        }
      });
    }

    const glowSprite = this.getGlowSprite();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }

      const lifeRatio = pt.life / pt.maxLife;
      const alpha = Math.sin(lifeRatio * Math.PI) * p;

      if (pt.kind === 'orbit') {
        pt.angle += pt.speed * (1 + audioEnergy * 0.8) * dt;
        const spiralY = (lifeRatio - 0.5) * orbitRadiusY * 1.1;
        pt.x = centerX + Math.cos(pt.angle) * orbitRadiusX * pt.radius;
        pt.y = centerY + spiralY + Math.sin(pt.angle) * 32;
      } else {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        if (pt.kind === 'spark') {
          pt.vx *= 0.94;
          pt.vy *= 0.94;
        }
      }

      const radiusPx = pt.size * (pt.kind === 'spark' ? 3.4 : 2.6) * (1 - lifeRatio * 0.35);
      ctx.globalAlpha = Math.min(1, alpha * 0.9);
      ctx.drawImage(glowSprite, pt.x - radiusPx, pt.y - radiusPx, radiusPx * 2, radiusPx * 2);
    }

    ctx.restore();
  }

  private drawHandSpells(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    hands: TrackedHand[],
    combinedSpell: SpellType,
    t: number,
    transformProgress: number
  ): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, transformProgress);

    if (combinedSpell === 'rift' && hands.length >= 2) {
      const h1 = hands[0];
      const h2 = hands[1];
      const p1 = { x: h1.palmCenter.x * w, y: h1.palmCenter.y * h };
      const p2 = { x: h2.palmCenter.x * w, y: h2.palmCenter.y * h };
      const mid = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);

      this.drawEldritchMandala(ctx, mid.x, mid.y, Math.max(70, dist * 0.34), t * 1.4, '#34d399');
      for (let b = 0; b < 4; b++) {
        this.drawLightningArc(ctx, p1.x, p1.y, p2.x, p2.y, 12, 26 + b * 6, '#6ee7b7');
      }
    }

    hands.forEach((hand) => {
      if (hand.spell === 'none') return;
      const palm = { x: hand.palmCenter.x * w, y: hand.palmCenter.y * h };
      const wrist = { x: hand.wrist.x * w, y: hand.wrist.y * h };
      const indexTip = { x: hand.indexTip.x * w, y: hand.indexTip.y * h };
      const handSize = Math.max(48, Math.hypot(palm.x - wrist.x, palm.y - wrist.y) * 1.5);

      if (hand.spell === 'shield' || hand.spell === 'rift') {
        this.drawEldritchMandala(ctx, palm.x, palm.y, handSize * 1.25, t, '#34d399');
      } else if (hand.spell === 'beam') {
        const dx = indexTip.x - palm.x;
        const dy = indexTip.y - palm.y;
        const len = Math.max(1, Math.hypot(dx, dy));
        const nx = dx / len;
        const ny = dy / len;
        const beamEnd = {
          x: indexTip.x + nx * Math.max(w, h) * 0.75,
          y: indexTip.y + ny * Math.max(w, h) * 0.75,
        };

        const coreGrad = ctx.createRadialGradient(indexTip.x, indexTip.y, 2, indexTip.x, indexTip.y, handSize * 0.7);
        coreGrad.addColorStop(0, 'rgba(236, 253, 245, 0.98)');
        coreGrad.addColorStop(0.3, 'rgba(52, 211, 153, 0.85)');
        coreGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(indexTip.x, indexTip.y, handSize * 0.7, 0, Math.PI * 2);
        ctx.fill();

        // Outer halo + crisp core (fast 2-pass bloom without shadowBlur)
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.moveTo(indexTip.x, indexTip.y);
        ctx.lineTo(beamEnd.x, beamEnd.y);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(209, 250, 229, 0.92)';
        ctx.lineWidth = 5;
        ctx.stroke();

        for (let i = 0; i < 3; i++) {
          this.drawLightningArc(ctx, indexTip.x, indexTip.y, beamEnd.x, beamEnd.y, 14, 34, '#34d399');
        }
      } else if (hand.spell === 'vortex') {
        for (let ring = 0; ring < 3; ring++) {
          const r = handSize * (0.55 + ring * 0.34);
          ctx.save();
          ctx.translate(palm.x, palm.y);
          ctx.rotate(t * (ring % 2 === 0 ? 3.5 : -2.8));
          ctx.strokeStyle = `rgba(52, 211, 153, ${0.85 - ring * 0.22})`;
          ctx.lineWidth = 3.2 - ring * 0.6;
          ctx.setLineDash([18, 12]);
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        const darkCore = ctx.createRadialGradient(palm.x, palm.y, 4, palm.x, palm.y, handSize * 0.65);
        darkCore.addColorStop(0, 'rgba(209, 250, 229, 0.9)');
        darkCore.addColorStop(0.45, 'rgba(16, 185, 129, 0.65)');
        darkCore.addColorStop(1, 'rgba(6, 78, 59, 0)');
        ctx.fillStyle = darkCore;
        ctx.beginPath();
        ctx.arc(palm.x, palm.y, handSize * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    ctx.restore();
  }

  private drawEldritchMandala(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    t: number,
    color: string
  ): void {
    ctx.save();
    ctx.translate(x, y);

    const halo = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, radius * 1.18);
    halo.addColorStop(0, 'rgba(209, 250, 229, 0.55)');
    halo.addColorStop(0.55, 'rgba(16, 185, 129, 0.25)');
    halo.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.18, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.82, 0, Math.PI * 2);
    ctx.stroke();

    for (let s = 0; s < 2; s++) {
      ctx.save();
      ctx.rotate(t * (s === 0 ? 0.9 : -0.9) + (s * Math.PI) / 4);
      const side = radius * 1.15;
      ctx.lineWidth = 2;
      ctx.strokeRect(-side * 0.5, -side * 0.5, side, side);
      ctx.restore();
    }

    ctx.save();
    ctx.rotate(-t * 0.5);
    ctx.font = `600 ${Math.max(11, Math.floor(radius * 0.16))}px serif`;
    ctx.fillStyle = 'rgba(167, 243, 208, 0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const runeCount = 12;
    for (let i = 0; i < runeCount; i++) {
      const a = (i / runeCount) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillText(RUNES[i % RUNES.length], 0, -radius * 0.91);
      ctx.restore();
    }
    ctx.restore();

    ctx.restore();
  }

  private drawLightningArc(
    ctx: CanvasRenderingContext2D,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    segments: number,
    jitter: number,
    color: string
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < segments; i++) {
      const u = i / segments;
      const px = x1 + (x2 - x1) * u + (Math.random() - 0.5) * jitter;
      const py = y1 + (y2 - y1) * u + (Math.random() - 0.5) * jitter;
      ctx.lineTo(px, py);
    }
    ctx.lineTo(x2, y2);

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
  }

  private updateAndDrawShockwaves(ctx: CanvasRenderingContext2D, dt: number): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dt * 7.5) + dt * 320;
      sw.alpha -= dt * 1.6;
      if (sw.alpha <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `rgba(16, 185, 129, ${sw.alpha * 0.35})`;
      ctx.lineWidth = sw.lineWidth * sw.alpha * 2.2;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(110, 231, 183, ${sw.alpha})`;
      ctx.lineWidth = sw.lineWidth * sw.alpha;
      ctx.stroke();
    }
    ctx.restore();
  }
}
