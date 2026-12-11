# tBand

A four-track groovebox for your terminal, built with TypeScript, React and [Ink](https://github.com/vadimdemedes/ink).

Play drums, bass, chords and lead on your keyboard, locked to a key so nothing sounds wrong. Loop what you play, layer more on top, and shape every sound. You can even hum a melody or beatbox into the mic, and tBand turns it into notes, chords or a brand-new drum kit.

Every sound is synthesized by tBand itself, so there's nothing to download.

## Install

tBand needs Node.js 22 or newer.

```bash
npx tband
# or
npm install --global tband
tband
```

tBand streams its audio to a player on your PATH: `pacat` or `aplay` on Linux, or [SoX](https://sourceforge.net/projects/sox/) (`play`) or ffmpeg (`ffplay`) anywhere. For recording from the mic, it uses `parec`, SoX's `rec`, `arecord` or ffmpeg.

## The four tracks

| Track    | What the keys play                                                               |
| -------- | -------------------------------------------------------------------------------- |
| 1 Drums  | Twelve pads: kick, snare, clap, rim, hats, toms, crash, ride and cowbell         |
| 2 Bass   | Scale notes, from low on the bottom row to an octave up on each row above        |
| 3 Chords | One chord per scale degree: triads on the bottom row, sevenths, then sus4 chords |
| 4 Lead   | Scale notes, an octave higher than the bass                                      |

Every track has eight sounds to start with, and you can save your own.

- **Drums:** Circuit, Studio, Dusty, Boom, Brush, Clank, Chip and Hand.
- **Bass:** Round Sub, Rubber, Acid Squelch, Pluck, Wood, Growl, FM Slap and Chip.
- **Chords:** Glass Keys, Warm Pad, Organ, Strum, Brass Stab, Super Saw, Bell and Lo-fi Keys.
- **Lead:** Soft Square, Saw Lead, Whistle, Sync Sweep, Flute-ish, Chip, Mono Glide and Pluck Arp.

Chords are voiced close to the chord before them, so changes sound smooth. Run `tband kits` to list every sound with a short description.

## Playing

The keys sit in three rows of seven. Each row covers a whole octave of the scale, so you can play by shape:

```text
  Q W E R T Y U      octave up / sus4 chords
 A S D F G H J       middle / seventh chords
Z X C V B N M        bottom / triads
```

Hold `Shift` for an accent. The screen shows what each key plays on the current track: note names, chord numerals like `ii` and `V7`, or drum pads. The chord you just played shows by name, like `Ebmaj7`.

| Keys            | What they do                                     |
| --------------- | ------------------------------------------------ |
| `1`–`4` / `Tab` | Pick a track                                     |
| `,` `.`         | Previous / next sound                            |
| `[` `]`         | Octave down / up                                 |
| `←` `→`         | Tone: darker / brighter                          |
| `↑` `↓`         | Space: less / more echo and reverb               |
| `6` / `7`       | Mute / solo the track                            |
| `Enter`         | Record, close the loop, then overdub             |
| `Space`         | Play / stop                                      |
| `Backspace`     | Undo the last layer                              |
| `\` / `\|`      | Clear the track / clear everything (press twice) |
| `-` `=`         | Tempo down / up (`Shift`: ±5)                    |
| `0`             | Tap the tempo                                    |
| `5` `8` `9`     | Metronome click, quantize, scale                 |
| `o` `k` `i`     | The Sound, Song and Convert screens              |
| `?`             | Every key                                        |
| `Esc`           | Back, or silence everything                      |
| `Ctrl+C`        | Quit (your song is saved)                        |

In terminals that support the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/) (kitty, WezTerm, foot, Ghostty, iTerm2 and others), tBand hears exactly when you let go of a key, so held notes last as long as you hold them. Elsewhere it estimates the release.

## Looping

1. Press `Enter` to arm the looper. It waits for you.
2. Play. The loop starts on your first note. If you play along with the click, it starts on the click.
3. Press `Enter` again to close the loop. Its length rounds to whole bars, and it starts playing right away.
4. Pick another track and press `Enter` to record on top of it. Each pass is a layer that `Backspace` takes away again.

Notes snap to the quantize grid (1/16 to start with; `8` changes it, and Off keeps your timing). The loop bar at the top shows where you are, and each track's lane shows its notes.

## Shaping the sound

Press `o` for the Sound screen. `↑` `↓` pick a setting, `←` `→` change it, and `Shift` moves in bigger steps.

- **Bass, chords and lead** each have two oscillators (with FM, detune and unison), a filter with its own envelope, an amp envelope, glide, and two LFOs. Six modulation slots route the LFOs, the mod envelope, velocity, key position or the tone and space controls to pitch, filter, FM, drive, pan, the effects and more.
- **Every track** has an effects chain: drive, a filter, chorus, a tempo-synced delay and reverb.
- **Drums** let you tune, shorten, level and pan each pad. Play a pad to pick which one you're editing.

Save the result as your own sound from the Song screen (`k`). Your sounds sit next to the built-in ones.

## Song screen

Press `k` to set the key, mode, scale, tempo, quantize and click, and to save or open songs. From here you can also export the loop as MIDI or bounce it to a WAV file. Songs are saved in `~/.config/tband/songs` (or your `XDG_CONFIG_HOME`), and the song you're working on is saved when you quit.

## Turning audio into music

Press `i` for the Convert screen. Pick a source: the microphone, or a WAV file from the current folder or from `--convert`.

- **On the bass, chords or lead track,** tBand follows the pitch of what you hum, sing or play. It turns it into notes in the song's key: a bass line, a lead line, or one chord on each note's scale degree. `Snap notes` keeps every note in the scale, or set it to chromatic.
- **On the drums track,** tBand finds each hit and sorts it into kick, snare, hat or open hat. It can play the beat on the current kit, make a new kit from your own sounds, or both. A new kit gets its own name, and you can pick it like any other.

With a loop playing, the mic records exactly one pass of the loop, starting at the top. With no loop, you get one bar of clicks to count you in. Whatever you convert goes on the track as a new layer, so `Backspace` takes it away if you don't like it. Recordings are kept in `~/.config/tband/recordings`.

You can do the same from the command line:

```bash
tband convert hum.wav --track bass            # show the notes
tband convert beatbox.wav --track drums --out beat.mid
```

## Command line

```text
tband                           Play
tband export <file.wav|.mid>    Write a saved song (--song) to a file
tband convert <file.wav>        Show the notes or hits in a recording; --out writes MIDI
tband kits                      List the sounds for every track

--song, -s     A saved song to open: a name or a .json file
--tempo, -t    Tempo in BPM (40-240)
--key, -k      Key, such as "C minor", "F#" or "Bb major"
--scale        pentatonic, diatonic or chromatic
--view         Screen to start on: play, sound, song or convert
--samples      A folder of your own drum WAVs (kick.wav, snare.wav, ...)
--convert      A WAV file to offer on the Convert screen (repeatable)
--mic          Command that records the mic as raw 16-bit mono 44.1 kHz audio
--output       Sound output: pacat, aplay, sox, ffplay, ... or none
--stream       Custom command that plays raw audio from stdin
--latency      Output latency in seconds, to line up what you record
```

## Development

```bash
yarn install
yarn build
yarn start
yarn test   # builds, then runs the ava tests
yarn lint   # prettier and xo
```

## License

MIT
