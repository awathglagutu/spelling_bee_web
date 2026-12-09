import type { Word } from '../data/words';
import { settings } from '../core/store';

/**
 * The narrator reads out each word.
 *
 * It prefers recorded files: put recordings in public/assets/voice and set
 * `audio` on a word in data/words.json (e.g. "/assets/voice/abolish.mp3").
 * Words without a recording use the browser's text-to-speech, with the voice,
 * speed and volume chosen in Settings → Audio.
 */
let currentAudio: HTMLAudioElement | null = null;

/** English voices the browser offers (for the Settings picker). */
export function englishVoices(): SpeechSynthesisVoice[] {
  return (window.speechSynthesis?.getVoices() ?? []).filter((v) => /^en/i.test(v.lang));
}

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = englishVoices();
  const chosen = settings().voiceName;
  return (
    (chosen && voices.find((v) => v.name === chosen)) ||
    voices.find((v) => /en(-|_)(GB|US)/i.test(v.lang) && /natural|google|samantha|daniel/i.test(v.name)) ||
    voices[0]
  );
}

function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) return resolve();
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    const s = settings();
    u.rate = s.voiceRate;
    u.volume = Math.max(0, Math.min(1, s.volume.voice * s.volume.master));
    u.pitch = 1;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    synth.speak(u);
    // Safety net in case the browser never fires onend
    setTimeout(resolve, 4000);
  });
}

export const narrator = {
  async sayWord(w: Word, { intro = true } = {}) {
    this.stop();
    if (w.audio) {
      currentAudio = new Audio(w.audio);
      const s = settings();
      currentAudio.volume = Math.max(0, Math.min(1, s.volume.voice * s.volume.master));
      await currentAudio.play().catch(() => speak(w.word));
      return;
    }
    await speak(intro ? `Spell: ${w.word}.` : `${w.word}.`);
  },
  /** Say any text (used by the "Test voice" button). */
  say(text: string) {
    this.stop();
    return speak(text);
  },
  stop() {
    window.speechSynthesis?.cancel();
    currentAudio?.pause();
    currentAudio = null;
  },
};

// Some browsers load voices asynchronously
window.speechSynthesis?.addEventListener?.('voiceschanged', () => pickVoice());
