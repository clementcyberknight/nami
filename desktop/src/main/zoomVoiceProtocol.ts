import { fail, ok, type Result } from '@pos/shared/result';
import type { ZoomToolDefinition } from '@pos/shared/voiceAgent';
import type { ResolvedVoiceCredentials } from './voiceSettingsStore';

export const ZOOM_VOICE_WS_URL = 'wss://api.zoom.us/v2/ws/aiservices/voice-agent/live';
export const ZOOM_VOICE_SUBPROTOCOL = 'voice-agent.zoom.v2';

/**
 * Builds the `x-api-key` WebSocket handshake header for Zoom AI Services.
 */
export function buildZoomAuthHeaders(apiKey: string): Record<string, string> {
  return { 'x-api-key': apiKey.trim() };
}

export interface ZoomSessionConfigParams {
  readonly creds: ResolvedVoiceCredentials;
  readonly instructions: string;
  readonly vocabularyPhrases: readonly string[];
  readonly tools: readonly ZoomToolDefinition[];
}

function buildSessionEnvelope(
  params: ZoomSessionConfigParams,
  reasoning?: Readonly<Record<string, string>>,
): Record<string, unknown> {
  const { creds, instructions, vocabularyPhrases, tools } = params;
  const phrases = vocabularyPhrases.slice(0, 100);

  const transcription: Record<string, unknown> = {
    language: 'en',
    ...(phrases.length > 0 ? { vocabulary: { phrases } } : {}),
  };

  const provider: Record<string, unknown> =
    creds.providerType !== 'zoom' && creds.providerApiKey !== null
      ? {
          type: creds.providerType,
          model: creds.providerModel,
          headers: { 'X-Api-Key': creds.providerApiKey },
          metadata: { context_window: 128_000, max_output_tokens: 4_096 },
        }
      : {
          type: 'zoom',
          model: 'gemma-4',
        };

  return {
    type: 'session.update',
    session: {
      listen: {
        transcription,
        format: { type: 'pcm16', rate: 16_000 },
      },
      think: {
        provider,
        instructions,
        response_token_limit: 'inf',
        tools,
        tool_choice: 'auto',
        ...(reasoning !== undefined ? { reasoning } : {}),
      },
      speak: {
        format: { type: 'pcm16' },
        voice: creds.voice,
      },
    },
  };
}

/** First `session.update` sent upon `session.created` (includes initial reasoning effort). */
export function buildInitialZoomSessionUpdate(params: ZoomSessionConfigParams): Record<string, unknown> {
  return buildSessionEnvelope(params, { effort: 'low' });
}

/** Subsequent `session.update` sent when instructions or catalog vocabulary change mid-session. */
export function buildContextZoomSessionUpdate(params: ZoomSessionConfigParams): Record<string, unknown> {
  return buildSessionEnvelope(params);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Unwraps Zoom Voice Agent WebSocket JSON frames (`const event = envelope.payload ?? envelope`)
 * and returns a typed `Result` instead of swallowing parse failures.
 */
export function parseZoomServerFrame(rawText: string): Result<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    return fail('INVALID_INPUT', `Malformed Zoom WebSocket JSON frame: ${reason}`);
  }
  if (!isRecord(parsed)) {
    return fail('INVALID_INPUT', 'Zoom WebSocket frame is not a JSON object');
  }
  const payload = parsed.payload;
  return ok(isRecord(payload) ? payload : parsed);
}

export function readStr(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return typeof val === 'string' ? val : '';
}

export function readNestedRecord(obj: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const val = obj[key];
  return isRecord(val) ? val : null;
}
