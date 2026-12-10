import { audioCtx, masterOut, noiseBuffer, mtof, whenAudioAllowed } from './engine';

/**
 * Each character has its own main-menu theme.
 *
 * Until real tracks exist, a small generated loop is played from the
 * settings below (tempo, key, chord progression, arpeggio). To use a real
 * song instead, set "music" in characters.json (e.g. "/characters/rin/theme.mp3")
 * — it will loop and crossfade the same way.
 */
export interface TrackDef {
  title: string;
  src?: string;
  bpm: number;
  /** MIDI note of the key's root (57 = A3). */
  root: number;
  mode: keyof typeof MODES;
  /** Scale degrees (0-6), one chord per bar. */
  prog: number[];
  /** Indexes into the chord tones (0-5) for each eighth note. */
  arp: number[];
  lead: OscillatorType;
  kick: boolean;
  hats: boolean;
  cutoff: number;
}

const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
};

interface Playing {
  out: GainNode;
  stop: (fade: number) => void;
}

function chordTones(def: TrackDef, degree: number) {
  const s = MODES[def.mode];
  const note = (d: number) => def.root + s[d % 7] + 12 * Math.floor(d / 7);
  const c = [note(degree), note(degree + 2), note(degree + 4)];
  return [...c, ...c.map((n) => n + 12)];
}

function startGenerated(c: AudioContext, dest: AudioNode, def: TrackDef): Playing {
  const out = c.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const spb = 60 / def.bpm / 4; // seconds per 16th
  let step = 0;
  let next = c.currentTime + 0.06;

  const voice = (freq: number, t: number, dur: number, type: OscillatorType, gain: number, cutoff: number, attack = 0.01) => {
    const o = c.createOscillator();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
  };

  const kick = (t: number) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.3);
  };

  const hat = (t: number) => {
    const s = c.createBufferSource();
    s.buffer = noiseBuffer(c);
    const f = c.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    const g = c.createGain();
    g.gain.setValueAtTime(0.025, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f).connect(g).connect(out);
    s.start(t);
    s.stop(t + 0.06);
  };

  const schedule = (n: number, t: number) => {
    const s = n % 16;
    const bar = Math.floor(n / 16) % def.prog.length;
    const tones = chordTones(def, def.prog[bar]);
    if (s === 0) {
      // soft pad
      tones.slice(0, 3).forEach((m) => {
        voice(mtof(m), t, spb * 16, 'sawtooth', 0.018, def.cutoff * 0.6, 0.5);
        voice(mtof(m) * 1.004, t, spb * 16, 'triangle', 0.02, def.cutoff, 0.5);
      });
      voice(mtof(tones[0] - 12), t, spb * 7, 'sine', 0.09, 400, 0.02);
    }
    if (s === 10) voice(mtof(tones[0] - 12), t, spb * 5, 'sine', 0.07, 400, 0.02);
    if (s % 2 === 0) {
      const idx = def.arp[(s / 2) % def.arp.length];
      voice(mtof(tones[idx % tones.length] + 12), t, spb * 2.6, def.lead, def.lead === 'square' || def.lead === 'sawtooth' ? 0.022 : 0.05, def.cutoff);
    }
    if (def.kick && (s === 0 || s === 8)) kick(t);
    if (def.hats && s % 4 === 2) hat(t);
  };

  const timer = window.setInterval(() => {
    while (next < c.currentTime + 0.15) {
      schedule(step, next);
      next += spb;
      step++;
    }
  }, 25);

  return {
    out,
    stop(fade) {
      const t = c.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => {
        clearInterval(timer);
        out.disconnect();
      }, fade * 1000 + 300);
    },
  };
}

function startFile(c: AudioContext, dest: AudioNode, src: string): Playing {
  const out = c.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const el = new Audio(src);
  el.loop = true;
  el.crossOrigin = 'anonymous';
  el.preload = 'auto';
  c.createMediaElementSource(el).connect(out);
  let stopped = false;
  // phones may refuse to start until a tap finishes: try again on the next tap or key
  const tryPlay = () => {
    if (!stopped && el.paused) el.play().catch(() => {});
  };
  tryPlay();
  const unlisten = whenAudioAllowed(tryPlay);
  return {
    out,
    stop(fade) {
      const t = c.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.linearRampToValueAtTime(0, t + fade);
      stopped = true;
      unlisten();
      setTimeout(() => {
        el.pause();
        out.disconnect();
      }, fade * 1000 + 300);
    },
  };
}

class MusicPlayer {
  private bus: GainNode | null = null;
  private an: AnalyserNode | null = null;
  private volume = 0.7;
  private matchLevel = 0.35;
  private current: Playing | null = null;
  private currentKey = '';
  private enabled = true;
  private ducked = false;

  private ensureBus() {
    const c = audioCtx();
    const m = masterOut();
    if (!c || !m) return null;
    if (!this.bus) {
      this.bus = c.createGain();
      this.bus.gain.value = this.level();
      // The visualizer listens here, after the on/off and volume controls,
      // so it shows a flat line when the music is off.
      this.an = c.createAnalyser();
      this.an.fftSize = 2048;
      this.an.smoothingTimeConstant = 0.78;
      this.bus.connect(this.an).connect(m);
    }
    return c;
  }

  private level() {
    if (!this.enabled) return 0;
    return 0.85 * this.volume * (this.ducked ? this.matchLevel : 1);
  }

  /** Analyser for the menu visualizer (null until audio has started). */
  analyser() {
    return this.an;
  }

  setVolume(v: number) {
    this.volume = v;
    this.applyLevel();
  }

  /** Music level during matches, as a share of the normal volume (0 = silent). */
  setMatchLevel(v: number) {
    this.matchLevel = v;
    this.applyLevel();
  }

  private applyLevel() {
    const c = audioCtx();
    if (!c || !this.bus) return;
    this.bus.gain.cancelScheduledValues(c.currentTime);
    this.bus.gain.setTargetAtTime(this.level(), c.currentTime, 0.25);
  }

  /** Crossfade to a track. Calling again with the same key does nothing. */
  play(key: string, def: TrackDef) {
    const c = this.ensureBus();
    if (!c || !this.bus || key === this.currentKey) return;
    this.current?.stop(0.9);
    this.currentKey = key;
    const next = def.src ? startFile(c, this.bus, def.src) : startGenerated(c, this.bus, def);
    next.out.gain.linearRampToValueAtTime(1, c.currentTime + 1.2);
    this.current = next;
  }

  stop() {
    this.current?.stop(0.8);
    this.current = null;
    this.currentKey = '';
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    this.applyLevel();
  }

  /** Lower the music under gameplay so the narrator is clear. */
  duck(on: boolean) {
    this.ducked = on;
    this.applyLevel();
  }
}

export const music = new MusicPlayer();
