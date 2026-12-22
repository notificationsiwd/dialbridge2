import type { LlmModelSlot, LlmProviderId } from './types';

export interface FishVoiceOption {
  name: string;
  gender: 'Female' | 'Male';
  referenceId: string;
  style: string;
}

export const FISH_STT_MODELS = [
  { id: 'fish-audio/transcribe-2-pro:free', label: 'Fish Transcribe 2 Pro (Free · Primary)' },
  { id: 'fish-audio/transcribe-1-pro:free', label: 'Fish Transcribe 1 Pro (Free · Fallback)' },
  { id: 'fish-audio/transcribe-2-pro', label: 'Fish Transcribe 2 Pro (Paid · Higher limits)' },
] as const;

export const FISH_TTS_MODELS = [
  { id: 'fish-audio/s3-pro:free', label: 'Fish Audio S3 Pro (Free · Primary)' },
  { id: 'fish-audio/s2.1-pro-free:free', label: 'Fish Audio S2.1 Pro (Free · Fallback)' },
] as const;

export const FISH_VOICES: FishVoiceOption[] = [
  {
    name: 'Hannah',
    gender: 'Female',
    referenceId: '9a9cf47702da476aa4629e2506d4a857',
    style: 'Expressive, sweet & natural (Default Female)',
  },
  {
    name: 'Adrian',
    gender: 'Male',
    referenceId: 'bf322df2096a46f18c579d0baa36f41d',
    style: 'Confident, clear & engaging (Default Male)',
  },
  {
    name: 'Sarah',
    gender: 'Female',
    referenceId: '933563129e564b19a115bedd57b7406a',
    style: 'Warm, articulate & friendly',
  },
  {
    name: 'Ethan',
    gender: 'Male',
    referenceId: '536d3a5e000945adb7038665781a4aca',
    style: 'Calm, steady & professional',
  },
  {
    name: 'Laura',
    gender: 'Female',
    referenceId: 'e3cd384158934cc9a01029cd7d278634',
    style: 'Bright, crisp & conversational',
  },
  {
    name: 'Jordan',
    gender: 'Male',
    referenceId: '79d0bd3e4e5444b18f7b6d89b5927bf1',
    style: 'Energetic, persuasive & sharp',
  },
  {
    name: 'Selene',
    gender: 'Female',
    referenceId: 'b347db033a6549378b48d00acb0d06cd',
    style: 'Soft, young & soothing',
  },
];

export const FISH_EMOTION_TAGS = [
  '[softly]',
  '[cheerful]',
  '[thoughtful]',
  '[warmly]',
  '[curious]',
  '[excited]',
  '[gentle]',
  '[laughing]',
  '[whispering]',
] as const;

export const DEFAULT_FISH_VOICE_ID = FISH_VOICES[0].referenceId;
export const DEFAULT_FISH_STT_MODEL = FISH_STT_MODELS[0].id;
export const DEFAULT_FISH_TTS_MODEL = FISH_TTS_MODELS[0].id;

export interface LlmProviderMeta {
  id: LlmProviderId;
  label: string;
  baseUrl: string;
  envVar: string;
  models: Array<{ id: string; label: string }>;
}

export const OPENROUTER_MODELS = [
  { id: 'openrouter/free', label: 'openrouter/free (Auto Free Router)' },
  { id: 'nvidia/nemotron-3.5-lightning:free', label: 'nvidia/nemotron-3.5-lightning:free (Fast voice)' },
  { id: 'google/gemma-4-31b-it:free', label: 'google/gemma-4-31b-it:free' },
  { id: 'google/gemma-4-26b-a4b-it:free', label: 'google/gemma-4-26b-a4b-it:free' },
  { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'nvidia/nemotron-3.5-super-vl:free' },
  { id: 'z-ai/glm-5.3:free', label: 'z-ai/glm-5.3:free' },
  { id: 'meta-llama/llama-3.1-8b-instruct', label: 'meta-llama/llama-3.1-8b-instruct (Fast Paid)' },
  { id: 'meta-llama/llama-3.3-70b-instruct', label: 'meta-llama/llama-3.3-70b-instruct (Paid)' },
  { id: 'qwen/qwen3-32b', label: 'qwen/qwen3-32b (Paid)' },
  { id: 'anthropic/claude-sonnet-4', label: 'anthropic/claude-sonnet-4 (Paid)' },
  { id: 'openai/gpt-4.1', label: 'openai/gpt-4.1 (Paid)' },
  { id: 'deepseek/deepseek-r1', label: 'deepseek/deepseek-r1 (Paid)' },
  { id: 'upstage/solar-mini-4.5', label: 'upstage/solar-mini-4.5 (Paid)' },
] as const;

