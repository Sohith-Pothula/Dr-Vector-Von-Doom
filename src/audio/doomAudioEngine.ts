import { SpellType } from '../types/doom';

/**
 * Spatial Surround Doomsday Orchestral Synthesizer & Acoustic Snap Detector.
 * Uses pure Web Audio API for zero-latency playback, HRTF/stereo spatialization,
 * cavernous citadel reverb, and dynamic multi-layered orchestral intensity.
 */
const DOOM_UPLOADED_AUDIO_URL = '/assets/aistudio/ReelAudio-23722_951263e7.mp3';

class DoomAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private musicAnalyser: AnalyserNode | null = null;
  private musicFreqData: Uint8Array<ArrayBuffer> | null = null;

  private uploadedBuffer: AudioBuffer | null = null;
  private uploadedLoadPromise: Promise<AudioBuffer | null> | null = null;
  private activeUploadedSource: AudioBufferSourceNode | null = null;
  private isTransformedAudioActive = false;

  private isMusicPlaying = false;
  private isMuted = false;
  private masterVolume = 0.88;
  private schedulerTimer: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private spellIntensity = 0;

  // Sustained spell drone nodes
  private activeDroneGain: GainNode | null = null;
  private activeDronePanner: StereoPannerNode | null = null;
  private activeDroneOsc1: OscillatorNode | null = null;
  private activeDroneOsc2: OscillatorNode | null = null;
  private activeDroneFilter: BiquadFilterNode | null = null;
  private currentDroneSpell: SpellType = 'none';

  // Acoustic snap detection
  private micStream: MediaStream | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micDataArray: Uint8Array<ArrayBuffer> | null = null;
  private noiseFloor = 18;
  private lastAcousticSnapAt = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 16;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.22;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.isMuted ? 0 : this.masterVolume;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.88;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.9;

      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.createCitadelImpulse(3.0, 2.5);

      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.34;

      this.musicAnalyser = this.ctx.createAnalyser();
      this.musicAnalyser.fftSize = 256;
      this.musicAnalyser.smoothingTimeConstant = 0.72;
      this.musicFreqData = new Uint8Array(new ArrayBuffer(this.musicAnalyser.frequencyBinCount));

      this.musicGain.connect(this.musicAnalyser);
      this.musicAnalyser.connect(this.compressor);
      this.musicGain.connect(this.reverbSend);

      this.sfxGain.connect(this.compressor);
      this.sfxGain.connect(this.reverbSend);
      this.reverbSend.connect(this.reverbNode);
      this.reverbNode.connect(this.compressor);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private createCitadelImpulse(duration: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env;
      }
    }
    return impulse;
  }

  public async preloadDoomAudio(): Promise<AudioBuffer | null> {
    if (this.uploadedBuffer) return this.uploadedBuffer;
    if (this.uploadedLoadPromise) return this.uploadedLoadPromise;

    const ctx = this.ensureContext();
    this.uploadedLoadPromise = (async () => {
      try {
        const res = await fetch(DOOM_UPLOADED_AUDIO_URL);
        if (!res.ok) return null;
        const arrBuf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrBuf);
        this.uploadedBuffer = decoded;
        return decoded;
      } catch {
        return null;
      }
    })();

    return this.uploadedLoadPromise;
  }

  public async unlock(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    void this.preloadDoomAudio();
  }

  public getAudioEnergy(): number {
    if (!this.musicAnalyser || !this.musicFreqData) return 0;
    this.musicAnalyser.getByteFrequencyData(this.musicFreqData);
    let sum = 0;
    const bins = Math.min(28, this.musicFreqData.length);
    for (let i = 0; i < bins; i++) {
      sum += this.musicFreqData[i];
    }
    return Math.min(1, sum / (bins * 185));
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.06);
    }
  }

  public setVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.isMuted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.06);
    }
  }

  public setSpellIntensity(intensity: number): void {
    this.spellIntensity = Math.max(0, Math.min(1, intensity));
  }

  /**
   * Optional microphone stream for real acoustic snap detection.
   * Falls back cleanly if user denies microphone.
   */
  public async attachMicrophone(stream?: MediaStream): Promise<boolean> {
    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') await ctx.resume();
      const targetStream =
        stream ||
        (await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        }));
      this.micStream = targetStream;
      const source = ctx.createMediaStreamSource(targetStream);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1400;

      this.micAnalyser = ctx.createAnalyser();
      this.micAnalyser.fftSize = 512;
      this.micAnalyser.smoothingTimeConstant = 0.15;
      source.connect(hp);
      hp.connect(this.micAnalyser);

      const buffer = new ArrayBuffer(this.micAnalyser.frequencyBinCount);
      this.micDataArray = new Uint8Array(buffer);
      return true;
    } catch {
      return false;
    }
  }

  public detachMicrophone(): void {
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    this.micAnalyser = null;
    this.micDataArray = null;
  }

  private prevBandEnergy = 0;

  /**
   * Polls microphone FFT spectrum for sharp crisp finger-snap impulse.
   * Disabled once transformed so speaker playback ("Hell answers to me") never re-triggers.
   */
  public pollAcousticSnap(): boolean {
    if (this.isTransformedAudioActive) return false;
    if (!this.micAnalyser || !this.micDataArray || !this.ctx) return false;
    const now = performance.now();
    if (now - this.lastAcousticSnapAt < 750) return false;

    this.micAnalyser.getByteFrequencyData(this.micDataArray);
    // Focus on 1.5kHz - 7.5kHz snap transient band
    const nyquist = this.ctx.sampleRate / 2;
    const binHz = nyquist / this.micDataArray.length;
    const startBin = Math.max(1, Math.floor(1500 / binHz));
    const endBin = Math.min(this.micDataArray.length - 1, Math.floor(7500 / binHz));

    let bandSum = 0;
    let bandMax = 0;
    for (let i = startBin; i <= endBin; i++) {
      const v = this.micDataArray[i];
      bandSum += v;
      if (v > bandMax) bandMax = v;
    }
    const avgEnergy = bandSum / Math.max(1, endBin - startBin + 1);
    const delta = avgEnergy - this.prevBandEnergy;
    this.prevBandEnergy = avgEnergy;

    const prevFloor = this.noiseFloor;
    this.noiseFloor = this.noiseFloor * 0.90 + avgEnergy * 0.10;

    const isSharpTransient =
      avgEnergy > Math.max(24, prevFloor * 2.05) &&
      bandMax > 85 &&
      delta > 10;

    if (isSharpTransient) {
      this.lastAcousticSnapAt = now;
      return true;
    }
    return false;
  }

  /**
   * Massive cinematic transformation burst + launches the Doomsday orchestral score.
   */
  public async triggerTransformationBurst(): Promise<void> {
    await this.unlock();
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    this.isTransformedAudioActive = true;

    // Subtle crisp metallic snap & sub-punch transient that complements the uploaded audio
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(95, now);
    subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.9);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.55, now + 0.015);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    subOsc.connect(subGain);
    subGain.connect(this.sfxGain!);
    subOsc.start(now);
    subOsc.stop(now + 1.05);

    this.playNoiseSweep(now, 0.25, 1100, 4200, 0.3, 0);

    // Play the user's uploaded "Hell Answers To Me / I Am DOOM" track immediately
    const buf = await this.preloadDoomAudio();
    if (!this.isTransformedAudioActive) return;

    if (buf) {
      this.stopUploadedTrack();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const trackGain = ctx.createGain();
      trackGain.gain.setValueAtTime(0.001, ctx.currentTime);
      trackGain.gain.linearRampToValueAtTime(1.0, ctx.currentTime + 0.04);

      src.connect(trackGain);
      trackGain.connect(this.musicGain!);
      src.start(ctx.currentTime);
      this.activeUploadedSource = src;

      src.onended = () => {
        if (this.activeUploadedSource === src) {
          this.activeUploadedSource = null;
        }
        // Continue with continuous cinematic Doomsday orchestral score if still transformed
        if (this.isTransformedAudioActive) {
          this.startOrchestralMusic();
        }
      };
    } else {
      this.startOrchestralMusic();
    }
  }

  private stopUploadedTrack(): void {
    if (this.activeUploadedSource) {
      try {
        this.activeUploadedSource.onended = null;
        this.activeUploadedSource.stop();
      } catch {
        // Ignore already stopped buffer source
      }
      this.activeUploadedSource = null;
    }
  }

  public triggerRevertToNormal(): void {
    this.isTransformedAudioActive = false;
    this.stopUploadedTrack();
    this.stopOrchestralMusic();
    this.stopSpellDrone();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.playNoiseSweep(now, 0.35, 2200, 180, 0.35, 0);
  }

  /**
   * Starts the high-aura Doomsday orchestral score (76 BPM, 16th-note grid).
   */
  public startOrchestralMusic(): void {
    if (this.isMusicPlaying) return;
    const ctx = this.ensureContext();
    this.isMusicPlaying = true;
    this.currentStep = 0;
    this.nextStepTime = ctx.currentTime + 0.08;

    const scheduleAheadTime = 0.16;
    const stepDuration = 60 / 76 / 4; // 16th note at 76 BPM (~0.197s)

    const tick = () => {
      if (!this.isMusicPlaying || !this.ctx) return;
      while (this.nextStepTime < this.ctx.currentTime + scheduleAheadTime) {
        this.scheduleOrchestralStep(this.currentStep, this.nextStepTime, stepDuration);
        this.nextStepTime += stepDuration;
        this.currentStep = (this.currentStep + 1) % 128; // 8-bar epic cycle
      }
      this.schedulerTimer = window.setTimeout(tick, 45);
    };
    tick();
  }

  public stopOrchestralMusic(): void {
    this.isMusicPlaying = false;
    if (this.schedulerTimer !== null) {
      clearTimeout(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private scheduleOrchestralStep(step: number, time: number, stepDur: number): void {
    // 8-bar cinematic D Phrygian / Harmonic Minor progression
    // Bar 0: Dm | Bar 1: BbMaj7 | Bar 2: Gm9 | Bar 3: A7sus4->A7
    // Bar 4: Dm | Bar 5: Cm | Bar 6: Bb | Bar 7: A7(b9)
    const bar = Math.floor(step / 16);
    const beatStep = step % 16;

    const chordTable: Array<{ root: number; triad: number[]; choir: number[] }> = [
      { root: 36.71, triad: [73.42, 110.0, 146.83, 174.61], choir: [293.66, 349.23, 440.0] }, // Dm
      { root: 29.14, triad: [58.27, 87.31, 116.54, 174.61], choir: [233.08, 349.23, 440.0] }, // BbMaj7
      { root: 49.0, triad: [98.0, 116.54, 146.83, 220.0], choir: [293.66, 392.0, 466.16] }, // Gm9
      { root: 55.0, triad: [110.0, 146.83, 164.81, 220.0], choir: [277.18, 329.63, 440.0] }, // A7sus4 / A
      { root: 36.71, triad: [73.42, 110.0, 146.83, 174.61], choir: [293.66, 349.23, 523.25] }, // Dm
      { root: 32.7, triad: [65.41, 98.0, 155.56, 196.0], choir: [261.63, 311.13, 392.0] }, // Cm
      { root: 29.14, triad: [58.27, 87.31, 116.54, 146.83], choir: [233.08, 293.66, 349.23] }, // Bb
      { root: 55.0, triad: [110.0, 138.59, 164.81, 233.08], choir: [277.18, 349.23, 466.16] }, // A7(b9)
    ];

    const harmony = chordTable[bar];
    const intensity = this.spellIntensity;

    // 1. War Drums & Timpani March (heavy cinematic pulse)
    if (beatStep === 0) {
      this.playWarDrum(time, 1.0, 52, -0.15);
    } else if (beatStep === 6 || beatStep === 10) {
      this.playWarDrum(time, 0.65 + intensity * 0.2, 62, beatStep === 6 ? -0.45 : 0.45);
    } else if (beatStep === 14 && (bar % 2 === 1 || intensity > 0.3)) {
      this.playWarDrum(time, 0.78, 56, 0.2);
    }

    // Metallic anvil/rim accent on bar transitions
    if (beatStep === 0 && bar % 2 === 0) {
      this.playMetallicStrike(time, 0.25 + intensity * 0.15);
    }

    // 2. Dark Low Brass & Cellos (trigger on start of each bar)
    if (beatStep === 0) {
      this.playDarkBrassSection(
        time,
        stepDur * 15.6,
        [harmony.root, ...harmony.triad],
        0.16 + intensity * 0.08
      );
      this.playCathedralChoir(time, stepDur * 15.8, harmony.choir, 0.1 + intensity * 0.07);
    }

    // 3. Driving String Ostinato (8th notes, intensifies during spells)
    if (beatStep % 2 === 0) {
      const ostinatoPattern = [0, 1, 2, 1, 3, 2, 1, 0];
      const noteFreq = harmony.triad[ostinatoPattern[(beatStep / 2) % 8] % harmony.triad.length];
      const boost = beatStep === 0 || beatStep === 8 ? 1.25 : 0.8;
      this.playStringSpiccato(
        time,
        noteFreq * 2,
        (0.055 + intensity * 0.055) * boost,
        ((beatStep % 4) - 1.5) * 0.35
      );
    }

    // 4. Sovereign Brass Motif (soaring melody on odd/even bars)
    if (bar === 0 || bar === 4) {
      if (beatStep === 0) this.playSoloHornNote(time, 293.66, stepDur * 6, 0.14); // D4
      if (beatStep === 6) this.playSoloHornNote(time, 349.23, stepDur * 4, 0.13); // F4
      if (beatStep === 10) this.playSoloHornNote(time, 329.63, stepDur * 5, 0.14); // E4
    } else if (bar === 1 || bar === 5) {
      if (beatStep === 0) this.playSoloHornNote(time, 293.66, stepDur * 8, 0.14); // D4
      if (beatStep === 8) this.playSoloHornNote(time, 261.63, stepDur * 7, 0.13); // C4
    } else if (bar === 2 || bar === 6) {
      if (beatStep === 0) this.playSoloHornNote(time, 233.08, stepDur * 6, 0.15); // Bb3
      if (beatStep === 6) this.playSoloHornNote(time, 293.66, stepDur * 4, 0.15); // D4
      if (beatStep === 10) this.playSoloHornNote(time, 349.23, stepDur * 5, 0.16); // F4
    } else if (bar === 3 || bar === 7) {
      if (beatStep === 0) this.playSoloHornNote(time, 329.63, stepDur * 10, 0.16); // E4
      if (beatStep === 10) this.playSoloHornNote(time, 277.18, stepDur * 6, 0.15); // C#4
    }
  }

  private playWarDrum(time: number, gainAmt: number, baseFreq: number, pan: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 2.2, time);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.65, time + 0.24);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainAmt * 0.45, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.58);

    panner.pan.value = pan;

    osc.connect(gain);
    gain.connect(panner);
    panner.connect(this.musicGain!);
    osc.start(time);
    osc.stop(time + 0.62);

    // Subtle skin slap transient
    this.playNoiseSweep(time, 0.08, 120, 420, gainAmt * 0.16, pan, this.musicGain!);
  }

  private playMetallicStrike(time: number, gainAmt: number): void {
    const ctx = this.ctx!;
    [412, 687, 1140].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const p = ctx.createStereoPanner();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, time);
      g.gain.setValueAtTime(0.001, time);
      g.gain.linearRampToValueAtTime(gainAmt * (0.12 / (idx + 1)), time + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.7);
      p.pan.value = idx === 1 ? -0.5 : 0.5;
      osc.connect(g);
      g.connect(p);
      p.connect(this.musicGain!);
      osc.start(time);
      osc.stop(time + 0.75);
    });
  }

  private playDarkBrassSection(
    time: number,
    dur: number,
    freqs: number[],
    gainAmt: number
  ): void {
    const ctx = this.ctx!;
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const panner = ctx.createStereoPanner();

      osc.type = idx === 0 ? 'sawtooth' : 'sawtooth';
      osc.frequency.setValueAtTime(f, time);
      osc.detune.value = (idx - 2) * 6;

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160, time);
      filter.frequency.linearRampToValueAtTime(680 + this.spellIntensity * 520, time + dur * 0.38);
      filter.frequency.linearRampToValueAtTime(220, time + dur);
      filter.Q.value = 1.6;

      panner.pan.value = ((idx % 4) - 1.5) * 0.38;

      const voiceGain = gainAmt / Math.sqrt(freqs.length);
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(voiceGain, time + 0.16);
      gain.gain.setValueAtTime(voiceGain * 0.85, time + dur * 0.75);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(panner);
      panner.connect(this.musicGain!);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    });
  }

  private playCathedralChoir(
    time: number,
    dur: number,
    freqs: number[],
    gainAmt: number
  ): void {
    const ctx = this.ctx!;
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const formant1 = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const panner = ctx.createStereoPanner();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, time);
      osc.detune.value = (idx - 1) * 9;

      // Dark choir "Ooh/Aah" formant filter
      formant1.type = 'bandpass';
      formant1.frequency.setValueAtTime(520 + idx * 140, time);
      formant1.Q.value = 2.8;

      panner.pan.value = (idx - 1) * 0.65;

      const voiceGain = gainAmt / freqs.length;
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(voiceGain, time + dur * 0.3);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      osc.connect(formant1);
      formant1.connect(gain);
      gain.connect(panner);
      panner.connect(this.musicGain!);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    });
  }

  private playStringSpiccato(time: number, freq: number, gainAmt: number, pan: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq * 1.9, time);
    filter.Q.value = 1.4;

    panner.pan.value = pan;

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainAmt, time + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.musicGain!);
    osc.start(time);
    osc.stop(time + 0.18);
  }

  private playSoloHornNote(time: number, freq: number, dur: number, gainAmt: number): void {
    const ctx = this.ctx!;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 0.998, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(450, time);
    filter.frequency.exponentialRampToValueAtTime(1750, time + dur * 0.25);
    filter.frequency.exponentialRampToValueAtTime(620, time + dur);
    filter.Q.value = 1.8;

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainAmt, time + 0.09);
    gain.gain.setValueAtTime(gainAmt * 0.88, time + dur * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain!);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.04);
    osc2.stop(time + dur + 0.04);
  }

  private playNoiseSweep(
    time: number,
    dur: number,
    startFreq: number,
    endFreq: number,
    gainAmt: number,
    pan: number,
    dest?: AudioNode
  ): void {
    const ctx = this.ctx!;
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(startFreq, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), time + dur);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(gainAmt, time + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(dest || this.sfxGain!);

    noise.start(time);
    noise.stop(time + dur + 0.02);
  }

  /**
   * Real-time spatial surround drone & impact when user casts magic spells with hands.
   * panX: -1 (left) to +1 (right).
   */
  public updateSpellSurround(spell: SpellType, panX: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const clampedPan = Math.max(-0.95, Math.min(0.95, panX));

    if (spell === 'none') {
      if (this.currentDroneSpell !== 'none') {
        this.stopSpellDrone();
      }
      return;
    }

    if (spell !== this.currentDroneSpell) {
      this.stopSpellDrone();
      this.currentDroneSpell = spell;
      this.triggerSpellImpact(spell, clampedPan);

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      const panner = this.ctx.createStereoPanner();

      if (spell === 'shield') {
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.value = 146.83;
        osc2.frequency.value = 220.0;
        filter.type = 'bandpass';
        filter.frequency.value = 640;
        filter.Q.value = 2.5;
      } else if (spell === 'beam') {
        osc1.type = 'sawtooth';
        osc2.type = 'square';
        osc1.frequency.value = 110.0;
        osc2.frequency.value = 221.4;
        filter.type = 'bandpass';
        filter.frequency.value = 1320;
        filter.Q.value = 3.2;
      } else if (spell === 'vortex') {
        osc1.type = 'sawtooth';
        osc2.type = 'sine';
        osc1.frequency.value = 65.41;
        osc2.frequency.value = 98.0;
        filter.type = 'lowpass';
        filter.frequency.value = 340;
        filter.Q.value = 4.5;
      } else {
        // rift
        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc1.frequency.value = 73.42;
        osc2.frequency.value = 155.56;
        filter.type = 'bandpass';
        filter.frequency.value = 920;
        filter.Q.value = 2.2;
      }

      panner.pan.value = clampedPan;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(spell === 'rift' ? 0.22 : 0.16, now + 0.15);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(panner);
      panner.connect(this.sfxGain);

      osc1.start(now);
      osc2.start(now);

      this.activeDroneOsc1 = osc1;
      this.activeDroneOsc2 = osc2;
      this.activeDroneFilter = filter;
      this.activeDroneGain = gain;
      this.activeDronePanner = panner;
    } else if (this.activeDronePanner && this.activeDroneFilter) {
      // Live spatial surround tracking as the user moves their casting hand across screen
      this.activeDronePanner.pan.setTargetAtTime(clampedPan, now, 0.04);
      const shimmer = 500 + Math.abs(clampedPan) * 600 + Math.sin(now * 8) * 140;
      if (spell === 'beam' || spell === 'shield') {
        this.activeDroneFilter.frequency.setTargetAtTime(shimmer, now, 0.05);
      }
    }
  }

  private triggerSpellImpact(spell: SpellType, pan: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    if (spell === 'shield') {
      this.playNoiseSweep(now, 0.35, 600, 2600, 0.28, pan);
    } else if (spell === 'beam') {
      this.playNoiseSweep(now, 0.28, 3400, 820, 0.38, pan);
    } else if (spell === 'vortex') {
      this.playWarDrum(now, 0.75, 48, pan);
    } else if (spell === 'rift') {
      this.playWarDrum(now, 0.95, 42, 0);
      this.playNoiseSweep(now, 0.5, 400, 4200, 0.42, 0);
    }
  }

  private stopSpellDrone(): void {
    this.currentDroneSpell = 'none';
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.activeDroneGain) {
      this.activeDroneGain.gain.setTargetAtTime(0.0001, now, 0.08);
    }
    const o1 = this.activeDroneOsc1;
    const o2 = this.activeDroneOsc2;
    setTimeout(() => {
      try {
        o1?.stop();
        o2?.stop();
      } catch {
        // Ignore already stopped oscillators
      }
    }, 180);
    this.activeDroneOsc1 = null;
    this.activeDroneOsc2 = null;
    this.activeDroneFilter = null;
    this.activeDroneGain = null;
    this.activeDronePanner = null;
  }
}

export const doomAudio = new DoomAudioEngine();
