import type {
  AiProviderStatus,
  LlmModelSlot,
  LlmProviderId,
} from '../src/shared/types.ts';
import {
  cleanSttTranscript,
  correctSttNames,
  DEFAULT_FISH_STT_MODEL,
  DEFAULT_FISH_TTS_MODEL,
  DEFAULT_FISH_VOICE_ID,
  isValidReferenceId,
  LLM_PROVIDER_REGISTRY,
  RECOMMENDED_LLM_CHAIN,
} from '../src/shared/voiceCatalog.ts';

const OPENROUTER_STT_URL = 'https://openrouter.ai/api/v1/audio/transcriptions';
const OPENROUTER_TTS_URL = 'https://openrouter.ai/api/v1/audio/speech';

const STT_ALLOWED_MODELS = new Set([
  'fish-audio/transcribe-2-pro:free',
  'fish-audio/transcribe-1-pro:free',
  'fish-audio/transcribe-2-pro',
]);

const TTS_ALLOWED_MODELS = new Set([
  'fish-audio/s3-pro:free',
  'fish-audio/s2.1-pro-free:free',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
]);

const CIRCUIT_RATE_LIMIT_MS = 60 * 1000; // 60s pause on HTTP 429
const CIRCUIT_DEAD_MS = 15 * 60 * 1000; // 15 min pause on persistent 400/404/degraded
const STT_TIMEOUT_MS = 30_000;
const TTS_TIMEOUT_MS = 45_000;
const LLM_TIMEOUT_MS = 12_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB decoded

const circuitBreakerUntil = new Map<string, number>();

function getOpenRouterKey(): string {
  return (process.env.OPENROUTER_API_KEY || '').trim();
}

export function getAiProviderStatus(): AiProviderStatus {
  return {
    openrouter: Boolean(getOpenRouterKey()),
  };
}

function modelCircuitKey(slot: LlmModelSlot): string {
  return `${slot.provider}:${slot.model}`;
}

function isModelTripped(slot: LlmModelSlot): boolean {
  const until = circuitBreakerUntil.get(modelCircuitKey(slot));
  if (!until) return false;
  if (Date.now() > until) {
    circuitBreakerUntil.delete(modelCircuitKey(slot));
    return false;
  }
  return true;
}

function tripModel(slot: LlmModelSlot, durationMs: number): void {
  circuitBreakerUntil.set(modelCircuitKey(slot), Date.now() + durationMs);
}

function sanitizeAudioMime(rawMime: string | undefined): { mime: string; ext: string } {
  const base = (rawMime || 'audio/webm').split(';')[0].trim().toLowerCase();
  const mime = ALLOWED_AUDIO_MIMES.has(base) ? base : 'audio/webm';
  const ext = mime.includes('ogg')
    ? 'ogg'
    : mime.includes('wav')
      ? 'wav'
      : mime.includes('mp4') || mime.includes('m4a')
        ? 'm4a'
        : mime.includes('mpeg') || mime.includes('mp3')
          ? 'mp3'
          : 'webm';
  return { mime, ext };
}

export interface SttResult {
  ok: true;
  text: string;
  rawText: string;
  model: string;
  latencyMs: number;
}

export interface SttFailure {
  ok: false;
  status: number;
  error: string;
}