export const LLM_PROVIDER_REGISTRY: Record<LlmProviderId, LlmProviderMeta> = {
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    envVar: 'OPENROUTER_API_KEY',
    models: [...OPENROUTER_MODELS],
  },
};

export const RECOMMENDED_LLM_CHAIN: LlmModelSlot[] = [
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free' },
  { provider: 'openrouter', model: 'openrouter/free' },
  { provider: 'openrouter', model: 'google/gemma-4-26b-a4b-it:free' },
  { provider: 'openrouter', model: 'google/gemma-4-31b-it:free' },
];

export const DEFAULT_VOICE_SYSTEM_PROMPT =
  'You are a warm, concise, human-like phone assistant calling on behalf of our business. Speak naturally in short 1-2 sentence replies suited for a live phone call. Never use markdown tables, bullet lists, or code blocks. If the caller speaks Hindi or Hinglish, reply naturally in the same style. You may occasionally add one Fish Audio delivery tag at the start such as [softly], [warmly], [thoughtful], or [curious].';

export function cleanSttTranscript(raw: string): string {
  return raw
    .replace(/<\|speaker:\d+\|>/g, '')
    .replace(/\[(?:noise|silence|music|laughter|cough)\]/gi, '')
    .replace(/\((?:applause|clicking|music|coughing|breathing|sigh|static)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countSpokenWords(text: string): number {
  const cleaned = text.replace(/[^\p{L}\p{N}\s']/gu, ' ').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function isValidVoiceTurn(text: string, minWords = 3): boolean {
  const cleaned = cleanSttTranscript(text);
  if (!cleaned) return false;
  return countSpokenWords(cleaned) >= minWords;
}

function phoneticNormalize(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/th/g, 'ch')
    .replace(/t/g, 'ch')
    .replace(/ph/g, 'f')
    .replace(/aa/g, 'a');
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function correctSttNames(transcript: string, vocabulary: string[]): string {
  const names = vocabulary
    .map((n) => n.trim())
    .filter((n) => n.length >= 3 && /^[A-Za-z][A-Za-z'-]*$/.test(n));
  if (names.length === 0) return transcript;

  const normalizedVocab = names.map((name) => ({
    original: name,
    lower: name.toLowerCase(),
    phonetic: phoneticNormalize(name),
  }));

  return transcript.replace(/\b[A-Za-z][A-Za-z'-]{2,}\b/g, (token) => {
    const isCapitalized = token[0] === token[0].toUpperCase();
    const tokenLower = token.toLowerCase();
    const tokenPhon = phoneticNormalize(token);
    if (!tokenPhon) return token;

    let best: { original: string; score: number } | null = null;
    for (const entry of normalizedVocab) {
      if (entry.lower === tokenLower) return entry.original;
      const maxLen = Math.max(entry.lower.length, tokenLower.length);
      const rawDist = levenshteinDistance(tokenLower, entry.lower);
      const phonDist = levenshteinDistance(tokenPhon, entry.phonetic);
      const bestDist = Math.min(rawDist, phonDist);
      const allowedDist = isCapitalized
        ? maxLen <= 5
          ? 2
          : Math.min(3, Math.floor(maxLen * 0.4))
        : 1;
      if (bestDist <= allowedDist && (!best || bestDist < best.score)) {
        best = { original: entry.original, score: bestDist };
      }
    }
    return best ? best.original : token;
  });
}

export function isValidReferenceId(value: string): boolean {
  return /^[a-f0-9]{32}$/i.test(value.trim());
}
