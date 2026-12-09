/**
 * AudioWorkletProcessor running off the UI thread (AGENTS.md §8.G).
 * Downsamples input audio to 16 kHz mono Int16 PCM (~100 ms chunks = 1600 samples)
 * and computes RMS energy for immediate local barge-in detection.
 */
const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 1600;

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Int16Array(CHUNK_SAMPLES);
    this._offset = 0;
    this._sumSquares = 0;
    this._resamplePos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    const ratio = sampleRate / TARGET_RATE;

    if (Math.abs(ratio - 1) < 0.001) {
      for (let i = 0; i < channel.length; i += 1) {
        this._pushSample(channel[i]);
      }
    } else {
      while (this._resamplePos < channel.length) {
        const idx = Math.floor(this._resamplePos);
        const frac = this._resamplePos - idx;
        const s0 = channel[idx] ?? 0;
        const s1 = channel[Math.min(idx + 1, channel.length - 1)] ?? s0;
        this._pushSample(s0 + (s1 - s0) * frac);
        this._resamplePos += ratio;
      }
      this._resamplePos -= channel.length;
    }

    return true;
  }

  _pushSample(sample) {
    const clamped = Math.max(-1, Math.min(1, sample));
    this._sumSquares += clamped * clamped;
    this._buffer[this._offset] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    this._offset += 1;

    if (this._offset >= CHUNK_SAMPLES) {
      const rms = Math.sqrt(this._sumSquares / CHUNK_SAMPLES);
      const out = this._buffer;
      this.port.postMessage({ pcmBuffer: out.buffer, rms }, [out.buffer]);
      this._buffer = new Int16Array(CHUNK_SAMPLES);
      this._offset = 0;
      this._sumSquares = 0;
    }
  }
}

registerProcessor('maya-pcm-capture', PcmCaptureProcessor);