export async function transcribeWithFishAudio(params: {
  audioBase64: string;
  mimeType?: string;
  model?: string;
  language?: 'en' | 'hi' | 'auto';
  vocabulary?: string[];
}): Promise<SttResult | SttFailure> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: 'OPENROUTER_API_KEY is not configured on the server.',
    };
  }

  const base64Clean = params.audioBase64.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!base64Clean) {
    return { ok: false, status: 400, error: 'Missing audio data.' };
  }

  let audioBuffer: Buffer;
  try {
    audioBuffer = Buffer.from(base64Clean, 'base64');
  } catch {
    return { ok: false, status: 400, error: 'Invalid base64 audio payload.' };
  }
  if (audioBuffer.length < 256) {
    return { ok: false, status: 400, error: 'Audio clip is too short to transcribe.' };
  }
  if (audioBuffer.length > MAX_AUDIO_BYTES) {
    return { ok: false, status: 413, error: 'Audio clip exceeds the 10 MB limit.' };
  }

  const { mime, ext } = sanitizeAudioMime(params.mimeType);
  const requestedModel =
    params.model && STT_ALLOWED_MODELS.has(params.model)
      ? params.model
      : DEFAULT_FISH_STT_MODEL;

  const modelChain =
    requestedModel === 'fish-audio/transcribe-1-pro:free'
      ? [requestedModel]
      : [requestedModel, 'fish-audio/transcribe-1-pro:free'];

  const start = Date.now();
  let lastError = 'Transcription failed.';

  for (const model of modelChain) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STT_TIMEOUT_MS);
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audioBuffer)], { type: mime }), `audio.${ext}`);
      form.append('model', model);
      if (params.language === 'en' || params.language === 'hi') {
        form.append('language', params.language);
      }

      const res = await fetch(OPENROUTER_STT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: form,
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        lastError = `OpenRouter STT (${model}) returned HTTP ${res.status}`;
        if (detail && res.status !== 401 && res.status !== 403) {
          lastError += `: ${detail.slice(0, 180)}`;
        }
        continue;
      }

      const json = (await res.json()) as { text?: string };
      const rawText = typeof json.text === 'string' ? json.text : '';
      const cleaned = cleanSttTranscript(rawText);
      const corrected = correctSttNames(cleaned, params.vocabulary || []);

      return {
        ok: true,
        text: corrected,
        rawText: cleaned,
        model,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      lastError =
        err instanceof Error && err.name === 'AbortError'
          ? `OpenRouter STT (${model}) timed out.`
          : `OpenRouter STT (${model}) network error.`;
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 502, error: lastError };
}

export interface TtsResult {
  ok: true;
  audioBuffer: Buffer;
  contentType: string;
  model: string;
  latencyMs: number;
}

export interface TtsFailure {
  ok: false;
  status: number;
  error: string;
}

export async function synthesizeWithFishAudio(params: {
  text: string;
  voiceId?: string;
  model?: string;
}): Promise<TtsResult | TtsFailure> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: 'OPENROUTER_API_KEY is not configured on the server.',
    };
  }

  const input = (params.text || '').trim().slice(0, 1800);
  if (!input) {
    return { ok: false, status: 400, error: 'TTS text cannot be empty.' };
  }

  const voice =
    params.voiceId && isValidReferenceId(params.voiceId)
      ? params.voiceId.trim().toLowerCase()
      : DEFAULT_FISH_VOICE_ID;

  const requestedModel =
    params.model && TTS_ALLOWED_MODELS.has(params.model)
      ? params.model
      : DEFAULT_FISH_TTS_MODEL;

  const modelChain =
    requestedModel === 'fish-audio/s2.1-pro-free:free'
      ? [requestedModel]
      : [requestedModel, 'fish-audio/s2.1-pro-free:free'];

  const start = Date.now();
  let lastError = 'Speech synthesis failed.';

  for (const model of modelChain) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);
    try {
      // Exact OpenRouter Fish Audio payload — never pass temperature/top_p/speed/etc.
      const res = await fetch(OPENROUTER_TTS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          input,
          voice,
          reference_id: voice,
          response_format: 'mp3',
          provider: {
            only: ['fish-audio'],
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        lastError = `OpenRouter TTS (${model}) returned HTTP ${res.status}`;
        if (detail && res.status !== 401 && res.status !== 403) {
          lastError += `: ${detail.slice(0, 180)}`;
        }
        continue;
      }

      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length < 100) {
        lastError = `OpenRouter TTS (${model}) returned empty audio.`;
        continue;
      }

      return {
        ok: true,
        audioBuffer: buffer,
        contentType: 'audio/mpeg',
        model,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      lastError =
        err instanceof Error && err.name === 'AbortError'
          ? `OpenRouter TTS (${model}) timed out.`
          : `OpenRouter TTS (${model}) network error.`;
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 502, error: lastError };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmResult {
  ok: true;
  reply: string;
  provider: LlmProviderId;
  model: string;
  latencyMs: number;
  attempted: string[];
}

export interface LlmFailure {
  ok: false;
  status: number;
  error: string;
  attempted: string[];
}

function sanitizeLlmChain(rawChain: unknown): LlmModelSlot[] {
  if (!Array.isArray(rawChain) || rawChain.length === 0) {
    return RECOMMENDED_LLM_CHAIN;
  }
  const clean: LlmModelSlot[] = [];
  for (const item of rawChain) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const model = String(obj.model || '').trim().slice(0, 120);
    if (!model) continue;
    if (!/^[a-zA-Z0-9._:/-]+$/.test(model)) continue;
    clean.push({ provider: 'openrouter', model });
    if (clean.length >= 6) break;
  }
  return clean.length > 0 ? clean : RECOMMENDED_LLM_CHAIN;
}

