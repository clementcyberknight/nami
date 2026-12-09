import { describe, expect, it } from 'vitest';
import {
  buildContextZoomSessionUpdate,
  buildInitialZoomSessionUpdate,
  buildZoomAuthHeaders,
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

  it('unwraps Zoom server envelope payload cleanly and returns typed errors on malformed frames', () => {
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

    const malformed = parseZoomServerFrame('{not-json');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error.code).toBe('INVALID_INPUT');
    }
  });
});
