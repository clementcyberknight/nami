import { z } from 'zod';

/** All ten synthesized speech voices supported by Zoom Voice Agent API (16 kHz PCM16). */
export const ZOOM_VOICE_IDS = [
  'alex',
  'ariel',
  'ava',
  'brooke',
  'hazel',
  'jenna',
  'mark',
  'reid',
  'scott',
  'tony',
] as const;

export type ZoomVoiceId = (typeof ZOOM_VOICE_IDS)[number];

export const ZOOM_VOICE_OPTIONS: ReadonlyArray<{
  readonly id: ZoomVoiceId;
  readonly name: string;
  readonly description: string;
}> = [
  { id: 'jenna', name: 'Jenna', description: 'Clear and smooth (Default)' },
  { id: 'alex', name: 'Alex', description: 'Charming and friendly' },
  { id: 'ariel', name: 'Ariel', description: 'Professional and clear' },
  { id: 'ava', name: 'Ava', description: 'Calm and empathetic' },
  { id: 'brooke', name: 'Brooke', description: 'Calm and professional' },
  { id: 'hazel', name: 'Hazel', description: 'Enthusiastic and warm' },
  { id: 'mark', name: 'Mark', description: 'Professional and empathetic' },
  { id: 'reid', name: 'Reid', description: 'Calm and crisp' },
  { id: 'scott', name: 'Scott', description: 'Friendly and deep' },
  { id: 'tony', name: 'Tony', description: 'British English, eloquent' },
];

export const zoomVoiceIdSchema = z.enum(ZOOM_VOICE_IDS);

export const ZOOM_THINK_PROVIDERS = ['zoom', 'openai', 'anthropic'] as const;

export type ZoomThinkProvider = (typeof ZOOM_THINK_PROVIDERS)[number];

export const zoomThinkProviderSchema = z.enum(ZOOM_THINK_PROVIDERS);

export const voiceAgentSettingsSchema = z.object({
  voice: zoomVoiceIdSchema,
  providerType: zoomThinkProviderSchema,
  providerModel: z.string().min(1),
  hasCustomKey: z.boolean(),
  hasEnvKey: z.boolean(),
  hasProviderKey: z.boolean(),
  isConfigured: z.boolean(),
  maskedKey: z.string().nullable(),
});

export type VoiceAgentSettings = z.infer<typeof voiceAgentSettingsSchema>;

export const saveVoiceAgentSettingsInputSchema = z.object({
  voice: zoomVoiceIdSchema,
  providerType: zoomThinkProviderSchema,
  providerModel: z.string().trim().min(1).max(120),
  /** Optional new Zoom AI Services API key (`x-api-key`). Empty string preserves existing key. */
  zoomApiKey: z.string().trim().max(4096).optional(),
  clearZoomApiKey: z.boolean().optional(),
  /** Optional BYOK provider API key when providerType is 'openai' or 'anthropic'. */
  providerApiKey: z.string().trim().max(4096).optional(),
  clearProviderApiKey: z.boolean().optional(),
});

export type SaveVoiceAgentSettingsInput = z.infer<typeof saveVoiceAgentSettingsInputSchema>;

export interface JsonSchemaProperty {
  readonly type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  readonly description?: string | undefined;
  readonly enum?: readonly string[] | undefined;
  readonly minimum?: number | undefined;
  readonly maximum?: number | undefined;
  readonly items?: JsonSchemaProperty | undefined;
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>> | undefined;
  readonly required?: readonly string[] | undefined;
  readonly additionalProperties?: boolean | undefined;
}

export const jsonSchemaPropertySchema: z.ZodType<JsonSchemaProperty> = z.lazy(() =>
  z.object({
    type: z.enum(['string', 'number', 'integer', 'boolean', 'array', 'object']),
    description: z.string().optional(),
    enum: z.array(z.string()).optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    items: jsonSchemaPropertySchema.optional(),
    properties: z.record(z.string(), jsonSchemaPropertySchema).optional(),
    required: z.array(z.string()).optional(),
    additionalProperties: z.boolean().optional(),
  }),
);

export const zoomToolParametersSchema = z.object({
  type: z.literal('object'),
  properties: z.record(z.string(), jsonSchemaPropertySchema),
  required: z.array(z.string()).optional(),
  additionalProperties: z.boolean().optional(),
});

