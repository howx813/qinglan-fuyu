/**
 * Procedural Web Audio soundscape for 《青岚浮屿》.
 * Zero external audio dependency; auto-unlocks on first user gesture; persists mute state.
 */
const PENTATONIC_HZ = [392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private waterfallFilter: BiquadFilterNode | null = null;
  private waterfallGain: GainNode | null = null;
  private muted: boolean;
  private chimeCombo = 0;

  constructor() {
    this.muted = localStorage.getItem('qinglan_muted') === '1';
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    localStorage.setItem('qinglan_muted', m ? '1' : '0');
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0.0 : 0.72, this.ctx.currentTime, 0.08);
    }
  }

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0.0 : 0.72;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Create shared pink-ish noise buffer for mountain breeze & waterfall roar
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.12) * 0.45;
    }

    // Dynamic high-altitude wind bed
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.06;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windFilter = windFilter;
    this.windGain = windGain;

    // Spatialized Waterfall cascade sound bed
    const wfSrc = ctx.createBufferSource();
    wfSrc.buffer = buf;
    wfSrc.loop = true;
    const wfFilter = ctx.createBiquadFilter();
    wfFilter.type = 'lowpass';
    wfFilter.frequency.value = 720;
    const wfGain = ctx.createGain();
    wfGain.gain.value = 0.0;
    wfSrc.connect(wfFilter).connect(wfGain).connect(master);
    wfSrc.start();
    this.waterfallFilter = wfFilter;
    this.waterfallGain = wfGain;
  }

  public updateAmbience(speed: number, isGliding: boolean, waterfallFlow: number, distToWaterfall: number): void {
    if (!this.ctx || !this.windFilter || !this.windGain || !this.waterfallGain || !this.waterfallFilter) return;
    const now = this.ctx.currentTime;

    const targetFreq = isGliding ? 520 + Math.min(speed * 26, 620) : 280 + Math.min(speed * 14, 240);
    const targetWindGain = isGliding ? 0.18 + Math.min(speed * 0.008, 0.14) : 0.055;
    this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.15);
    this.windGain.gain.setTargetAtTime(targetWindGain, now, 0.15);

    const prox = Math.max(0, 1.0 - distToWaterfall / 68.0);
    const wfVol = waterfallFlow * prox * prox * 0.28;
    this.waterfallGain.gain.setTargetAtTime(wfVol, now, 0.2);
    this.waterfallFilter.frequency.setTargetAtTime(520 + prox * 950, now, 0.2);
  }

  public playFootstep(surface: 'grass' | 'stone' | 'water' | 'wood'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();

    if (surface === 'water') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(580 + Math.random() * 180, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.11);
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    } else if (surface === 'wood') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(175 + Math.random() * 35, now);
      osc.frequency.exponentialRampToValueAtTime(85, now + 0.07);
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    } else if (surface === 'stone') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(260 + Math.random() * 50, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.06);
      g.gain.setValueAtTime(0.07, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(135 + Math.random() * 25, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.06);
      g.gain.setValueAtTime(0.05, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    }

    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playJump(isKiteOpen: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isKiteOpen ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isKiteOpen ? 310 : 210, now);
    osc.frequency.exponentialRampToValueAtTime(isKiteOpen ? 640 : 380, now + 0.16);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playWindChime(boost = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const baseHz = PENTATONIC_HZ[this.chimeCombo % PENTATONIC_HZ.length];
    this.chimeCombo++;

    const notes = boost ? [baseHz, baseHz * 1.25, baseHz * 1.5] : [baseHz, baseHz * 2.0];
    notes.forEach((hz, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, now + i * 0.04);
      g.gain.setValueAtTime(boost ? 0.14 : 0.11, now + i * 0.04);
      g.gain.exponentialRampToValueAtTime(0.0008, now + i * 0.04 + (boost ? 0.85 : 0.55));
      osc.connect(g).connect(this.masterGain);
      osc.start(now + i * 0.04);
      osc.stop(now + i * 0.04 + 0.9);
    });
  }

  public playValveTurnTick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(112, now);
    osc.frequency.exponentialRampToValueAtTime(74, now + 0.09);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 340;
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(f).connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playWaterfallAwakenChord(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = [196.0, 293.66, 392.0, 523.25, 659.25, 783.99];
    chord.forEach((hz, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = idx < 2 ? 'triangle' : 'sine';
      const t = now + idx * 0.08;
      osc.frequency.setValueAtTime(hz, t);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 2.2);
      osc.connect(g).connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 2.3);
    });
  }
}
