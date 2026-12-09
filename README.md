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
| Your turn | Tab | Use your ability (if it's an active one) |

Space, ? and Tab can be changed in Settings → Controls.

## Project layout

```
src/
  main.ts                 starts the app, registers screens
  core/                   router (screen wipes), saved profile, DOM helpers
  data/
    characters.json       characters: name, image framing, theme, planned ability
    character-schema.ts   what each field in characters.json means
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
    presets.ts            generated placeholder tunes
    narrator.ts           reads the word (recordings first, text-to-speech fallback)
    sfx.ts                UI sounds
  net/room.ts             multiplayer rooms with one-time codes (simulated for now)
  game/bot.ts             placeholder opponents
  ui/                     overlays, icons, character art (art.ts), placeholder portraits,
                          ambience.ts (particles, light, god rays, bursts), orbit.ts (ring around Play)
  studio/                 the character studio page (dev only)
public/characters/<id>/   each character's image and music
  styles/                 tokens.css holds all colours, fonts and the slant angle
```

## Characters: images, framing and theme

Everything about a character lives in two places:

- `src/data/characters.json`: name, title, ability, accent colour, music, and how the image is framed.
- `public/characters/<id>/`: that character's image and music files (e.g. `public/characters/rin/art.png`).

The easy way to edit them is the **character studio**. Run `npm run dev` and open **http://localhost:5173/studio.html**:

1. Pick a character on the left (or add a new one by typing an id and pressing **Add**).
2. Drop an image onto the **Image** box. It's copied into `public/characters/<id>/` for you.
3. Line it up in each of the four frames (main menu, character select, match lineup, profile badge):
   drag to move, scroll to zoom, arrow keys to nudge (Shift for bigger steps), `+`/`-` to zoom, `Ctrl+Z` to undo.
   The sliders show exact numbers; "Copy framing from" reuses one frame's framing as a starting point.
4. In **Theme**, set the accent colour, the song title, and drop a music file (or pick a generated tune).
   **Preview** plays it.
5. Press **Save** (`Ctrl+S`), then reload the game tab to see it.

Saving writes `characters.json` and keeps the previous version as `characters.backup.json` (not committed).
Re-exporting an image with the same file name and dropping it again replaces it and keeps your framing.

Framing numbers are measured in % of the frame's height: `x` moves left/right from the centre, `y` is the gap from the
frame's top to the image's top, and `scale` is image height ÷ frame height. You can also edit them directly in `characters.json`.

Tips: tall PNGs with a transparent background look best. Set `"locked": true` to show a character as a black silhouette
that can't be picked yet.

## Ambience: each character's atmosphere

Every character brings their own atmosphere to the menu: a light, a colour wash over the background, drifting
particles, god rays, and a ring that slowly turns around the Play button. It's set per character in `characters.json`
under `ambience`, and the **Ambience** card in the character studio has a live preview of it.

| field | what it does |
|---|---|
| `particles` | `feathers`, `sparks`, `hearts`, `snow`, `embers`, `dust` or `none` |
| `density` | how many, 0.25–2 (1 = normal) |
| `color` | colour of the light, rays and particles; `""` = the accent colour |
| `light` | where the light comes from: `top`, `top-left`, `top-right`, `left`, `right`, `bottom`, `none` |
| `glow` | brightness of that light, 0–1 |
| `rays` | god rays from the light, 0 = off, 1 = full |
| `tint` | how strongly the background is washed with the colour, 0–1 |
| `ring` | the ring around Play: `ticks`, `digital`, `hearts`, `clock`, `notched`, `none` |
| `moments` | the particle style's rare moment: a glitch slice on strong beats (sparks), a blade glint (embers), time stopping for a moment (snow) |

Particles fall or rise in three depth layers: far (small, soft, dim), middle, and a rare large, out-of-focus one that drifts
in front of everything. They soften where they cross the visualizer line and react a little to the bass.

Where it shows: fully on the main menu (and behind its panels); at ~60% while you browse **Select character**
(hovering a card previews that character's ambience); only the colour and a few far particles during a match; nothing during
a typing race. When an ability fires in a match, its owner's particles burst from their seat (snow for a freeze, embers on a mark,
hearts for a saved miss, feathers over revealed letters, sparks when a typing race starts).

Players can turn things down in **Settings → Display → Effects**: *Ambient effects* Full / Reduced / Off (Off keeps the still
colour and light), and *Ability bursts* None / Mine / Everyone. *Reduce motion* also stops the particles.

## Abilities

Each character's `ability` in `characters.json` has a `name` and `desc` (shown to players) and an `effect` (what it does).
Pick the effect in the character studio, or edit it by hand. `power` tunes it:

| effect | kind | what it does | `power` |
|---|---|---|---|
| `speed-duel` | passive | When this few players are left (and this character is one), the match becomes a **Typing Race**: everyone types one running paragraph (easy words first, harder further on) while an eraser wipes it from behind, speeding up from 22 to 150 wpm. Whoever gets caught is out. | players left (2) |
| `extra-life` | passive | A miss costs a life instead of eliminating. In solo, the player can never be eliminated. | extra lives in multiplayer (1) |
| `time-freeze` | active | Press the ability key (default **Tab**) on your turn to stop the timer. Recharges after 3 correct words. | seconds (4) |
| `reveal` | passive | At half time, some letters you haven't typed yet appear in their slots. | share revealed (0.35) |
| `fatal-edge` | active | Press the ability key to mark a random rival: until their turn ends, one wrong letter eliminates them instantly. Double-edged: the holder is *always* under that rule. | rounds to recharge (3) |
| `none` | – | Cosmetic. | – |

Bots and other players use their characters' abilities too (bots holding Fatal edge mark someone when it's ready). The typing race lives in `src/game/race.ts`; its eraser speed is set in `ERASER` at the top of that file. The code is in `src/game/abilities.ts` and `src/screens/game.ts`.