export const zoomToolDefinitionSchema = z.object({
  type: z.literal('function'),
  name: z.string().min(1).max(64),
  description: z.string().min(1),
  parameters: zoomToolParametersSchema,
});

export type ZoomToolDefinition = z.infer<typeof zoomToolDefinitionSchema>;

export const voiceSessionStartInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  mode: z.enum(['voice', 'text']),
  instructions: z.string().min(1),
  vocabularyPhrases: z.array(z.string().min(1).max(100)).max(100),
  tools: z.array(zoomToolDefinitionSchema),
});

export type VoiceSessionStartInput = z.infer<typeof voiceSessionStartInputSchema>;

export const voiceSessionStopInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
});

export type VoiceSessionStopInput = z.infer<typeof voiceSessionStopInputSchema>;

export const voiceSessionAppendAudioInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  /** Base64-encoded mono PCM16 @ 16 kHz. */
  audioBase64: z.string().min(1),
});

export type VoiceSessionAppendAudioInput = z.infer<typeof voiceSessionAppendAudioInputSchema>;

export const voiceSessionSendTextInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  text: z.string().trim().min(1).max(4000),
});

export type VoiceSessionSendTextInput = z.infer<typeof voiceSessionSendTextInputSchema>;

export const voiceSessionSubmitToolOutputInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  callId: z.string().min(1),
  output: z.string(),
});

export type VoiceSessionSubmitToolOutputInput = z.infer<typeof voiceSessionSubmitToolOutputInputSchema>;

export const voiceSessionInterruptInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  /** Milliseconds of agent speech played before the user interrupted (for conversation.item.truncate). */
  audioEndMs: z.number().int().min(0),
});

export type VoiceSessionInterruptInput = z.infer<typeof voiceSessionInterruptInputSchema>;

export const voiceSessionUpdateContextInputSchema = z.object({
  sessionId: z.string().min(1).max(128),
  instructions: z.string().min(1),
  vocabularyPhrases: z.array(z.string().min(1).max(100)).max(100),
  tools: z.array(zoomToolDefinitionSchema),
});

export type VoiceSessionUpdateContextInput = z.infer<typeof voiceSessionUpdateContextInputSchema>;

export const voiceBridgeServerEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('session_ready'),
    sessionId: z.string(),
    zoomSessionId: z.string(),
  }),
  z.object({
    kind: z.literal('speech_started'),
    sessionId: z.string(),
  }),
  z.object({
    kind: z.literal('speech_stopped'),
    sessionId: z.string(),
  }),
  z.object({
    kind: z.literal('user_transcript'),
    sessionId: z.string(),
    itemId: z.string(),
    transcript: z.string(),
  }),
  z.object({
    kind: z.literal('response_started'),
    sessionId: z.string(),
    responseId: z.string(),
  }),
  z.object({
    kind: z.literal('audio_delta'),
    sessionId: z.string(),
    responseId: z.string(),
    itemId: z.string(),
    deltaBase64: z.string(),
  }),
  z.object({
    kind: z.literal('audio_done'),
    sessionId: z.string(),
    responseId: z.string(),
    itemId: z.string(),
  }),
  z.object({
    kind: z.literal('agent_transcript_delta'),
    sessionId: z.string(),
    responseId: z.string(),
    itemId: z.string(),
    delta: z.string(),
  }),
  z.object({
    kind: z.literal('function_call'),
    sessionId: z.string(),
    responseId: z.string(),
    itemId: z.string(),
    callId: z.string(),
    name: z.string(),
    argumentsJson: z.string(),
  }),
  z.object({
    kind: z.literal('response_done'),
    sessionId: z.string(),
    responseId: z.string(),
    status: z.string(),
  }),
  z.object({
    kind: z.literal('error'),
    sessionId: z.string(),
    errorType: z.string(),
    message: z.string(),
    fatal: z.boolean(),
  }),
  z.object({
    kind: z.literal('closed'),
    sessionId: z.string(),
    code: z.number(),
    reason: z.string(),
  }),
]);

export type VoiceBridgeServerEvent = z.infer<typeof voiceBridgeServerEventSchema>;
