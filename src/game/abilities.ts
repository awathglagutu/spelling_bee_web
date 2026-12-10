/**
 * Character abilities.
 *
 * Each character in characters.json has an "ability" with a name and description
 * (shown to players) and an "effect" saying what it actually does in a match.
 * "power" tunes the effect (its meaning depends on the effect, see below).
 */
export type EffectId = 'none' | 'speed-duel' | 'extra-life' | 'time-freeze' | 'reveal' | 'fatal-edge';

export interface EffectInfo {
  label: string;
  kind: 'passive' | 'active';
  /** What `power` means for this effect, or '' if unused. */
  powerLabel: string;
  defaultPower: number;
  summary: string;
}

export const EFFECTS: Record<EffectId, EffectInfo> = {
  none: { label: 'No effect (cosmetic)', kind: 'passive', powerLabel: '', defaultPower: 0, summary: 'No gameplay effect.' },
  'speed-duel': {
    label: 'Typing race',
    kind: 'passive',
    powerLabel: 'Players left when it triggers',
    defaultPower: 2,
    summary: 'When only this many players are left (and this character is one of them), the match becomes a Typing Race: everyone types a running paragraph while an eraser wipes it from behind. It keeps speeding up, and surges when the leader gets far ahead. Whoever gets caught is out.',
  },
  'extra-life': {
    label: 'Extra lives',
    kind: 'passive',
    powerLabel: 'Extra lives in multiplayer',
    defaultPower: 1,
    summary: 'A misspelling costs a life instead of eliminating you. In solo you can never be eliminated.',
  },
  'time-freeze': {
    label: 'Time freeze',
    kind: 'active',
    powerLabel: 'Seconds frozen',
    defaultPower: 4,
    summary: 'Press the ability key on your turn to stop the timer. Recharges after 3 correct words.',
  },
  reveal: {
    label: 'Reveal letters + complete word',
    kind: 'active',
    powerLabel: 'Share of missing letters revealed (0–1)',
    defaultPower: 0.35,
    summary: 'When half your time has passed, some of the letters you haven’t typed yet appear in their places. Press the ability key on your turn to complete the whole word. Recharges after 4 words spelled without it.',
  },
  'fatal-edge': {
    label: 'Fatal edge (mark a rival)',
    kind: 'active',
    powerLabel: 'Rounds to recharge',
    defaultPower: 3,
    summary: 'Press the ability key to mark a random rival: until their turn ends, one wrong letter eliminates them instantly. Double-edged: once it lands, the holder is under the same rule until their own next turn ends. Recharges every few rounds.',
  },
};

export const EFFECT_IDS = Object.keys(EFFECTS) as EffectId[];

/** Correct words needed to recharge Time freeze. */
export const FREEZE_RECHARGE = 3;

/** Words spelled without help needed to recharge Little Heart's Voices' word completion. */
export const FILL_RECHARGE = 4;

export const effectPower = (a: { effect?: EffectId; power?: number }) =>
  Number.isFinite(a.power) ? (a.power as number) : EFFECTS[a.effect ?? 'none'].defaultPower;
