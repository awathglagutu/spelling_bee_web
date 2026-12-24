# Spelling Bee — Web

The web remake of the Java spelling bee. Dark, Phigros-inspired interface with slanted panels, character art, per-character menu music, and a turn-based elimination match.

Solo matches are against bots; multiplayer runs through a small game server on your computer, shared with friends by a link.

## Run it: the launcher

You need [Node.js](https://nodejs.org) (version 18 or newer).

**Windows:** double-click **`Launcher.bat`** (it installs packages the first time).
**Anywhere:** `npm install` once, then `npm run launcher`.

The launcher opens in your browser at http://localhost:7777 (only your computer can reach it):

1. **Start** builds the game if you changed anything, starts the game server, and opens an online link.
2. **Copy** the link (or Ctrl+click / Open it) and send it to friends.
3. **Play** opens the game for you. Press **Multiplayer → Host**. Friends open the link and press **Multiplayer → Join**:
   public rooms are listed there (tap one, or **Join quickly**); for a private room they type your code in the search box.
4. **Studio** opens the character studio. **Rebuild** puts your latest changes into the game
   (the launcher shows "Changes not built" when you have some; players see them after reloading).

Also in the launcher:
- **Bots in rooms:** *Off* (real players only), *Host adds* (a "+ Bot" button in the room lobby; × on a bot removes it),
  or *Auto-join* (two bots join each new room on their own).
- **Share online:** turn the public link on or off, and choose **Temporary link** (new every start) or **My domain**
  (your own address, see below). **Start when the launcher opens** skips pressing Start.
- **Rooms** shows every room, who's in it and whether it's playing. **Log** (or the `L` key) shows what's happening.
- The **power button** stops everything. Closing the launcher's console window does too.

### The online link (Cloudflare quick tunnel)
The public link comes from Cloudflare's free `cloudflared` tool. Install it once:
`winget install --id Cloudflare.cloudflared` (Windows), then reopen the launcher.
No account is needed. The link is new every time you press Start and lasts until you stop.
Without cloudflared, friends on the same Wi-Fi can still join with the "Same Wi-Fi" address the launcher shows
(Windows may ask you to allow Node.js through the firewall the first time).

### Your own domain (Cloudflare named tunnel)
Instead of a new temporary link each time, friends can always use your domain (for example `cecehhelpsketch.my`).
Set it up once in Cloudflare, then switch the launcher to it.

1. **Cloudflare dashboard → Networks → Tunnels:** create a tunnel (or use yours) and add a route / published
   application: your domain → service `http://localhost:5173` (any free port works; it must match the launcher).
2. **Launcher → Options:** keep **Share online** on, pick **My domain**, and fill in:
   - **Domain:** `cecehhelpsketch.my`
   - **Local port:** the port your route points to (`5173`)
   - **Tunnel token:** from the tunnel's page in the dashboard (the long `eyJ…` text in its install command;
     pasting the whole command works too). Leave it empty if cloudflared already runs as a Windows service for
     this tunnel (`cloudflared service install <token>`): the launcher then uses that service.
3. **Start.** The launcher answers on that port too (only this computer can reach it), connects the tunnel, and
   opens `https://<your domain>` itself to check it really reaches the game. If not, it says what to check
   (usually the route's port).

Good to know:
- The token is saved in `launcher/settings.json`, which is not committed to git, and never shown on the launcher page.
  **Remove** under the field deletes it. You can also set `TUNNEL_TOKEN` in the environment instead.
- With your domain on port 5173, **Studio** opens on 5174 instead (the studio can save files, so it never shares a
  port with the internet). `npm run dev` can't use that port while the launcher shares your domain.
- **Temporary link** still works exactly as before; switch back any time, even while running.
- The game's room lobby shows the host which address to give friends (your domain or the temporary link).

### Images and loading speed
Your original character images stay as they are in `public/characters/` (the studio uses them). When the game is
built, each one also gets two light WebP copies sized for how it's shown (a large one for the menu portrait,
a small one for cards and seats), usually 30–800 KB instead of 2–5 MB. The game loads those, warms up every
character's image in the background on the menu, and the server lets browsers keep them, so reloading or
re-entering Select character doesn't download them again. This is why changing an image needs a **Rebuild**
before players see it. (The copies are made with `sharp`, installed by `npm install`.)

### Developing
```bash
npm run dev      # the game with live reload, at http://localhost:5173 (studio at /studio.html)
npm run serve    # only the game server (port 8787, serves dist/); BOTS=off|add|auto to choose bots
npm run build    # type-check and build dist/
```
`npm run dev` forwards multiplayer to the game server, so run `npm run serve` (or the launcher) alongside it to test rooms.

## Controls

