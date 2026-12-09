import { createRendererLogger, describeError } from '@/lib/logger';
import type { IpcWirePayload } from '@pos/shared/json';
import { ZOOM_AUDIO_RATE, bytesToBase64, parseWorkletChunkMessage } from './pcmCodec';

const BARGE_IN_RMS_THRESHOLD = 0.065;
const BARGE_IN_CONSECUTIVE_CHUNKS = 3;
const AEC_SETTLE_DELAY_MS = 250;

const logger = createRendererLogger('pcm-mic-streamer');

export interface MicStreamerCallbacks {
  readonly onAudioChunkBase64: (base64: string) => void;
  readonly onLocalBargeIn: () => void;
}

/**
 * Captures mono microphone audio via `AudioWorklet` (off the React thread)
 * and streams Base64-encoded 16 kHz PCM16 frames for `input_audio_buffer.append`.
 */
export class PcmMicStreamer {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private loudChunks = 0;
  private bargeInArmedAt = 0;
  private agentSpeaking = false;

  public setAgentSpeaking(speaking: boolean): void {
    this.agentSpeaking = speaking;
    this.loudChunks = 0;

    if (speaking) {
      this.bargeInArmedAt = Date.now() + AEC_SETTLE_DELAY_MS;
    }
  }

  public async start(callbacks: MicStreamerCallbacks): Promise<void> {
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
      const bytes = new Uint8Array(chunk.pcmBuffer);
      callbacks.onAudioChunkBase64(bytesToBase64(bytes));
      this.detectBargeIn(chunk.rms, callbacks.onLocalBargeIn);
    };

    source.connect(worklet);

    this.stream = stream;
    this.context = context;
    this.sourceNode = source;
    this.workletNode = worklet;
  }

  private detectBargeIn(rms: number, onLocalBargeIn: () => void): void {
    if (!this.agentSpeaking || Date.now() < this.bargeInArmedAt || rms < BARGE_IN_RMS_THRESHOLD) {
      this.loudChunks = 0;

      return;
    }

    this.loudChunks += 1;

    if (this.loudChunks >= BARGE_IN_CONSECUTIVE_CHUNKS) {
      this.loudChunks = 0;
      onLocalBargeIn();
    }
  }

  public async stop(): Promise<void> {
    this.loudChunks = 0;
    this.agentSpeaking = false;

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
        logger.warn('Microphone AudioContext close failed during teardown', describeError(err));
      }

      this.context = null;
    }
  }
}
