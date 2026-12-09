import { describe, expect, it } from 'vitest';
import {
  buildAudioAppendFrame,
  buildContextZoomSessionUpdate,
  buildInitialZoomSessionUpdate,
  buildItemTruncateFrame,
  buildResponseCancelFrame,
  buildTextTurnItemFrame,
  buildToolOutputItemFrame,
  buildZoomAuthHeaders,
  decodeWebSocketMessage,
  parseZoomServerFrame,
} from './zoomVoiceProtocol';
import type { ResolvedVoiceCredentials } from './voiceSettingsStore';

const BASE_CREDS: ResolvedVoiceCredentials = {
  apiKey: 'z_live_key_12345',
  voice: 'jenna',
  providerType: 'zoom',
  providerModel: 'gemma-4',
  providerApiKey: null,
};

describe('zoomVoiceProtocol', () => {
  it('builds the x-api-key header for Zoom AI Services', () => {
    expect(buildZoomAuthHeaders('  z_live_key_12345  ')).toEqual({
      'x-api-key': 'z_live_key_12345',
    });
  });

  it('includes reasoning on initial session.update and omits it on context updates', () => {
    const initial = buildInitialZoomSessionUpdate({
      creds: BASE_CREDS,
      instructions: 'You are Maya.',
      vocabularyPhrases: ['Maya', 'Grilled Chicken Bowl'],
      tools: [],
    });

    expect(initial.type).toBe('session.update');

    const followUp = buildContextZoomSessionUpdate({
      creds: BASE_CREDS,
      instructions: 'Updated snapshot.',
      vocabularyPhrases: [],
      tools: [],
    });

    const initialJson = JSON.stringify(initial);
    const followUpJson = JSON.stringify(followUp);
    expect(initialJson).toContain('"reasoning":{"effort":"low"}');
    expect(initialJson).toContain('"model":"gemma-4"');
    expect(initialJson).toContain('"voice":"jenna"');
    expect(followUpJson).not.toContain('"reasoning"');
  });

  it('builds typed Zoom v2 client frames and decodes WebSocket payloads', () => {
    expect(buildAudioAppendFrame('AAAA')).toEqual({
      type: 'input_audio_buffer.append',
      audio: 'AAAA',
    });
    expect(buildTextTurnItemFrame('Hello Maya')).toEqual({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'Hello Maya' }],
      },
    });
    expect(buildToolOutputItemFrame('call_1', '{"ok":true}')).toEqual({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: 'call_1',
        output: '{"ok":true}',
      },
    });
    expect(buildResponseCancelFrame('resp_1')).toEqual({
      type: 'response.cancel',
      response_id: 'resp_1',
    });
    expect(buildItemTruncateFrame('item_1', 420)).toEqual({
      type: 'conversation.item.truncate',
      item_id: 'item_1',
      content_index: 0,
      audio_end_ms: 420,
    });
    expect(decodeWebSocketMessage(Buffer.from('hello', 'utf8'))).toBe('hello');
  });

  it('unwraps Zoom server envelope payload cleanly, handles benign events, and rejects malformed frames', () => {
    const wrapped = JSON.stringify({
      type: 'voice_agent_event',
      payload: {
        type: 'response.output_audio.delta',
        item_id: 'item_1',
        delta: 'AAAA',
      },
    });

    const parsed = parseZoomServerFrame(wrapped);
    expect(parsed).toEqual({
      ok: true,
      data: {
        type: 'response.output_audio.delta',
        item_id: 'item_1',
        delta: 'AAAA',
      },
    });

    const benign = parseZoomServerFrame(JSON.stringify({ type: 'rate_limits.updated' }));
    expect(benign).toEqual({
      ok: true,
      data: { type: 'ignored', rawType: 'rate_limits.updated' },
    });

    const malformed = parseZoomServerFrame('{not-json');
    expect(malformed.ok).toBe(false);

    if (!malformed.ok) {
      expect(malformed.error.code).toBe('INVALID_INPUT');
    }
  });
});
