import type { Word } from '../data/words';

/**
 * The narrator reads out each word.
 *
 * You're replacing the voice, so this is written to prefer recorded files:
 * put recordings in public/assets/voice and set `audio` on each word in
 * data/words.json (e.g. "/assets/voice/abolish.mp3"). Words without a
 * recording fall back to the browser's built-in text-to-speech.
 */
let currentAudio: HTMLAudioElement | null = null;

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  return (
    voices.find((v) => /en(-|_)(GB|US)/i.test(v.lang) && /natural|google|samantha|daniel/i.test(v.name)) ??
    voices.find((v) => /^en/i.test(v.lang))
  );
}

function speak(text: string, rate = 0.92): Promise<void> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) return resolve();
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = rate;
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
      await currentAudio.play().catch(() => speak(w.word));
      return;
    }
    await speak(intro ? `Spell: ${w.word}.` : `${w.word}.`);
  },
  stop() {
    window.speechSynthesis?.cancel();
    currentAudio?.pause();
    currentAudio = null;
  },
};

// Some browsers load voices asynchronously
window.speechSynthesis?.addEventListener?.('voiceschanged', () => pickVoice());