| Where | Key | Action |
|---|---|---|
| Menu | Enter | Play solo |
| Menu | M / P / D / C | Multiplayer / Practice / Difficulty / Character |
| Practice | N | Create a new record |
| Practice | ↑ / ↓ | Move between records |
| Practice | C | Change character (comes back to Practice) |
| Join (Browse rooms) | / | Search, or type a room code |
| Join (Browse rooms) | ↑ / ↓, Enter | Pick a room, join it |
| Join (Browse rooms) | Q | Join quickly |
| Join (Browse rooms) | F | Filters (narrow windows) |
| Anywhere | Esc | Close panel, or leave match |
| Your turn | Type | Spell the word |
| Your turn | Enter | Submit |
| Your turn | Space | Hear the word again |
| Your turn (Hard) | ? | Reveal the definition (resets streak) |
| Your turn | Tab | Use your ability (if it's an active one) |

Space, ? and Tab can be changed in Settings → Controls.

## Phones and tablets

The game also runs on phones held sideways and on tablets. A computer with a mouse never sees any of this:
everything is switched on by two classes that `src/ui/device.ts` puts on `<html>` only on touch screens.

- **On-screen keyboard** (match, practice and the typing race) instead of the phone's own keyboard, which would
  cover half the screen and could suggest the spelling. Keys react on touch, Backspace repeats while held,
  and a Space key appears during the typing race. A physical keyboard still works alongside it.
- **Compact layout** on phones held sideways: the match and menu are redrawn smaller; windows (settings,
  profile, difficulty, multiplayer, results), Character select and Practice keep their desktop layout,
  scaled to fit the screen.
- **Fair timing:** touch players get about 1 s + 0.15 s per letter extra per word (shrinking as rounds speed up),
  and the typing race's eraser is gentler when a racer is on touch. In rooms the host applies it.
- **Phones:** animated portraits are off (they stutter), background effects are lighter, and the first tap goes
  full screen and stays sideways where the browser allows it (Android; iPhones keep the browser bars).
- **Limits:** held upright, a phone shows "Turn your phone sideways"; under 600 × 300 the game shows
  "Screen too small". Studio and the launcher are for computers.

To preview on a computer, add `?compact=1&touch=1` to the address (and make the window about 844 × 390).

## How multiplayer works

- `server/game-server.mjs` serves the built game and runs rooms over a WebSocket (`/ws`): one-time codes,
  host/join, start, bots, and passing messages between players. It never needs the game rules.
- The **host's game runs the match** (turn order, words, timers, abilities, bots, the typing race) and tells everyone
  what happens; the other players' games follow along and send only what they do on their own turn
  (letters typed, submit, ability key, race progress). Messages are listed in `src/net/protocol.ts`.
- Everyone plays with the host's difficulty and progression settings. While the room waits, the host can rename it,
  switch it **Public** (listed in Join → Browse rooms) or **Private** (joined only with the code), and change the difficulty
  and Progressive; guests see the changes as they happen. New rooms are public or private as the host last chose.
- **Browse rooms** (Multiplayer → Join) shows every public room live, with the host's character, name, difficulty and
  seats. Filters: difficulty, players in the room, Progressive, rooms in a match, rooms with bots. **Join quickly** (Q)
  asks the server for the fullest open room that fits the filters. The search box also takes a room code.
- If a player disconnects mid-match they're out; if the **host** leaves, the room closes for everyone.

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
    practice.ts           practice records + configuration window
    rooms.ts              Browse rooms (Multiplayer → Join): public room list, filters, Join quickly
    panels/               difficulty, settings (name), multiplayer host/join, word picker (words.ts)
  audio/
    music.ts              per-character menu music (crossfades)
    presets.ts            generated placeholder tunes
    narrator.ts           reads the word (recordings first, text-to-speech fallback)
    sfx.ts                UI sounds
  net/room.ts             multiplayer rooms with one-time codes (WebSocket to the game server)
  net/protocol.ts         the match messages between host and players
  game/bot.ts             placeholder opponents
  game/practice.ts        practice records: settings, defaults, names, estimated level
  game/word-search.ts     finding words: search, filters, reading a pasted list
  ui/                     overlays, icons, character art (art.ts), placeholder portraits,
                          ambience.ts (particles, light, god rays, bursts), orbit.ts (ring around Play)
  studio/                 the character studio page (dev only)
server/game-server.mjs    multiplayer server + serves the built game (port 8787)
launcher/                 the launcher (launcher.mjs) and its page (ui/)
Launcher.bat              double-click to open the launcher on Windows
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
   Optional: drop a looping **video** (MP4 or WebM) into the **Video** box under the image. It plays in the character's
   **details window** (tap the main-menu portrait), using the main-menu framing: the still shows first and the
   animation dissolves in over it once the window has opened. The main menu itself always shows the still image.
   In the studio, hover the Main menu preview to see the animation (or press **Keep playing**). Export it on the same canvas as the image so it lines up (the studio warns if the
   shape differs). Tick "Also play on the hovered card" to animate that character's card in Character select too.
   **Check the loop** jumps to just before the end so you can watch the seam. Keep it short: a few seconds at
   1080p is usually under 10 MB. Players can turn videos off in Settings → Display → **Animated portraits**
   (they also stay still when motion is reduced).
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
| `speed-duel` | passive | When this few players are left (and this character is one), the match becomes a **Typing Race**: everyone types one running paragraph (easy words first, harder further on) while an eraser wipes it from behind. It starts at 26 wpm and gains 2.2 wpm a second (up to 180), and on top of that it **surges** when the leading racer is far ahead of it: +1 wpm for every letter of lead past 35, up to +120. Whoever gets caught is out. | players left (2) |
| `extra-life` | passive | A miss costs a life instead of eliminating. In solo, the player can never be eliminated. | extra lives in multiplayer (1) |
| `time-freeze` | active | Press the ability key (default **Tab**) on your turn to stop the timer. Recharges after 3 correct words. | seconds (4) |
| `reveal` | active | At half time, some letters you haven't typed yet appear in their slots (passive). Press the ability key on your turn to complete the whole word: it scores but doesn't count toward your streak. Recharges after 4 words spelled without it (`FILL_RECHARGE`). | share revealed (0.35) |
| `fatal-edge` | active | Press the ability key to mark a random rival: until their turn ends, one wrong letter eliminates them instantly. Double-edged: once the mark lands, the holder is under the same rule until the end of their own next turn (only when they use it). The target roulette takes about 1–1.5 s. | rounds to recharge (3) |
| `none` | – | Cosmetic. | – |

Bots and other players use their characters' abilities too (bots holding Fatal edge mark someone when it's ready). The typing race lives in `src/game/race.ts`; its eraser speed and surge are set in `ERASER` at the top of that file. The code is in `src/game/abilities.ts` and `src/screens/game.ts`.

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

