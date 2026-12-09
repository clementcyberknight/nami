import { workletChunkMessageSchema, type IpcWirePayload } from '@pos/shared/json';

export const ZOOM_AUDIO_RATE = 16_000;

export interface WorkletChunkMessage {
  readonly pcmBuffer: ArrayBuffer;
  readonly rms: number;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x4000;

  for (let offset = 0; offset < bytes.length; offset += step) {
    const slice = bytes.subarray(offset, offset + step);

    for (const byte of slice) {
      binary += String.fromCharCode(byte);
    }
  }

  return btoa(binary);
}

export function base64ToFloat32Pcm16(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length - (binary.length % 2);
  const bytes = new Uint8Array(byteLen);

  for (let i = 0; i < byteLen; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  const view = new DataView(bytes.buffer);
  const sampleCount = byteLen / 2;
  const floats = new Float32Array(sampleCount);

  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true);
    floats[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
  }

  return floats;
}

export function parseWorkletChunkMessage(data: IpcWirePayload): WorkletChunkMessage | null {
  const parsed = workletChunkMessageSchema.safeParse(data);

  return parsed.success ? parsed.data : null;
}
