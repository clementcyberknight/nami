import { createRendererLogger, describeError } from '@/lib/logger';
import { ZOOM_AUDIO_RATE, base64ToFloat32Pcm16 } from './pcmCodec';

const logger = createRendererLogger('pcm-playback-queue');

/**
 * Gapless 16 kHz PCM16 Web Audio playback scheduler for `response.output_audio.delta`.
 * Tracks exact milliseconds played per `item_id` so barge-in `conversation.item.truncate`
 * trims conversation history accurately.
 */
export class Pcm16PlaybackQueue {
  private context: AudioContext | null = null;
  private readonly activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private currentItemId = '';
  private itemPlaybackStartTime = 0;
  private totalScheduledDurationSec = 0;
  private readonly onSpeakingChange: (speaking: boolean) => void;

  public constructor(onSpeakingChange: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  private ensureContext(): AudioContext {
    if (this.context === null || this.context.state === 'closed') {
      this.context = new AudioContext({ sampleRate: ZOOM_AUDIO_RATE });
    }

    if (this.context.state === 'suspended') {
      void this.context.resume();
    }

    return this.context;
  }

  public enqueuePcm16Base64(itemId: string, base64: string): void {
    const samples = base64ToFloat32Pcm16(base64);

    if (samples.length === 0) return;

    const ctx = this.ensureContext();

    if (itemId !== '' && itemId !== this.currentItemId) {
      this.currentItemId = itemId;
      this.itemPlaybackStartTime = Math.max(ctx.currentTime, this.nextStartTime);
      this.totalScheduledDurationSec = 0;
    }

    const buffer = ctx.createBuffer(1, samples.length, ZOOM_AUDIO_RATE);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.01, this.nextStartTime);

    if (this.activeSources.size === 0) {
      if (this.totalScheduledDurationSec === 0) {
        this.itemPlaybackStartTime = startAt;
      }

      this.onSpeakingChange(true);
    }

    this.nextStartTime = startAt + buffer.duration;
    this.totalScheduledDurationSec += buffer.duration;
    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);

      if (this.activeSources.size === 0) {
        this.onSpeakingChange(false);
      }
    };

    source.start(startAt);
  }

  /** Stops playback immediately and returns milliseconds played of the current item. */
  public stopAndGetPlayedMs(): number {
    let playedMs = 0;

    if (this.context !== null && this.totalScheduledDurationSec > 0) {
      const elapsedSec = Math.max(0, this.context.currentTime - this.itemPlaybackStartTime);
      const boundedSec = Math.min(elapsedSec, this.totalScheduledDurationSec);
      playedMs = Math.round(boundedSec * 1000);
    }

    for (const source of this.activeSources) {
      source.onended = null;

      try {
        source.stop();
        source.disconnect();
      } catch (err: unknown) {
        logger.debug('AudioBufferSourceNode already stopped during interrupt', describeError(err));
      }
    }

    this.activeSources.clear();
    this.nextStartTime = 0;
    this.totalScheduledDurationSec = 0;
    this.onSpeakingChange(false);

    return playedMs;
  }

  public async dispose(): Promise<void> {
    this.stopAndGetPlayedMs();

    if (this.context !== null) {
      try {
        await this.context.close();
      } catch (err: unknown) {
        logger.warn('Playback AudioContext close failed during dispose', describeError(err));
      }

      this.context = null;
    }
  }
}