## Practice mode

**Practice** (main menu, or `P`) is for drilling words without a match. A *record* is one saved setup:

- **Words**: *By rules* draws from word lists (any mix of EZ to MAST) within a word length range (the chart shows how many
  words have each length); *My words* uses exactly the words you pick (see below). Then words per run, order, and whether
  missed words come back later in the run.
- **Timer**: off, a fixed number of seconds, or base + seconds per letter (copy any difficulty's timer), optionally speeding up.
- **Assists**: hints, replays, showing the answer after a miss, and what a miss does (keep going, lives, sudden death).
- **Ability**: off by default. Each character's ability has a practice version: Miku's typing race (pick its word list and
  eraser speed), Nene's guided letters (Enter on a word you're stuck on shows its letters faintly, to type over), Sakuya's time freeze, Mahiru's letter reveal, Akame's edge drill.

**Picking words** (*Pick words…*, or *Add or change words*) opens every word in the lists. Search by spelling or meaning
(`Enter` adds the best match, ready for the next one), narrow it by list and length, tap words to add or drop them, or add
everything shown at once. *Paste a list* takes words from anywhere: one per line, or separated by commas or spaces; it
ignores numbering and "word - meaning" notes, accepts British and American spellings, and says which words aren't in the
game's lists (only those can be practiced). Picks are saved when the window closes. Switching to *By rules* sets them
aside (`kept`) rather than losing them. The window is `src/screens/panels/words.ts`; searching and reading pasted lists
are in `src/game/word-search.ts`.

Records save as you change them and are kept in the browser with the rest of the profile (`practice.records`).
*Reset* undoes the changes made since the record was opened. The level shown on each record is an estimate on the same
scale as the difficulties (EZ 1 … MAST 16). Hover a record's picture for its quick actions: the crown keeps it at the top,
the bin deletes it (after asking). Each record shows the selected character's picture for now; `image` on a record is
reserved for a picture of its own.

**Start** plays the run on the normal match screen, with a practice board where the lineup usually is: the record's
name, the word count, accuracy, lives, and a track with one marker per word (white = spelled, red = missed, outlined = a
missed word coming back; finished words stand as tall as they are long). `Esc` ends the run early. The results show the
missed words (and any spelled with guided letters), and **Drill these** makes a new record with just those words (`words`
on its settings, played "each once"), which you can then add to or trim like any hand-picked list.
Practice words count toward your level and word totals, but set no best score, add nothing to match history and unlock
no match achievements. Each record keeps its last and best result. The run itself is in `src/screens/game.ts`
(mode `practice`); words are dealt by `PracticeDeck` in `src/game/practice.ts`.

## Other customising

- **Music during matches**: Settings → Audio → "Music during matches" (all the way down = off), or the ♪ button next to Leave in a match.
- **Narrator voice**: put recordings in `public/assets/voice/` and set `"audio": "/assets/voice/abolish.mp3"` on each word in `src/data/words.json`. Words without a recording use the browser's text-to-speech.
- **Colours / fonts / slant**: `src/styles/tokens.css` (the accent colour is set per character).
- **Difficulty tuning**: `src/data/difficulties.ts` (time per word, word length, hints, replays).
- **Generated tunes**: `src/audio/presets.ts`.

## Next steps

- **Always-online server**: `server/game-server.mjs` can run on a host such as Fly.io or Render as it is, so the link stops changing.
- **Reconnecting**: a player who drops can't rejoin the match yet, and the host leaving ends it.
- **Bots**: replace `src/game/bot.ts` with the real bot behaviour.
- **Character abilities**: each character already has an `ability` entry in `characters.json`; the match loop in `screens/game.ts` is where they would hook in (e.g. freezing the timer, adding a second word).
