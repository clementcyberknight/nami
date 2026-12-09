import { z } from 'zod';

export type JsonPrimitive = string | number | boolean | null;

export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type JsonObject = { readonly [key: string]: JsonValue };

export type MutableJsonObject = { [key: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const jsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), jsonValueSchema);

export type LogValue =
  | JsonValue
  | undefined
  | readonly LogValue[]
  | { readonly [key: string]: LogValue };

export type LogContext = Readonly<Record<string, LogValue>>;

export type ErrorDescription = {
  readonly errorName?: string;
  readonly errorMessage: string;
};

export type IpcWirePayload =
  | JsonValue
  | undefined
  | ArrayBuffer
  | Uint8Array
  | readonly IpcWirePayload[]
  | { readonly [key: string]: IpcWirePayload };

export const stringSchema = z.string();

export const finiteNumberSchema = z.number();

export const booleanSchema = z.boolean();

export const workletChunkMessageSchema = z.object({
  pcmBuffer: z.instanceof(ArrayBuffer),
  rms: z.number(),
});
