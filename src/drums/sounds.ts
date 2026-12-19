/**
Each kit's sounds, a folder of WAV files as a kit, and a pad's tune and
decay. They come from tSoundKit, shared with tDrums. This file keeps the old
import path.
*/
export {
  defaultPadSettings,
  kitSounds,
  cachedKitSounds,
  storeKitSounds,
  MAX_SAMPLE_SECONDS,
  loadSample,
  loadSampleDirectory,
  tuneSound,
  TunedSounds,
  shapeSound,
  type SoundSet,
  type PadSettings,
  type LoadedSamples,
  type Later,
} from '@gfargo/tsoundkit/drums'