function stripThinkingAndMarkdown(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function generateVoiceReply(params: {
  systemPrompt: string;
  messages: ChatMessage[];
  chain?: LlmModelSlot[];
  enableThinking?: boolean;
  vocabulary?: string[];
}): Promise<LlmResult | LlmFailure> {
  const chain = sanitizeLlmChain(params.chain);
  const attempted: string[] = [];
  const startAll = Date.now();

  const vocabNote =
    params.vocabulary && params.vocabulary.length > 0
      ? `\nKnown names vocabulary (resolve any phonetic STT misspellings using these): ${params.vocabulary.slice(0, 40).join(', ')}.`
      : '';

  const fullSystem = `${(params.systemPrompt || '').trim()}${vocabNote}\nRespond strictly in natural, concise spoken prose ready for text-to-speech (1 to 3 short sentences, no markdown tables, no bullet lists, no code blocks).`;

  const trimmedHistory = params.messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-14)
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, 1200),
    }))
    .filter((m) => m.content.length > 0);

  if (trimmedHistory.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'No conversation messages supplied.',
      attempted,
    };
  }

  const outboundMessages = [{ role: 'system', content: fullSystem }, ...trimmedHistory];
  let lastError = 'No configured LLM provider could answer right now.';

  const meta = LLM_PROVIDER_REGISTRY.openrouter;
  const apiKey = getOpenRouterKey();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: 'OPENROUTER_API_KEY is not configured on the server.',
      attempted,
    };
  }

  for (const slot of chain) {
    if (isModelTripped(slot)) {
      attempted.push(`${slot.model} (paused)`);
      continue;
    }

    const endpoint = `${meta.baseUrl}/chat/completions`;
    const attemptOnce = async (includeThinkingKwarg: boolean): Promise<{ ok: true; text: string } | { ok: false; status: number; detail: string }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
      try {
        const payload: Record<string, unknown> = {
          model: slot.model,
          messages: outboundMessages,
          stream: false,
          temperature: 0.3,
          max_tokens: 600,
        };
        if (includeThinkingKwarg) {
          payload.chat_template_kwargs = { enable_thinking: Boolean(params.enableThinking) };
        }
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          return { ok: false, status: res.status, detail: detail.slice(0, 200) };
        }
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const raw = json.choices?.[0]?.message?.content || '';
        const cleaned = stripThinkingAndMarkdown(raw);
        if (!cleaned) {
          return { ok: false, status: 502, detail: 'Empty model reply' };
        }
        return { ok: true, text: cleaned };
      } catch (err) {
        const msg = err instanceof Error && err.name === 'AbortError' ? 'TTFT timeout' : 'Network error';
        return { ok: false, status: 504, detail: msg };
      } finally {
        clearTimeout(timer);
      }
    };

    attempted.push(`${slot.provider}/${slot.model}`);
    let result = await attemptOnce(true);

    // Auto-compatibility retry: strip chat_template_kwargs if provider returns 400/422
    if (!result.ok && (result.status === 400 || result.status === 422)) {
      result = await attemptOnce(false);
    }

    if (result.ok) {
      return {
        ok: true,
        reply: result.text,
        provider: slot.provider,
        model: slot.model,
        latencyMs: Date.now() - startAll,
        attempted,
      };
    }

    lastError = `${slot.provider}/${slot.model} HTTP ${result.status}: ${result.detail}`;
    if (result.status === 429) {
      tripModel(slot, CIRCUIT_RATE_LIMIT_MS);
    } else if (result.status === 400 || result.status === 404) {
      tripModel(slot, CIRCUIT_DEAD_MS);
    }
  }

  return {
    ok: false,
    status: 502,
    error: lastError,
    attempted,
  };
}
