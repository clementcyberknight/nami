import type { RawData } from 'ws';
import { z } from 'zod';
import { fail, ok, type Result } from '@pos/shared/result';
import type { ZoomToolDefinition } from '@pos/shared/voiceAgent';
import type { ResolvedVoiceCredentials } from './voiceSettingsStore';

export const ZOOM_VOICE_WS_URL = 'wss://api.zoom.us/v2/ws/aiservices/voice-agent/live';
export const ZOOM_VOICE_SUBPROTOCOL = 'voice-agent.zoom.v2';

export type ZoomAuthHeaders = Record<'x-api-key', string>;

/**
 * Builds the `x-api-key` WebSocket handshake header for Zoom AI Services.
 */
export function buildZoomAuthHeaders(apiKey: string): ZoomAuthHeaders {
  return { 'x-api-key': apiKey.trim() };
}

export interface ZoomSessionConfigParams {
  readonly creds: ResolvedVoiceCredentials;
  readonly instructions: string;
  readonly vocabularyPhrases: readonly string[];
  readonly tools: readonly ZoomToolDefinition[];
}

export interface ZoomReasoningConfig {
  readonly effort: 'low' | 'medium' | 'high';
}

export interface ZoomTranscriptionConfig {
  language: 'en';
  vocabulary?: { readonly phrases: readonly string[] };
}

export type ZoomThinkProviderConfig =
  | {
      readonly type: 'openai' | 'anthropic';
      readonly model: string;
      readonly headers: { readonly 'X-Api-Key': string };
      readonly metadata: { readonly context_window: number; readonly max_output_tokens: number };
    }
  | {
      readonly type: 'zoom';
      readonly model: string;
    };

export interface ZoomThinkConfig {
  provider: ZoomThinkProviderConfig;
  instructions: string;
  response_token_limit: 'inf';
  tools: readonly ZoomToolDefinition[];
  tool_choice: 'auto';
  reasoning?: ZoomReasoningConfig;
}

export interface ZoomSessionUpdateFrame {
  readonly type: 'session.update';
  readonly session: {
    readonly listen: {
      readonly transcription: ZoomTranscriptionConfig;
      readonly format: { readonly type: 'pcm16'; readonly rate: 16_000 };
    };
    readonly think: ZoomThinkConfig;
    readonly speak: {
      readonly format: { readonly type: 'pcm16' };
      readonly voice: string;
    };
  };
}

export interface ZoomAudioAppendFrame {
  readonly type: 'input_audio_buffer.append';
  readonly audio: string;
}

export interface ZoomTextItemCreateFrame {
  readonly type: 'conversation.item.create';
  readonly item: {
    readonly type: 'message';
    readonly role: 'user';
    readonly content: readonly [{ readonly type: 'input_text'; readonly text: string }];
  };
}

export interface ZoomToolOutputItemCreateFrame {
  readonly type: 'conversation.item.create';
  readonly item: {
    readonly type: 'function_call_output';
    readonly call_id: string;
    readonly output: string;
  };
}

export interface ZoomResponseCreateFrame {
  readonly type: 'response.create';
}

export interface ZoomResponseCancelFrame {
  readonly type: 'response.cancel';
  readonly response_id: string;
}

export interface ZoomItemTruncateFrame {
  readonly type: 'conversation.item.truncate';
  readonly item_id: string;
  readonly content_index: number;
  readonly audio_end_ms: number;
}

export type ZoomClientFrame =
  | ZoomSessionUpdateFrame
  | ZoomAudioAppendFrame
  | ZoomTextItemCreateFrame
  | ZoomToolOutputItemCreateFrame
  | ZoomResponseCreateFrame
  | ZoomResponseCancelFrame
  | ZoomItemTruncateFrame;

function buildSessionEnvelope(
  params: ZoomSessionConfigParams,
  reasoning?: ZoomReasoningConfig,
): ZoomSessionUpdateFrame {
  const { creds, instructions, vocabularyPhrases, tools } = params;
  const phrases = vocabularyPhrases.slice(0, 100);

  const transcription: ZoomTranscriptionConfig = {
    language: 'en',
  };

  if (phrases.length > 0) {
    transcription.vocabulary = { phrases };
  }

  const provider: ZoomThinkProviderConfig =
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

  const think: ZoomThinkConfig = {
    provider,
    instructions,
    response_token_limit: 'inf',
    tools,
    tool_choice: 'auto',
  };

  if (reasoning !== undefined) {
    think.reasoning = reasoning;
  }

  return {
    type: 'session.update',
    session: {
      listen: {
        transcription,
        format: { type: 'pcm16', rate: 16_000 },
      },
      think,
      speak: {
        format: { type: 'pcm16' },
        voice: creds.voice,
      },
    },
  };
}

/** First `session.update` sent upon `session.created` (includes initial reasoning effort). */
export function buildInitialZoomSessionUpdate(
  params: ZoomSessionConfigParams,
): ZoomSessionUpdateFrame {
  return buildSessionEnvelope(params, { effort: 'low' });
}

