# Spelling Bee — Web

The web remake of the Java spelling bee. Dark, Phigros-inspired interface with slanted panels, character art, per-character menu music, and a turn-based elimination match.

This version is the **interactive interface**: every screen works and is animated. Opponents and multiplayer are simulated for now, until real bots and a server are built.

## Run it

You need [Node.js](https://nodejs.org) (version 18 or newer).

```bash
cd spelling_bee_web
npm install      # first time only
npm run dev      # opens at http://localhost:5173
```

`npm run build` creates a `dist/` folder you can upload to any static web host (GitHub Pages, Netlify, itch.io…).

## Controls

| Where | Key | Action |
|---|---|---|
| Menu | Enter | Play solo |
| Menu | M / D / C | Multiplayer / Difficulty / Character |
| Anywhere | Esc | Close panel, or leave match |
| Your turn | Type | Spell the word |
| Your turn | Enter | Submit |
| Your turn | Space | Hear the word again |
| Your turn (Hard) | ? | Reveal the definition (resets streak) |

## Project layout

```
src/
  main.ts                 starts the app, registers screens
  core/                   router (screen wipes), saved profile, DOM helpers
  data/
    characters.ts         characters: name, art, menu theme, planned ability
    difficulties.ts       EZ / NORM / HARD / EXT / MAST settings
    words.json            word list (converted from the Java words.txt)
  screens/
    splash.ts             title screen (also unlocks audio)
    menu.ts               main menu
    characters.ts         character select
    game.ts               lobby + match + win/lose
    panels/               difficulty, settings (name), multiplayer host/join
  audio/
    music.ts              per-character menu music (crossfades)
    narrator.ts           reads the word (recordings first, text-to-speech fallback)
    sfx.ts                UI sounds
  net/room.ts             multiplayer rooms with one-time codes (simulated for now)
  game/bot.ts             placeholder opponents
  ui/                     overlays, icons, placeholder portraits
  styles/                 tokens.css holds all colours, fonts and the slant angle
```

## Customising

- **Character art**: drop an image in `public/assets/characters/` and set `art: '/assets/characters/rin.png'` on the character in `src/data/characters.ts`. Tall transparent PNGs (about 2:3) work best. Until then, a generated ink-style placeholder is drawn.
- **Character music**: put a track in `public/assets/music/` and add `src: '/assets/music/rin.mp3'` to that character's `theme`. It loops and crossfades when the player switches characters. Without a file, a small generated tune plays.
- **Narrator voice**: put recordings in `public/assets/voice/` and set `"audio": "/assets/voice/abolish.mp3"` on each word in `src/data/words.json`. Words without a recording use the browser's text-to-speech.
- **Colours / fonts / slant**: `src/styles/tokens.css`.
- **Difficulty tuning**: `src/data/difficulties.ts` (time per word, word length, hints, replays).

## Next steps

- **Multiplayer server**: replace `createRoom` / `joinRoom` in `src/net/room.ts` with a WebSocket version (for example a small Node server, or a hosted service). The game screen only uses the `Room` interface, so the UI doesn't need to change.
- **Bots**: replace `src/game/bot.ts` with the real bot behaviour.
- **Character abilities**: each character already has an `ability` entry; the match loop in `screens/game.ts` is where they would hook in (e.g. freezing the timer, adding a second word).
