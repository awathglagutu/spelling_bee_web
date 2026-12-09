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
    label: 'Speed Typing duel',
    kind: 'passive',
    powerLabel: 'Players left when it triggers',
    defaultPower: 2,
    summary: 'When only this many players are left (and this character is one of them), the match switches to Speed Typing: the word is shown on screen and the timer is short.',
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
    label: 'Reveal letters',
    kind: 'passive',
    powerLabel: 'Share of missing letters revealed (0–1)',
    defaultPower: 0.35,
    summary: 'When half your time has passed, some of the letters you haven’t typed yet appear in their places.',
  },
  'fatal-edge': {
    label: 'Fatal edge',
    kind: 'passive',
    powerLabel: '',
    defaultPower: 0,
    summary: 'While this character is still in the match, opponents are eliminated the moment they type a wrong letter, without pressing Enter.',
  },
};

export const EFFECT_IDS = Object.keys(EFFECTS) as EffectId[];

/** Correct words needed to recharge Time freeze. */
export const FREEZE_RECHARGE = 3;

export const effectPower = (a: { effect?: EffectId; power?: number }) =>
  Number.isFinite(a.power) ? (a.power as number) : EFFECTS[a.effect ?? 'none'].defaultPower;