/** Subsequent `session.update` sent when instructions or catalog vocabulary change mid-session. */
export function buildContextZoomSessionUpdate(
  params: ZoomSessionConfigParams,
): ZoomSessionUpdateFrame {
  return buildSessionEnvelope(params);
}

export function buildAudioAppendFrame(audioBase64: string): ZoomAudioAppendFrame {
  return { type: 'input_audio_buffer.append', audio: audioBase64 };
}

export function buildTextTurnItemFrame(text: string): ZoomTextItemCreateFrame {
  return {
    type: 'conversation.item.create',
    item: {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text }],
    },
  };
}

export function buildToolOutputItemFrame(
  callId: string,
  output: string,
): ZoomToolOutputItemCreateFrame {
  return {
    type: 'conversation.item.create',
    item: {
      type: 'function_call_output',
      call_id: callId,
      output,
    },
  };
}

export function buildResponseCreateFrame(): ZoomResponseCreateFrame {
  return { type: 'response.create' };
}

export function buildResponseCancelFrame(responseId: string): ZoomResponseCancelFrame {
  return { type: 'response.cancel', response_id: responseId };
}

export function buildItemTruncateFrame(
  itemId: string,
  audioEndMs: number,
): ZoomItemTruncateFrame {
  return {
    type: 'conversation.item.truncate',
    item_id: itemId,
    content_index: 0,
    audio_end_ms: audioEndMs,
  };
}

const rawStringSchema = z.string();

export function decodeWebSocketMessage(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');

  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');

  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  const parsed = rawStringSchema.safeParse(data);

  return parsed.success ? parsed.data : '';
}

const zoomKnownServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('session.created'),
    session: z.object({ id: z.string().optional() }).optional(),
  }),
  z.object({
    type: z.literal('session.updated'),
    session: z.object({ id: z.string().optional() }).optional(),
  }),
  z.object({ type: z.literal('input_audio_buffer.speech_started') }),
  z.object({ type: z.literal('input_audio_buffer.speech_stopped') }),
  z.object({
    type: z.literal('conversation.item.input_audio_transcription.completed'),
    item_id: z.string().optional(),
    transcript: z.string().optional(),
  }),
  z.object({
    type: z.literal('response.created'),
    response: z.object({ id: z.string().optional() }).optional(),
    response_id: z.string().optional(),
  }),
  z.object({
    type: z.literal('response.output_item.added'),
    item: z.object({ id: z.string().optional() }).optional(),
  }),
  z.object({
    type: z.literal('response.output_audio.delta'),
    response_id: z.string().optional(),
    item_id: z.string().optional(),
    delta: z.string().optional(),
  }),
  z.object({
    type: z.literal('response.output_audio.done'),
    response_id: z.string().optional(),
    item_id: z.string().optional(),
  }),
  z.object({
    type: z.literal('response.output_audio_transcript.delta'),
    response_id: z.string().optional(),
    item_id: z.string().optional(),
    delta: z.string().optional(),
  }),
  z.object({
    type: z.literal('response.function_call_arguments.done'),
    response_id: z.string().optional(),
    item_id: z.string().optional(),
    call_id: z.string().optional(),
    name: z.string().optional(),
    arguments: z.string().optional(),
  }),
  z.object({
    type: z.literal('response.done'),
    response: z
      .object({
        id: z.string().optional(),
        status: z.string().optional(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal('error'),
    error: z
      .object({
        type: z.string().optional(),
        message: z.string().optional(),
      })
      .optional(),
  }),
]);

export type ZoomKnownServerEvent = z.infer<typeof zoomKnownServerEventSchema>;

export type ZoomServerEvent =
  | ZoomKnownServerEvent
  | { readonly type: 'ignored'; readonly rawType: string };

const typedEnvelopeSchema = z.object({
  type: z.string().min(1),
});

const legacyPayloadEnvelopeSchema = z.object({
  payload: typedEnvelopeSchema.loose(),
});

/**
 * Unwraps optional Zoom v1 `{ payload }` wrappers and validates against the Zoom Voice Agent v2
 * server event union, returning a strongly typed `Result<ZoomServerEvent>`.
 */
export function parseZoomServerFrame(rawText: string): Result<ZoomServerEvent> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawText);
  } catch (cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);

    return fail('INVALID_INPUT', `Malformed Zoom WebSocket JSON frame: ${reason}`);
  }

  const legacyEnvelope = legacyPayloadEnvelopeSchema.safeParse(parsed);
  const candidate: unknown = legacyEnvelope.success ? legacyEnvelope.data.payload : parsed;

  const known = zoomKnownServerEventSchema.safeParse(candidate);

  if (known.success) {
    return ok(known.data);
  }

  const unknownEvent = typedEnvelopeSchema.safeParse(candidate);

  if (unknownEvent.success) {
    return ok({ type: 'ignored', rawType: unknownEvent.data.type });
  }

  return fail('INVALID_INPUT', 'Zoom WebSocket frame is not a valid typed event');
}