## Word lists and progression

`src/data/words.json` holds five lists (`ez`, `norm`, `hard`, `ext`, `mast`), converted from the spelling bee word document:

```json
{ "word": "armor", "accept": ["armor", "armour"], "definition": "..." }
```

`word` is what the narrator says, `accept` lists every spelling that counts (British/American, homophones like rye/wry),
and `definition` is the hint. Easy, Normal and Hard words all have definitions; for any word without one, the game looks
it up online the first time it's needed and remembers it.

With **Progressive difficulty** on (Settings → Gameplay), the timer gets a little shorter every round and the words move up
to the next list every few rounds, starting from the difficulty you picked. The Gameplay tab shows a preview of the curve.
**Charg mode** lets the 45-letter lake word turn up in any difficulty.

## Other customising

- **Music during matches**: Settings → Audio → "Music during matches" (all the way down = off), or the ♪ button next to Leave in a match.
- **Narrator voice**: put recordings in `public/assets/voice/` and set `"audio": "/assets/voice/abolish.mp3"` on each word in `src/data/words.json`. Words without a recording use the browser's text-to-speech.
- **Colours / fonts / slant**: `src/styles/tokens.css` (the accent colour is set per character).
- **Difficulty tuning**: `src/data/difficulties.ts` (time per word, word length, hints, replays).
- **Generated tunes**: `src/audio/presets.ts`.

## Next steps

- **Multiplayer server**: replace `createRoom` / `joinRoom` in `src/net/room.ts` with a WebSocket version (for example a small Node server, or a hosted service). The game screen only uses the `Room` interface, so the UI doesn't need to change.
- **Bots**: replace `src/game/bot.ts` with the real bot behaviour.
- **Character abilities**: each character already has an `ability` entry in `characters.json`; the match loop in `screens/game.ts` is where they would hook in (e.g. freezing the timer, adding a second word).
