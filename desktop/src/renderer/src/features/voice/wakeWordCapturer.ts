import type { IpcWirePayload } from '@pos/shared/json';
import { WAKE_WORD_CLIP_SAMPLES } from '@pos/shared/wakeWord';
import { createRendererLogger, describeError } from '@/lib/logger';
import { ZOOM_AUDIO_RATE, bytesToBase64, parseWorkletChunkMessage } from './pcmCodec';

const logger = createRendererLogger('wake-word-capturer');

const SPEECH_ONSET_RMS = 0.022;
const SPEECH_CONTINUE_RMS = 0.015;
const PRE_ROLL_BYTES = Math.floor(ZOOM_AUDIO_RATE * 0.25) * 2; // 250ms @ 16 kHz Int16
const MIN_UTTERANCE_BYTES = Math.floor(ZOOM_AUDIO_RATE * 0.28) * 2; // 280ms minimum debounce (AGENTS.md §3)
const SILENCE_HANGOVER_BYTES = Math.floor(ZOOM_AUDIO_RATE * 0.42) * 2; // 420ms silence finalizes turn
const MAX_UTTERANCE_BYTES = WAKE_WORD_CLIP_SAMPLES * 2; // 1.60s max wake clip

export interface WakeWordCapturerCallbacks {
  readonly onUtteranceBase64: (pcm16Base64: string) => void;
  readonly onSpeechActivityChange?: (speaking: boolean) => void;
  readonly onLevelRms?: (rms: number) => void;
}

/**
 * Off-main-thread 16 kHz `AudioWorklet` utterance slicer for both "Hey Nami"
 * voice enrollment (8–15 samples) and low-CPU hands-free standby detection.
 * While silent, zero IPC traffic and zero ONNX runs occur.
 */
export class WakeWordUtteranceCapturer {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;

  private preRollChunks: Uint8Array[] = [];
  private preRollBytes = 0;

  private capturing = false;
  private capturedChunks: Uint8Array[] = [];
  private capturedBytes = 0;
  private speechBytes = 0;
  private trailingSilenceBytes = 0;
  private cooldownUntilMs = 0;

  public async start(callbacks: WakeWordCapturerCallbacks): Promise<void> {
    await this.stop();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: ZOOM_AUDIO_RATE,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    const context = new AudioContext({ sampleRate: ZOOM_AUDIO_RATE });
    await context.audioWorklet.addModule('./pcm-capture-worklet.js');

    if (context.state === 'suspended') {
      await context.resume();
    }

    const source = context.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(context, 'maya-pcm-capture');

    worklet.port.onmessage = (event: MessageEvent<IpcWirePayload>) => {
      const chunk = parseWorkletChunkMessage(event.data);

      if (chunk === null) return;
      const bytes = new Uint8Array(chunk.pcmBuffer.slice(0));
      callbacks.onLevelRms?.(chunk.rms);
      this.processChunk(bytes, chunk.rms, callbacks);
    };

    source.connect(worklet);

    this.stream = stream;
    this.context = context;
    this.sourceNode = source;
    this.workletNode = worklet;
  }

  public pauseForMs(durationMs: number): void {
    this.cooldownUntilMs = Date.now() + durationMs;
    this.resetCaptureState();
  }

  private resetCaptureState(): void {
    this.capturing = false;
    this.capturedChunks = [];
    this.capturedBytes = 0;
    this.speechBytes = 0;
    this.trailingSilenceBytes = 0;
  }

  private pushPreRoll(bytes: Uint8Array): void {
    this.preRollChunks.push(bytes);
    this.preRollBytes += bytes.byteLength;

    while (this.preRollBytes > PRE_ROLL_BYTES && this.preRollChunks.length > 1) {
      const dropped = this.preRollChunks.shift();

      if (dropped !== undefined) {
        this.preRollBytes -= dropped.byteLength;
      }
    }
  }

  private processChunk(
    bytes: Uint8Array,
    rms: number,
    callbacks: WakeWordCapturerCallbacks,
  ): void {
    if (Date.now() < this.cooldownUntilMs) {
      this.pushPreRoll(bytes);

      return;
    }

    if (!this.capturing) {
      if (rms >= SPEECH_ONSET_RMS) {
        this.capturing = true;
        this.capturedChunks = [...this.preRollChunks, bytes];
        this.capturedBytes = this.preRollBytes + bytes.byteLength;
        this.speechBytes = bytes.byteLength;
        this.trailingSilenceBytes = 0;
        callbacks.onSpeechActivityChange?.(true);
      } else {
        this.pushPreRoll(bytes);
      }

      return;
    }

    this.capturedChunks.push(bytes);
    this.capturedBytes += bytes.byteLength;

    if (rms >= SPEECH_CONTINUE_RMS) {
      this.speechBytes += bytes.byteLength;
      this.trailingSilenceBytes = 0;
    } else {
      this.trailingSilenceBytes += bytes.byteLength;
    }

    const reachedSilenceEnd = this.trailingSilenceBytes >= SILENCE_HANGOVER_BYTES;
    const reachedMaxClip = this.capturedBytes >= MAX_UTTERANCE_BYTES;

    if (!reachedSilenceEnd && !reachedMaxClip) {
      return;
    }

    const hadEnoughSpeech = this.speechBytes >= MIN_UTTERANCE_BYTES;
    const chunksToEmit = this.capturedChunks;
    const totalLen = Math.min(this.capturedBytes, MAX_UTTERANCE_BYTES);

    this.preRollChunks = [];
    this.preRollBytes = 0;
    this.resetCaptureState();
    callbacks.onSpeechActivityChange?.(false);

    if (!hadEnoughSpeech) {
      // Short kitchen/counter clatter under 280ms ignored (AGENTS.md §3)
      return;
    }

    const merged = new Uint8Array(totalLen);
    let offset = 0;

    for (const part of chunksToEmit) {
      if (offset >= totalLen) break;
      const take = Math.min(part.byteLength, totalLen - offset);
      merged.set(part.subarray(0, take), offset);
      offset += take;
    }

    this.cooldownUntilMs = Date.now() + 260;
    callbacks.onUtteranceBase64(bytesToBase64(merged));
  }

  public async stop(): Promise<void> {
    this.resetCaptureState();
    this.preRollChunks = [];
    this.preRollBytes = 0;

    if (this.workletNode !== null) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    if (this.sourceNode !== null) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }

    if (this.stream !== null) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }

      this.stream = null;
    }

    if (this.context !== null) {
      try {
        await this.context.close();
      } catch (err: unknown) {
        logger.debug('Wake-word AudioContext close skipped', describeError(err));
      }

      this.context = null;
    }
  }
}
