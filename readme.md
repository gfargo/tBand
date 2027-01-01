# tBand 🎛️

[![npm](https://img.shields.io/npm/v/@gfargo/tband)](https://www.npmjs.com/package/@gfargo/tband)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Built with Ink](https://img.shields.io/badge/built%20with-Ink-7c3aed)](https://github.com/vadimdemedes/ink)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A four-track groovebox for your terminal, built with TypeScript, React and [Ink](https://github.com/vadimdemedes/ink).

Play drums, bass, chords and lead on your keyboard, locked to a key so nothing sounds wrong. Loop what you play, layer more on top, and shape every sound. Hum a melody or beatbox into the mic, and tBand turns it into notes, chords or a brand-new drum kit. Every built-in sound is synthesized by tBand itself, so there's nothing to download, and sounds you cut into slices in [tSampler](https://github.com/gfargo/tSampler) play on any track.

![tBand looping drums, bass and chords while a lead line is played on the keyboard](media/tband-loop.gif)

- **Four tracks** of drums, bass, chords and lead, each with eight sounds to start from
- **Locked to a key:** pentatonic, diatonic or chromatic, with a chord on every scale degree that moves smoothly to the next
- **MIDI keyboards and pads:** plug one in and play the selected track, with its own velocity, sustain pedal, pitch wheel and transport buttons
- **A smart looper** that starts on your first note, rounds to whole bars, and keeps every overdub as a layer you can undo
- **Scenes:** up to eight loops in a song, such as a verse and a chorus, switched on the bar
- **A full synth per track:** two oscillators with FM and unison, a filter, envelopes, two LFOs, six modulation slots and an effects chain
- **Your own sounds:** play slice sets cut in tSampler as a drum kit, or as an instrument pitched to every note
- **Audio to music:** hum, sing or beatbox into the mic, or load a WAV, and get a bass line, a lead, chords, a beat or a new kit
- **MIDI and WAV export**, and songs that save when you quit

## Install

tBand needs Node.js 22 or newer.

```bash
npx @gfargo/tband
# or
npm install --global @gfargo/tband
tband
```

tBand streams its audio to a player on your `PATH`. For the tightest timing, install [SoX](https://sourceforge.net/projects/sox/) (`brew install sox`, `apt install sox` or `winget install sox`). SoX's `rec` also records the mic. See [Sound](#sound).

When a newer version is out, tBand says so once a day and prints the command that updates it when you quit. It never updates by itself. `TSOUNDKIT_UPDATES=off` turns this off, and `npx @gfargo/tmusic update off` does it for good, in every app.

## Playing

Pick a track with `1`–`4`. The keys sit in three rows of seven, and each row covers a whole octave of the scale, so you can play by shape:

```text
  Q W E R T Y U      octave up   /  sus4 chords
 A S D F G H J       middle      /  seventh chords
Z X C V B N M        bottom      /  triads
```

On a QWERTZ, AZERTY or Dvorak keyboard, set `"layout"` in your [settings file](#settings) to `qwertz`, `azerty` or `dvorak`, and the play keys and drum pads stay in the same places on the keyboard: on AZERTY the bottom row is `W X C V B N ,`, and on Dvorak the rows are `; Q J K X B M`, `A O E U I D H` and `' , . P Y F G`. Where those keys would land on one of tBand's own, that key moves: on AZERTY the kit is on `;` and `:` and the Layers screen on `M`; on Dvorak the Sound, Song, Convert, Layers and Scenes screens are on `R` `T` `C` `S` `N`, the kit on `W` `V` and hearing a pad on `Z`. QWERTZ only swaps `Y` and `Z`. The help (`?`) and the footers always name the keys of the layout you play with.

On the chords track each key shows its Roman numeral and, where the window has room, the chord's name, such as `i7` and `Cm7`.

On the drums track the same keys are twelve pads: kick, snare, hat and open hat on the bottom row, clap and three toms in the middle, and rim, cowbell, ride and crash on top. Hold `Shift` for an accent.

| Lead                                                            | Chords                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ![Playing the lead track in C minor](media/tband-play-lead.svg) | ![The chords track, one chord per scale degree](media/tband-play-chords.svg) |

| Keys                        | What they do                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `1`–`4`                     | Pick a track                                                                          |
| `Tab`                       | Next screen: Play, Sound, Song, Convert, Layers, Scenes (`Shift+Tab` goes back)       |
| `,` `.`                     | Previous / next sound, slice sets included (an edited sound: `Ctrl+Y` brings it back) |
| `[` `]`                     | Octave down / up                                                                      |
| `←` `→`                     | Tone: darker / brighter (`Shift`: bigger steps)                                       |
| `↑` `↓`                     | Space: echo and reverb (`Shift`: bigger steps)                                        |
| `6` / `7`                   | Mute / solo the track                                                                 |
| `&`                         | Edit the track's notes on the piano roll (`Shift`+`7`)                                |
| `Enter`                     | Record, close the loop, stop or start overdubbing                                     |
| `Space`                     | Play / stop                                                                           |
| `Backspace`                 | Take back the last note recorded on this track                                        |
| `Delete`, `Shift+Backspace` | Take back the last layer                                                              |
| `Ctrl+Y`                    | Bring back what was taken back, newest first                                          |
| `\` / `\|`                  | Clear the track / clear the scene (press twice; `Backspace` takes it back)            |
| `-` `=`                     | Tempo down / up (`Shift`: ±5)                                                         |
| `0`                         | Tap the tempo                                                                         |
| `5` `8`                     | Metronome click, grid for new notes                                                   |
| `*`                         | Snap the track's notes to the grid (`Shift`+`8`)                                      |
| `9`                         | Export the scene as a MIDI file and a WAV, side by side                               |
| `(`                         | Change the scale (`Shift`+`9`)                                                        |
| `O` `K` `I`                 | The Sound, Song and Convert screens                                                   |
| `;`                         | The Layers screen: mute or delete any take                                            |
| `'`                         | The Scenes screen: add, copy and switch loops                                         |
| `"`                         | Next scene, on the next bar (`Shift`+`'`)                                             |
| `` ` ``                     | Pick a sample set for the selected track                                              |
| `~`                         | Piano roll below or beside the keys, or hidden (`Shift`+`` ` ``)                      |
| `?` `/`                     | Show every key                                                                        |
| `Esc`                       | Back, or silence everything                                                           |
| `Ctrl+Z`                    | Suspend to the shell (`fg` brings it back)                                            |
| `Ctrl+C`                    | Quit (your song is already saved); while Convert records or converts, press it twice  |

The help lays every key out in as many columns as fit. In a small window it goes on over more pages: `↑` `↓` or `PgUp` `PgDn` turn them. While it's open, the keys behind it do nothing: `?` or `Esc` closes it, and `Ctrl+C` and `Ctrl+Z` work as ever. The keys `9`, `` ` `` and `/` do what they do in tPiano, tDrums, tBass, tSampler and tSynth; tBand's own keys that used to be there are on the same key with `Shift`.

![The tBand help screen, with the keys grouped into Play, Loop, Screens and Drum pads](media/tband-help.svg)

Track rows show `M` or `S` only while a track is muted or soloed. tBand asks the terminal for its background as it starts and picks darker colors for a white or pale one; set `"theme"` to `"light"` or `"dark"` in your [settings file](#settings) to choose. Set `NO_COLOR` to draw without colors, whichever theme you use; the playhead, lit keys and the chosen item then show in reverse video instead.

### MIDI keyboards and pads

The [MIDI guide](https://music.griffen.codes/docs/tband/midi) has every control in tables, and [what a Launchkey MK3 does](https://music.griffen.codes/docs/midi/launchkey-mk3). To get your controller's pads and knobs supported, [request it](https://music.griffen.codes/midi#request).

Plug in a MIDI keyboard or pads, before or after you start tBand, and play the selected track: the header names the device (`midi: KeyStep 37`). Notes are as loud as you strike them, and go into the loop with that velocity like any other, so quantize, `Backspace` and layers all work on them.

- **On bass, chords and lead,** each key plays its own note, exactly as struck. The scale, the octave (`[` `]`) and the one-key chords are for the letter keys, which are too few for every note. So a MIDI keyboard can play outside the scale, and on the chords track you finger the chords yourself.
- **On drums,** each note plays the pad General MIDI gives it, as when you [bring in a MIDI file](#midi-files): kick on 36, snare on 38, hat on 42, open hat on 46. A note with no pad plays nothing, and tBand says so. Most pads send these notes from the start; on a 61-key keyboard they are the lowest two octaves.
- **Drum pads** always play the drums track, whichever track is selected. So you can play the drums on a keyboard's pads and a bass line on its keys at once, and record both in one pass: each goes into its own track. `Backspace` still works on the selected track, so press `1` to take back a drum hit. tBand knows the pads of common controllers, such as Novation's Launchkey, on whatever channel they send. On a device it doesn't know, notes on channel 10, the General MIDI drum channel, are pads and the rest are keys, so set its pads to channel 10 if you can.
- **The sustain pedal** holds the MIDI keyboard's notes on bass, chords and lead after you let go. Letter keys and drums don't use it.
- **The pitch wheel** bends the notes you play on the keys up to two semitones each way. The loop stays on pitch, and the bend isn't recorded into it.
- **Buttons** work the loop on a controller tBand knows by name, such as a Launchkey: Play, Stop, Record and Loop. Record starts a take, and pressing it again closes the take and plays it (`Enter` goes on recording a new layer); after that it starts and stops adding a layer. Loop also closes a take, and never starts one. Where it has them, Click and Undo do what `5` and `Delete` do, and Quantise snaps this track's notes to the grid, or to 1/16 notes with the grid off. Undo then puts them back, unless `--undo 0` keeps nothing to put back. Hold Quantise for the next grid, which snaps them to that one instead, and with nothing recorded a press does the same as `8`. Up and down change the track's sound, ▶ (scene launch) plays from the top and Stop Solo Mute mutes the whole band, until you press it again. Hold Undo to clear the track you're on, and press it again to bring it back. Capture MIDI keeps what you just played over the loop, though nothing was recording: the notes of the last time round become a layer.

In a jam started by [tMusic](https://github.com/gfargo/tMusic) one controller plays every app in turn: Device Select and Device Lock pick which, or the track buttons on one without those, and the header says `midi: on tbass` while it plays another. Stop twice stops them all. To do the same by hand, start each app with `--sync`: it takes turns by itself, and its fader works all the time. `--midi auto:all` plays it always, whichever app is picked.

With recording off, whatever you play goes over the loop, on a sound that plays one note at a time too: your notes have a voice of their own. While recording they share the loop's voice, to sound as they will once they're in it.

On a Launchkey MK3 the other buttons work inside the app. The track buttons go through the tracks and Up and Down through the track's sounds.

On a Novation Launchkey MK3, the screen says what the loop is doing and each pad lights up in the color of its kind of drum. The keyboard goes back to normal when the app quits. To leave it alone, such as for a DAW, run `tmusic lights off`, or put `{"midiLights": false}` in the `settings.json` of the `tsoundkit` config folder, beside tBand's own.

A note ends on the track it started on, so you can hold a bass note, pick the lead with `4` and play over it. The keyboard plays on every screen, and while the help is open or you type a song's name; it never does anything but play. `Esc` on the Play screen lets go of everything, the pedal too, and so do `Ctrl+Z` and pulling the device out. The mod wheel does nothing. The first fader is how loud the band plays, knob 1 how bright and knob 8 how loud; in a jam each app has a fader of its own, in the order they were started.

tBand listens to every MIDI device unless you choose: `--midi keystep` listens only to devices with that in their name, and `--midi off` to none. After a colon, say which parts of it to use: `--midi auto:keys` for the keys, with their pedal, `--midi auto:pads` for the pads, or `--midi launchkey:keys+pads` for both on a Launchkey. That way two apps can share one controller, such as tBand on the keys and tDrums on the pads. Keep the choice as `midi` in the [settings file](#settings). If a device by that name isn't there, tBand says which ones are, and connects once it's plugged in.

MIDI comes from [`@julusian/midi`](https://github.com/Julusian/node-midi), a native module that npm installs where it can. Where it can't, tBand plays without MIDI. On Linux it needs ALSA's sequencer (`/dev/snd/seq`; `sudo modprobe snd-seq` if it's missing).

### Sounds

| Track  | Sounds                                                                             |
| ------ | ---------------------------------------------------------------------------------- |
| Drums  | Circuit, Studio, Dusty, Boom, Brush, Clank, Chip, Hand                             |
| Bass   | Round Sub, Rubber, Acid Squelch, Pluck, Wood, Growl, FM Slap, Chip                 |
| Chords | Glass Keys, Warm Pad, Organ, Strum, Brass Stab, Super Saw, Bell, Lo-fi Keys        |
| Lead   | Soft Square, Saw Lead, Whistle, Sync Sweep, Flute-ish, Chip, Mono Glide, Pluck Arp |

`tband kits` lists them all with a short description, along with any you've saved.

### Slice sets

Sounds you record and cut into slices in [tSampler](https://github.com/gfargo/tSampler) show up at the end of each track's sound list as `Set:` and the set's name, so `,` and `.` reach them like any other sound, and `tband kits` lists them. A set that isn't read yet is read on a thread of its own, so the sound never waits: the header says `reading Set: name…`, the track keeps its sound until the set is ready, and pressing `,` or `.` again steps on from the set on its way and cancels the first read. When `,` or `.` lands on a set, tBand plays up to two seconds of its first slice on the track, through its effects and at its volume, so you hear the set as it will play. The preview takes no more than copying those two seconds, however many slices the set has: its level is kept with the set when it's read, rather than worked out from every slice each time, so stepping through long sets doesn't hold up the keys or the sound. A muted track plays no preview, nor does one left out while another track is soloed, and tBand says why. `tband kits` describes each set the way every tSoundKit app's set picker does, such as `instrument, 3 slices, C3–C5`. `` ` `` opens the same set picker as the other apps, for the selected track: `↑` `↓` play each set as you pass it, `Tab` picks pitched or a slice a key on bass, chords and lead, and `Enter` loads it.

- **On drums,** a set of hits is a kit: slice 1 on the kick, then the snare, clap, rim, hat, open hat, low, mid and high toms, crash, ride and cowbell. Pads with no slice keep the Circuit sound, and slices past the twelfth are left out. Tune, decay, level and pan each pad as on any kit.
- **On bass, chords and lead,** a set plays as an instrument: each note plays the slice nearest to it, pitched up or down to the note, up to three octaves away. Instrument sets, whose slices know their notes, come first in the list; a set of hits plays too, from its first slice at middle C. On the Sound screen, `Play as` switches to `keys`, with slice 1 on C3, slice 2 on the key above and so on (the chromatic scale reaches every slice), and `Release`, `Velocity` and `Mono` shape how the slices play. The effects work as on any sound, and chords play a slice for each note.

Sets live in the folder every tSoundKit app shares: `~/.config/tsoundkit/slices` on Linux, `~/Library/Application Support/tsoundkit/slices` on macOS and `%APPDATA%\tsoundkit\slices` on Windows, or `$TSOUNDKIT_SLICES_DIR` when that's set to an absolute path. tBand reads a set each time you pick it, so one you cut again plays as it is now. The song remembers the set by name and plays it again when you open the song, and export and bounce play it too. If the set is gone by then, the track plays its first sound (Circuit, Round Sub, Glass Keys or Soft Square) and tBand says so.

`--samples <folder>` plays a folder of your own drum WAVs (kick.wav, snare.wav, ...) as a drum kit. It sits in the kit list with the others, so `,` and `.` can get back to it, and the song remembers the folder, so it plays the same kit when you open it again. Each file can last up to 20 seconds; a longer one, or one that isn't a WAV, is skipped with a message and its pad keeps the built-in sound. A song or kit file with a setting tBand can't use plays that setting as the built-in sound has it.

## Looping

1. Press `Enter` to arm the looper. It waits for you, and `Enter` again cancels.
2. Play. The loop starts on your first note, or on the beat if that note was within a sixteenth of it.
3. Press `Enter` again to close the loop. Its length rounds to whole bars, it plays straight away, and tBand keeps recording on top. Each pass is a layer.
4. Pick another track with `1`–`4` and play: recording follows the track you pick. Press `Enter` to stop recording while the loop plays on, and `Enter` again to record more. The footer always says what `Enter` does next.
5. `Backspace` takes back the last note you recorded on the track, one note at a time (up to 50, or what `--undo` says), and `Delete` (or `Shift+Backspace`) takes away the newest layer. `Ctrl+Y` brings back what you took back, newest first, until you record something new. `Space` stops the loop, and starts it again without recording.

Press `;` for the Layers screen to see every layer on the track, oldest first, with how many notes it holds and where they fall in the loop. `↑` `↓` pick one, and `Enter` mutes it or turns it back on (`←` mutes, `→` turns on). A muted layer stays in the song and saves with it, but doesn't play, export or bounce. `Delete` (or `Shift+Backspace`) removes the chosen layer, whichever it is, on a second press within three seconds (any other key drops the question), and `Ctrl+Y` brings it back. The track row shows `3/4 layers` while one of four is muted, and the count once a track has two layers or more.

New notes snap to the quantize grid as you record them: 1/16 to start with, and `8` steps through 1/32, Off for your own timing, 1/4, 1/8 and back to 1/16. The header shows the grid when it isn't 1/16 (`q 1/8`), and the one you pick is where your next new song starts too. Changing the grid leaves notes already recorded where they are. To snap those too, press `*` (`Shift`+`8`): every note on the selected track, in the scene playing, moves to the nearest step of the grid, keeping its length, as if you'd played it on the grid. A note that would land past the loop's end wraps to its start. `Backspace` puts them back where you played them, in one go, and `Ctrl+Y` snaps them again. The loop bar at the top shows where you are, and each track's lane shows its notes as they go by.

![Playing the drums track over the loop](media/tband-play-drums.svg)

### Piano roll

The selected track's loop shows as a piano roll under the keys whenever it fits. Press `~` to move it beside them, again to hide it, and again to bring it back below; tBand remembers where you left it. Each note gets a row, named for the song's key, with the notes outside the key dimmed; on the drums track each pad the loop uses gets a row. Bar numbers run along the top with `│` at each bar, `┊` at each beat and `·` on the grid. Notes in the newest layer, the one `Delete` takes back, start with `●` and hold with `━`; older ones with `•` and `─`. Accents start with `◆` (`♦` in an older layer). While the loop plays, `▼` over the bar numbers marks where it is (red while recording) and the notes sounding show in reverse video; the names of notes you hold light up. The roll shrinks to fit: when it has more notes than rows, neighbouring notes share a row (`F2+`), the keys go down to one line each to make room, and beside the keys becomes below them in a narrow window. When even a small roll has no room, it hides and says so. Muted layers don't show, as they don't play.

![The chords track's two-bar loop on a piano roll, moved beside the keys with `~`, one row per note, with the chords sounding in reverse video](media/tband-roll.svg)

#### Editing notes

Press `&` (`Shift`+`7`) to edit the selected track's loop. The roll takes the whole panel, with the note you're on lit, and the message line says what it is: `Note 1 of 8: C4 E4 G4 at bar 1 beat 1, 1 beat long`. These keys come before what they do elsewhere until you press `Esc`:

| Keys                         | What they do                                                  |
| ---------------------------- | ------------------------------------------------------------- |
| `←` `→` (`Shift`: pick more) | Pick the note before / after                                  |
| `Tab`                        | Pick every note, or go back to one                            |
| `↑` `↓` (`Shift`: octave)    | Move them up / down a semitone; on the drums, to the next pad |
| `,` `.`                      | Move them earlier / later, by the grid `8` picks              |
| `[` `]`                      | Shorten / lengthen them                                       |
| `{` `}`                      | Softer / louder                                               |
| `I`                          | Copy them to right after themselves                           |
| `Delete`                     | Remove them                                                   |
| `U` / `Y`                    | Take back an edit / do it again                               |
| `Esc`, `Enter`, `&` or `~`   | Back to playing                                               |

A chord is one note here, so it moves, transposes and is copied whole. `1`–`4` go on to another track's notes. Muted layers are left out. `Backspace` takes back edits too, in turn with the notes you recorded, and so does Undo on a controller. It's the same editor as in tPiano, tSynth and tBass.

## Scenes

A song can hold up to eight scenes, each a loop of its own with its own layers on the four tracks: a verse, a chorus, a break. Press `'` for the Scenes screen. It lists every scene with its length and how many layers each track has in it, and marks the one playing and the one next.

- `↑` `↓` pick a scene, and `Enter` goes to it. While the loop plays, the new scene starts on the next bar, from its top, and the message counts down the beats to it; stopped, it's there straight away.
- The last two rows add a scene: `+ new scene` is empty and as long as the scene playing, and `+ copy of scene 1` copies the scene playing, so you can build the chorus on top of the verse.
- `Delete` (or `Shift+Backspace`) deletes the chosen scene on a second press. The scene playing can only go while the loop is stopped.
- `Backspace` takes back the last scene added, copied or deleted. A scene you've recorded into since it was added stays.

`"` picks the next scene from any screen, and pressing it again while one waits moves on to the one after. The loop bar shows `scene 1/3 → 2` until it starts. Recording stops when the scene changes, and what you recorded stays in the scene you played it in. A key change moves the notes in every scene; `|` clears only the scene playing.

Songs with more than one scene save every scene and open on the one that was playing. Songs from earlier versions open as one scene. Export and bounce write the scene playing, and `tband export --scene 2` picks another.

## Shaping the sound

Press `O` for the Sound screen. `↑` `↓` pick a setting, `←` `→` change it, and `Shift` moves in bigger steps. `{` `}` (or `PgUp` `PgDn`) jump to the previous or next section, such as Filter or Amp env, and `L` puts the selected setting back to how the sound was saved.

- **Bass, chords and lead** each have two oscillators (with FM, detune, pulse width, noise and unison), a filter with its own envelope, an amp envelope, glide and two LFOs. Six modulation slots route the LFOs, the mod envelope, velocity, key position or the tone and space controls to pitch, filter, FM, drive, pan, the effects and more.
- **Every track** has an effects chain: drive, a filter, chorus, a tempo-synced delay and reverb.
- **Drums** let you tune, shorten, level and pan each pad. Play a pad to pick which one you're editing, and `P` plays it again.

Save the result as your own sound from the Song screen. It shows up next to the built-in ones.

| Sound                                                         | Song                                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------- |
| ![The Sound screen for the bass track](media/tband-sound.svg) | ![The Song screen with save, open and export](media/tband-song.svg) |

## Song screen

Press `K` to set the key, mode, scale, tempo, swing, quantize and click, and to save or open songs. `Swing` plays the second sixteenth of each eighth late, from `straight` (50%) up to 75%, with 66% close to a triplet shuffle (`Shift` with `←` `→` moves it by 5). Only playback moves, so a note you play on the swung sixteenth records on the sixteenth, and export and bounce play the swing too. From here you can also export the loop as MIDI, with a track for each part and drums on channel 10, or bounce it to a WAV with every effect. The bounce is written in slices while the band plays on, the header counts it (`Writing night-bus.wav… 40%`), and the file is put in place whole, so a crash never leaves half a file. A WAV can be 20 minutes long at most: a longer one is refused up front with `Too long for a WAV file: 25 minutes, and the most is 20`. The MIDI file is as long as the loop, so a sequencer loops it in time, and an export never writes over an earlier one: if a WAV is there already, the bounce stops with `loop.wav is there already; nothing was saved`. Both leave out muted tracks and layers, and play only the soloed ones when a track is soloed. Once you've recorded something, the song saves as you go, a second after each change, and again when you quit: back to the .json file you opened, or to the songs folder. A session where nothing was recorded leaves no file. If a save fails, the header says `Couldn't save` until one works, and the next change tries again.

`Open song` lists your saved songs, the most recently saved first, with each one's length and when it was saved. Type to filter the list, fzf style: letters can have others between them, case doesn't matter, every word you type has to match, and the count shows how many songs match. `↑` `↓` pick one, `Enter` opens it, `Backspace` deletes a letter and `Esc` closes the list. Opening another song stops the loop and saves the one you were playing first, if anything is recorded, a take you're still recording included. A song you open isn't written again until you change something in it.

`Name` renames the song: type the new name (`Ctrl+U` clears the line), then `Enter`, or `Esc` to keep the old one. A song in the songs folder moves to the file for its new name, and saving as you go carries on there; a song you opened from a file elsewhere keeps its file. If another song is already saved under that name, nothing changes and tBand asks for another name.

When you change the key or mode with a loop recorded, the bass, chords and lead move with it, each note to the same scale degree in the new key: from C minor to D major, the 3rd of C minor becomes the 3rd of D major, and a chord on the 4th stays on the 4th. A note outside the scale moves to the note outside the new scale in the same place, so changing key and back always gives you the notes you had. Drums stay as they are. `Backspace` on the Song screen takes back the last key change, notes and all, one change at a time, and anything you recorded since goes back to the old key with it (elsewhere `Backspace` still takes back notes). `--key` on a saved song moves its notes the same way. To change the key and leave the notes where you played them, set `Notes` to `stay as played`; the song remembers that choice.

## Playing with tPiano, tDrums and tBass

Start tBand with `--sync` to play in time with [tPiano](https://github.com/gfargo/tPiano), [tDrums](https://github.com/gfargo/tDrums), [tBass](https://github.com/gfargo/tBass), [tSynth](https://github.com/gfargo/tSynth), [tFx](https://github.com/gfargo/tFx) or another tBand running with `--sync` in another terminal:

```bash
tdrums --sync    # in one terminal
tband --sync     # in another
```

The first app to start leads, and the others follow its tempo. The header says which: `sync: leading (tdrums)`, `sync: leading, no other apps yet` or `sync: following tdrums`, shortened to `sync: following` or `sync: follow` in a narrow window. If the others play at a tempo tBand can't (past 40 to 240 BPM), the header shows `sync: out of time` as a problem, in the error colour and never left out, until the tempo comes back.

- `Space` and `Enter` start the loop on the others' next bar, so it lines up with what they're playing. Until that bar is heard, the header and the loop line count down the beats: `starts in 3 beats`. With no loop yet, the first take starts on the bar your first note falls in.
- A tempo change anywhere (`-` `=`, tapping `0`, opening a song) reaches every app, and a tempo set elsewhere is saved with your song. tBand says who changed it (`tDrums set the tempo to 120 BPM`), who joined or left, and when it leads because the leader quit.
- tBand keeps its bars on theirs as it plays. A 2-bar loop and a 4-bar beat both stay on the bar lines.
- When the leader quits, another app takes over at the same tempo, and the music carries on.

tBand plays from 40 to 240 BPM. If another app goes faster or slower than that, tBand says so and plays on at its own pace until the tempo is back in range. If tBand can't reach the others, it says so and plays on its own.

You can play two of them: start tBand again in another terminal and it is `tBand 2`, on its screen, in the other apps and in tFx, and starts a jam of its own. Each takes the lowest free number as it starts, so the one you start first is always plain tBand.

## Playing through tFx

Run [tFx](https://github.com/gfargo/tFx) in another terminal and tBand's sound goes through its reverb and echo:

```bash
npx @gfargo/tfx    # in one terminal
tband              # in another
```

tBand sends the whole mix to tFx while it's running, and plays on as before when it isn't, so there's nothing to set up and nothing changes without it. `--no-fx` turns sending off.

## Turning audio into music

Press `I` for the Convert screen and pick a source: the microphone, or a WAV or MIDI file from the current folder or from `--convert`.

- **On bass, chords or lead,** tBand follows the pitch of what you hum, sing or play and writes it as notes in the song's key: a bass line, a lead line, or one chord on each note's scale degree. `Snap notes` keeps every note in the scale, or set it to chromatic.
- **On drums,** tBand finds each hit and sorts it into kick, snare, hat or open hat. It can play the beat on the current kit, make a new kit from your own sounds, or both. A new kit gets a name, and you can pick it like any other.

With a loop playing, the mic records exactly one pass of the loop, starting at the top. With no loop yet, a recording sets a loop of up to 8 bars, and what's past that is left out; set `convertBars` in your [settings file](#settings), or `--bars` for `tband convert`, for a longer or shorter one, up to 32 bars. A WAV file longer than the loop goes round it again, over what's already placed, and tBand says how many notes or hits went round. With no loop, you get a bar of clicks to count you in. While the first take is still open, the Convert screen asks you to close the loop first, so the take decides its length. Whatever you convert lands on the track as a new layer, so `Backspace` takes it away in one go if you don't like it. Reading and listening to a recording happen on a thread of their own, so the keys and the sound go on while it works: the Convert screen shows `Listening to hum… (Esc stops)`, and `Esc` stops it with `Stopped converting` and adds nothing. A new kit is made, written and read back on that thread too, so the screen says `Writing the kit "hum kit"… (Esc stops)` meanwhile and the keys keep working; each WAV is written in one step, and the kit joins the kit list only once all of them are there.

Quitting while the Convert screen records or converts would lose that work, so `Ctrl+C` asks first: `Recording. Ctrl+C again quits` or `Converting. Ctrl+C again quits`. A second `Ctrl+C` quits; any other key, or three seconds going by, takes the question back and the work goes on. With nothing under way, `Ctrl+C` quits at once, as everywhere else.

### MIDI files

A `.mid` file, such as a loop saved from [tPiano](https://github.com/gfargo/tPiano) or [tDrums](https://github.com/gfargo/tDrums), a line exported from [tBass](https://github.com/gfargo/tBass), or a part from your DAW, comes onto the track as a new layer, note for note. On bass, chords or lead, `Snap notes` moves each note into the song's scale, or set it to off to keep the notes as in the file; notes that start together and last as long as each other become one chord. On drums, the file's General MIDI drum notes (channel 10) play the pads they name, and notes with no pad here are left out. Drum parts only go on the drums track and the other parts only on the others. When a file has more than one part that fits the track, `Part` picks one (← →), or every part at once; tBand starts on a part named for the track, so its own exports come back where they were.

With no loop yet, the file sets the loop's length, rounded up to whole bars (up to 32, or `convertBars` when that's set). With a loop, the file's notes start at its top, and any past its end are left out. Notes snap to the song's quantize grid, and the song keeps its tempo; the Convert screen says when the file was saved at another.

![Converting a hummed melody into a lead line](media/tband-convert.svg)

The same works from the command line:

```bash
tband convert hum.wav --track bass                       # show the notes
tband convert beatbox.wav --track drums --out beat.mid   # write them as MIDI
tband convert tpiano-loop.mid --track lead               # a MIDI file's notes, snapped to the key
tband convert tbass-line.mid --track bass                # a tBass line on the bass track
```

## Playing in a key

`--key "D celtic"` keeps what you play in one scale: a key next to it plays the nearest note in it, so whatever you play goes with the instrument beside you. Name a scale (`"Am"`, `"E dorian"`, `"G minor pentatonic"`, `"D kurd"`), an instrument (`"C harmonica"`, `"C harmonica 2nd"` for one played in 2nd position, `"D whistle"`, `"C kalimba"`), or the notes themselves, the main one first (`"D3 A3 C4 D4 E4 F4 G4"`). The song goes to that key, its recorded notes with it, and the chords change to fit. The drums stay as they are. The header shows the key.

In a jam, [tMusic](https://github.com/gfargo/tMusic) sets it for every app at once: `tmusic key "D celtic"`, also while the jam plays, and `tmusic key off`.

## Options

```text
tband                           Play
tband export [file.wav|.mid]    Write a saved song (--song) to a file, or to your exportFolder when no file is named
tband convert <file.wav|.mid>   Show the notes or hits in a recording or MIDI file; --out writes MIDI
tband kits                      List the sounds and slice sets for every track

--song, -s     A song to open: a name or a .json file (a new one starts a new song)
--tempo, -t    Tempo in BPM (40-240)
--key, -k      Key, such as "C minor", "F#" or "Bb major"; a saved song's notes move with it. A scale such as "D celtic" also keeps every note played in it
--scale        pentatonic, diatonic or chromatic
--quantize     Grid recorded notes snap to: off, 1/4, 1/8, 1/16 or 1/32 (default 1/16)
--swing        How far the off-beat sixteenths swing, 50-75 (50 plays straight)
--view         Screen to start on: play, sound, song, convert, layers or scenes
--samples      A folder of your own drum WAVs (kick.wav, snare.wav, ...)
--convert      A WAV or MIDI file to offer on the Convert screen (repeatable)
--mic          Command that records the mic as raw 16-bit mono 44.1 kHz audio
--output       Sound output: pacat, aplay, sox, ffplay, ... or none
--stream       Custom command that plays raw audio from stdin
--latency      How late the sound output plays, in seconds (0-2)
--mic-latency  How late the mic's audio arrives, in seconds (default 0.03)
--track        With convert: drums, bass, chords or lead (default lead)
--out          With convert: write the result to a .mid file
--bars         With convert: the longest loop it sets, 1-32 bars (default 8 for a WAV)
--passes       With export: how many times to play the loop
--scene        With export: which scene to write (default: the one playing when saved)
--undo         Recorded notes Backspace can take back, 0-1000 (default 50; 0 takes back whole layers)
--sync         Play in time with tPiano, tDrums, tBand or tBass running with --sync in another terminal
--midi         MIDI keyboards to play from: auto (default, every one), off, or part of a device's name; auto:keys or auto:pads for only that part; in a jam it takes turns with the other apps, and auto:all plays it always
--no-fx        Don't send to tFx (sends only while tFx is running)
--calibrate    Measure how late the sound output plays before you start; Enter saves it
```

Playing needs an interactive terminal. `export`, `convert`, `kits`, `--help` and `--version` also work in a script or a pipe. Yes/no flags don't take the word after them, so `tband --sync export song.wav` still exports. A flag tBand doesn't know stops it with a message, so a typo isn't ignored, and `export` writes only `.wav` and `.mid` files. With no file named, `export` writes a WAV named after the song in your `exportFolder` setting, as the export on the Song screen does, or in the folder you're in when there is none, and never over an earlier one. It makes the folder if it isn't there. A file you name goes where you name it, a relative one from the folder you're in.

Songs, your own sounds, mic recordings and your settings are kept in your config folder:

| Platform | Folder                                                  |
| -------- | ------------------------------------------------------- |
| Linux    | `~/.config/tband`                                       |
| macOS    | `~/Library/Application Support/tband`                   |
| Windows  | `%APPDATA%\tband`                                       |
| Any      | `$XDG_CONFIG_HOME/tband`, when `XDG_CONFIG_HOME` is set |

tBand 0.6 and earlier used `~/.config/tband` on every platform. On macOS and Windows, tBand keeps using that folder for as long as it holds your files and the new one is empty, so nothing you saved goes missing. To move to the new folder, move everything in `~/.config/tband` there; tBand never moves or deletes your files itself.

### Settings

Options you use every time can go in `settings.json` in that folder, so you don't have to type them. Flags still win over the file, and `tband --help` shows where the file is on your machine.

| Key            | What it sets                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `output`       | The sound output, as `--output`: `pacat`, `aplay`, `sox`, ... or `none`                                                                                                                |
| `stream`       | A custom player command, as `--stream`                                                                                                                                                 |
| `latency`      | How late the sound output plays, in seconds, as `--latency`                                                                                                                            |
| `micLatency`   | How late the mic's audio arrives, in seconds, as `--mic-latency`                                                                                                                       |
| `mic`          | The command that records the mic, as `--mic`                                                                                                                                           |
| `tempo`        | The tempo a new song starts at (40-240)                                                                                                                                                |
| `key`          | The key a new song starts in, such as `"A minor"`                                                                                                                                      |
| `scale`        | The scale a new song starts with: `pentatonic`, `diatonic` or `chromatic`                                                                                                              |
| `quantize`     | The grid a new song starts on: `off`, `1/4`, `1/8`, `1/16` or `1/32`                                                                                                                   |
| `swing`        | The swing a new song starts with, 50 to 75, as `--swing` (50, straight)                                                                                                                |
| `drumsKit`     | The drum kit a new song starts with, such as `"Dusty"`                                                                                                                                 |
| `bassKit`      | The bass sound a new song starts with, such as `"Acid Squelch"`                                                                                                                        |
| `chordsKit`    | The chords sound a new song starts with, such as `"Organ"`                                                                                                                             |
| `leadKit`      | The lead sound a new song starts with, such as `"Chip"`                                                                                                                                |
| `undo`         | Recorded notes Backspace can take back, as `--undo`                                                                                                                                    |
| `volume`       | How loud the band plays, from 0 to 1 (0.9 unless set)                                                                                                                                  |
| `clickVolume`  | How loud the metronome click is, from 0 to 1 (0.6 unless set)                                                                                                                          |
| `exportFolder` | Where song exports go, in the app and from `tband export` with no file named, a full path, `~/Music`, or a path from the settings file's folder (the folder you started in unless set) |
| `convertBars`  | The longest loop a conversion sets, 1 to 32 bars, as `--bars` (8 unless set)                                                                                                           |
| `frameRate`    | How many times a second the screen redraws, 5 to 60 (25 unless set)                                                                                                                    |
| `layout`       | Your keyboard: `qwerty`, `qwertz`, `azerty` or `dvorak` (see [Playing](#playing))                                                                                                      |
| `theme`        | `auto` (the default) reads the terminal's background; `light` for a white or pale terminal; `dark` keeps tBand's usual colors                                                          |
| `roll`         | Where the piano roll goes: `below` or `beside` the keys, or `off`. `~` changes it and tBand keeps your choice here                                                                     |
| `playerBuffer` | How much sound the player buffers, 1 to 4 (1 unless set): raise it if the sound crackles, at the cost of more delay                                                                    |
| `midi`         | The MIDI to play from, as `--midi`: `auto` (the default), `off`, part of a device's name, or a part such as `auto:keys` (see [MIDI keyboards and pads](#midi-keyboards-and-pads))      |
| `keys`         | Moves a shared key: an action name and the key or keys it takes, as below                                                                                                              |

```json
{
  "output": "pacat",
  "latency": 0.06,
  "tempo": 96,
  "key": "D minor"
}
```

#### Moving keys

`keys` gives each shared action a key, or a list of keys, in place of its default. The footers and the help (`?`) then show your key:

```json
{
  "keys": { "record": "Ctrl+R", "playStop": ["Space", "p"] }
}
```

The actions are the ones the apps share, such as `record` (Enter), `playStop` (Space), `takeBackNote` (Backspace), `takeBackLayer` (Delete), `bringBack` (Ctrl+Y), `clear`, `tempoDown`, `tempoUp`, `tapTempo`, `click`, `quantize`, `snapLoop`, `exportMidi`, `sampleSets`, `help` and `silence` (Esc). A key is Enter, Space, Esc, Tab, Backspace, Delete, an arrow, or a letter, digit or symbol, with `Ctrl+`, `Alt+` or `Shift+` before it. F1 to F12, Home, End, Insert, Page Up and Page Down can't be used. `tempoDown` and `tempoUp` can't be given a key that needs `Shift`, because `Shift` with the tempo keys steps by 5. `Alt` with a key does what the key does, for terminals that send `Alt` with every key. `quit` (Ctrl+C) and `suspend` (Ctrl+Z) can't be moved, and no other action can take those keys. A key that another action has, or one of tBand's own keys for your `layout`, such as a play key or a pad, is refused with a message naming both, and that action keeps its default. The `layout` setting is applied first, so your keys are checked against the keys your layout plays with.

A saved song keeps its own tempo, key, scale, grid, swing and sounds; the file only sets where a new one starts. A kit can be any sound `tband kits` lists for that track, your own and slice sets included, in any case. When you change the grid with `8` or on the Song screen, tBand writes it here as `quantize`, so the next new song starts on it. Lower `frameRate` if the screen lags in a slow terminal or over SSH. A setting tBand can't use is skipped with a message, and the rest still count. tBand reads only the settings above and leaves anything else in the file alone. If the file has a mistake in it, such as a stray comma, when tBand writes the grid or a measured latency, tBand keeps the old file next to it as `settings.broken-<date>-<time>.json` (a second one never replaces the first) and says where.

## Key releases and your terminal

Terminals traditionally only report that a key was pressed, never that it was let go. tBand uses the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/) to hear real releases, so a held note lasts exactly as long as you hold the key.

Terminals that report key releases:

- kitty, Ghostty, foot, Alacritty, Warp, Rio
- iTerm2 3.5 or newer
- WezTerm, with `enable_kitty_keyboard = true` in its config
- Windows Terminal 1.25 or newer
- VS Code's terminal 1.109 or newer

Everywhere else every key still plays, and tBand estimates releases from your keyboard's auto-repeat. Keys that reach tBand together, such as a note and Space pressed at once, each still count. The help screen shows which mode you're in.

tBand fits an 80×24 terminal and folds down to a compact keyboard in smaller windows, down to 56×18. Rather than cut a word in half, the header shows only what's unusual (the grid away from 1/16, the click while it's on, `→ tFx` while tBand sends to tFx) and leaves out the tFx link, then the MIDI keyboard's name, the click, the grid and the scale; a sound problem such as `sound: off` always stays, and drum pads and sus chords take shorter names:

![tBand in a 64-column window](media/tband-narrow.svg)

## Sound

tBand mixes its own audio and streams it to one long-running player, scheduling every note ahead of time. It looks for one of these on your `PATH`:

- `pacat` (PulseAudio and PipeWire) or `aplay` (ALSA) on Linux
- `play` from SoX, or `ffplay`, anywhere

If the player quits or stops reading while you play, tBand starts it again, or moves to the next one on that list, without stopping the loop. A player picked with `--output` or `--stream` is only ever restarted. If players keep quitting, tBand stops trying and keeps the loop running without sound.

The header says how the sound stands, and nothing while a player works. `sound: off` is what you asked for with `--output none`. `sound: no player` means none is installed (or the one you named with `--output` isn't), and the message under the panel says what to install, such as `Install SoX (brew install sox) or FFmpeg to hear tBand.` on macOS. `sound: failed` means players were tried and none started, or the player stopped and no other would take over; it names the player that gave up when there is one (`sound: sox failed`), and the message says why ("no audio device?" for a player that can't open one). The loop keeps playing and the screen keeps moving in each case. At narrow widths these shorten (`no sound`, `no player`) and never drop.

To use another player, pass a command that reads raw 16-bit little-endian audio from stdin:

```bash
tband --stream "pacat --raw --format=s16le --rate={rate} --channels={channels}"
```

For the mic, tBand uses `parec`, SoX's `rec`, `arecord` or ffmpeg, or the command you give with `--mic`. If what you record lands a little late, tell tBand how late the mic is with `--mic-latency 0.08`. `--latency` is for the sound output.

### Measuring the latency

Every player takes a moment to play what it's sent, and tBand allows for that when it places what you record. Its guess for each player is usually close, but Bluetooth headphones and some sound setups play later than that, so notes you played on the beat land a little late in the loop. To measure your own setup, start tBand with `--calibrate`:

```bash
tband --calibrate
```

It plays four bars of clicks. Find the beat during the first bar, then tap Space on each click of the other three. tBand shows how late your sound plays. Press Enter to save it as `latency` in your settings file and start as usual, `R` to measure again, or Esc to start without saving it (Esc during the clicks skips the check). If too few taps landed near a click, or they were too uneven to trust, it says so and saves nothing; press `R` to try again. On later starts, `--latency` on the command line still wins over the saved value.

## Development

```bash
yarn install
yarn build    # compile to dist
yarn dev      # recompile on change
yarn test     # build, then run the tests
yarn lint     # prettier and xo
yarn screenshots  # retake the readme's screenshots with tsoundkit-shots, from the scenes in scripts/scenes.mjs (needs tmux; ffmpeg for the GIFs)
```

- `src/engine` is the synth: voices, the four track channels, effects and the frame-exact scheduler.
- `src/song` holds songs, the looper, and MIDI and WAV export.
- `src/analysis` and `src/convert` turn audio into pitches, hits, notes and kits.
- `src/band` ties it together with no UI: the Ink app in `src/ui` only renders its state and sends it keys.

## Releasing

Releases are made by [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org/) on `main`. It keeps a release pull request open that bumps the version and updates `changelog.md`. Merging that pull request tags the release and stages it on npm from GitHub Actions, with provenance. It goes live once a maintainer approves it under Staged Packages on npmjs.com.

## License

MIT © gfargo
