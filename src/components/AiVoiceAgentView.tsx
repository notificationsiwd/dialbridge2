import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PhoneCall,
  PhoneOff,
  Mic,
  MicOff,
  Volume2,
  Download,
  Trash2,
  Sparkles,
  Square,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  ActiveCall,
  AiCallJobPayload,
  AiCallRecord,
  AiProviderStatus,
  AiTranscriptTurn,
  AudioRoute,
  CommandPayload,
  LlmModelSlot,
} from '../shared/types';
import {
  cleanSttTranscript,
  DEFAULT_FISH_STT_MODEL,
  DEFAULT_FISH_TTS_MODEL,
  DEFAULT_FISH_VOICE_ID,
  DEFAULT_VOICE_SYSTEM_PROMPT,
  FISH_EMOTION_TAGS,
  FISH_STT_MODELS,
  FISH_TTS_MODELS,
  FISH_VOICES,
  isValidVoiceTurn,
  LLM_PROVIDER_REGISTRY,
  RECOMMENDED_LLM_CHAIN,
} from '../shared/voiceCatalog';

interface AiVoiceAgentViewProps {
  roomId: string;
  sessionToken: string;
  activeCall: ActiveCall | null;
  deviceConnected: boolean;
  records: AiCallRecord[];
  onSendCommand: (command: CommandPayload) => void;
  incomingJob: AiCallJobPayload | null;
  onJobConsumed: () => void;
}

type AgentPhase = 'idle' | 'dialing' | 'listening' | 'transcribing' | 'thinking' | 'speaking';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode audio.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read audio buffer.'));
    reader.readAsDataURL(blob);
  });
}

export function AiVoiceAgentView({
  roomId,
  sessionToken,
  activeCall,
  deviceConnected,
  records,
  onSendCommand,
  incomingJob,
  onJobConsumed,
}: AiVoiceAgentViewProps) {
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [contactName, setContactName] = useState('');
  const [simSlot, setSimSlot] = useState<1 | 2>(1);
  const [phoneRoute, setPhoneRoute] = useState<AudioRoute>('wired');
  const [maxDurationSec, setMaxDurationSec] = useState(180);

  const [sttModel, setSttModel] = useState<string>(DEFAULT_FISH_STT_MODEL);
  const [ttsModel, setTtsModel] = useState<string>(DEFAULT_FISH_TTS_MODEL);
  const [voiceId, setVoiceId] = useState<string>(DEFAULT_FISH_VOICE_ID);
  const [language, setLanguage] = useState<'auto' | 'en' | 'hi'>('auto');
  const [greeting, setGreeting] = useState(
    '[warmly] Hello! Thanks for picking up. How can I help you today?'
  );
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_VOICE_SYSTEM_PROMPT);
  const [vocabText, setVocabText] = useState('Charu, Hirak, Priya, Rahul');
  const [llmChain, setLlmChain] = useState<LlmModelSlot[]>(RECOMMENDED_LLM_CHAIN);
  const [enableThinking, setEnableThinking] = useState(false);

  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [selectedOutputId, setSelectedOutputId] = useState('');

  const [sessionActive, setSessionActive] = useState(false);
  const [sessionMode, setSessionMode] = useState<'phone' | 'local'>('phone');
  const [phase, setPhase] = useState<AgentPhase>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState<AiTranscriptTurn[]>([]);
  const [statusNote, setStatusNote] = useState('');
  const [error, setError] = useState('');
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState(false);

  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadIntervalRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const speechActiveRef = useRef(false);
  const silenceSinceRef = useRef<number | null>(null);
  const processingRef = useRef(false);
  const sessionActiveRef = useRef(false);
  const sessionModeRef = useRef<'phone' | 'local'>('phone');
  const phaseRef = useRef<AgentPhase>('idle');
  const speakingRef = useRef(false);
  const callStartedAtRef = useRef<number>(0);
  const callSourceRef = useRef<'web' | 'api'>('web');
  const callTargetRef = useRef<{ number: string; contactName: string; simSlot: 1 | 2 }>({
    number: '',
    contactName: '',
    simSlot: 1,
  });
  const callConfigRef = useRef({
    systemPrompt: DEFAULT_VOICE_SYSTEM_PROMPT,
    greeting: '',
    voiceId: DEFAULT_FISH_VOICE_ID,
    sttModel: DEFAULT_FISH_STT_MODEL as string,
    ttsModel: DEFAULT_FISH_TTS_MODEL as string,
    language: 'auto' as 'auto' | 'en' | 'hi',
    vocabulary: [] as string[],
    llmChain: RECOMMENDED_LLM_CHAIN,
  });
  const transcriptRef = useRef<AiTranscriptTurn[]>([]);
  const maxCallTimerRef = useRef<number | null>(null);
  const sawNonIdleRef = useRef(false);
  const greetedRef = useRef(false);
  const callAnsweredRef = useRef(false);

  sessionActiveRef.current = sessionActive;
  sessionModeRef.current = sessionMode;
  phaseRef.current = phase;
  transcriptRef.current = liveTranscript;

  const parseVocab = useCallback(
    (raw: string) =>
      raw
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2)
        .slice(0, 60),
    []
  );

  const loadStatusAndDevices = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/status', {
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as { providers: AiProviderStatus };
        setProviderStatus(data.providers);
      }
    } catch {
      // Quietly ignore
    }

    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      setInputs(list.filter((d) => d.kind === 'audioinput'));
      setOutputs(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Quietly ignore
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadStatusAndDevices();
  }, [loadStatusAndDevices]);

  const stopAudioPlayback = useCallback(() => {
    const el = audioPlayerRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    if (currentAudioUrlRef.current) {
      URL.revokeObjectURL(currentAudioUrlRef.current);
      currentAudioUrlRef.current = null;
    }
    speakingRef.current = false;
  }, []);

  const stopMicCapture = useCallback(() => {
    if (vadIntervalRef.current !== null) {
      window.clearInterval(vadIntervalRef.current);
      vadIntervalRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    recorderRef.current = null;
    recordedChunksRef.current = [];
    speechActiveRef.current = false;
    silenceSinceRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const saveTranscriptRecord = useCallback(
    async (status: 'completed' | 'no_answer' | 'failed') => {
      const target = callTargetRef.current;
      if (!target.number) return;
      const now = Date.now();
      const durationSec =
        callStartedAtRef.current > 0
          ? Math.max(0, Math.round((now - callStartedAtRef.current) / 1000))
          : 0;
      const cfg = callConfigRef.current;
      const turns = transcriptRef.current;
      const summary =
        turns.length > 0
          ? `${turns.filter((t) => t.role === 'user').length} caller turn(s), ${turns.filter((t) => t.role === 'assistant').length} AI reply(s)`
          : status === 'no_answer'
            ? 'No answer'
            : 'No spoken turns captured';

      try {
        await fetch(`/api/rooms/${encodeURIComponent(roomId)}/records/ai`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
            'X-Requested-With': 'DialBridge',
          },
          body: JSON.stringify({
            number: target.number,
            contactName: target.contactName,
            simSlot: target.simSlot,
            source: callSourceRef.current,
            status,
            startedAt: callStartedAtRef.current || now,
            endedAt: now,
            durationSec,
            voiceId: cfg.voiceId,
            sttModel: cfg.sttModel,
            ttsModel: cfg.ttsModel,
            language: cfg.language,
            systemPrompt: cfg.systemPrompt,
            summary,
            transcript: turns,
          }),
        });
      } catch {
        // Ignore network error quietly
      }
    },
    [roomId, sessionToken]
  );

  const speakWithFishAudio = useCallback(
    async (text: string, overrideVoiceId?: string, overrideTtsModel?: string) => {
      const cfg = callConfigRef.current;
      const res = await fetch('/api/ai/tts', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({
          text,
          voiceId: overrideVoiceId || cfg.voiceId,
          model: overrideTtsModel || cfg.ttsModel,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `TTS failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      stopAudioPlayback();
      const url = URL.createObjectURL(blob);
      currentAudioUrlRef.current = url;
      const el = audioPlayerRef.current;
      if (!el) return;
      if (selectedOutputId && typeof el.setSinkId === 'function') {
        try {
          await el.setSinkId(selectedOutputId);
        } catch {
          // Ignore if sink unavailable
        }
      }
      el.src = url;
      el.muted = false;
      el.volume = 1;
      speakingRef.current = true;
      setPhase('speaking');
      await new Promise<void>((resolve, reject) => {
        el.onended = () => {
          speakingRef.current = false;
          if (sessionActiveRef.current) setPhase('listening');
          resolve();
        };
        el.onerror = () => {
          speakingRef.current = false;
          reject(new Error('Audio output playback failed.'));
        };
        void el.play().catch((err) => {
          speakingRef.current = false;
          reject(err);
        });
      });
    },
    [selectedOutputId, sessionToken, stopAudioPlayback]
  );

  const endSession = useCallback(
    async (hangupPhone: boolean, recordStatus?: 'completed' | 'no_answer' | 'failed') => {
      if (maxCallTimerRef.current !== null) {
        window.clearTimeout(maxCallTimerRef.current);
        maxCallTimerRef.current = null;
      }
      stopMicCapture();
      stopAudioPlayback();
      const shouldSave = sessionActiveRef.current && (sessionModeRef.current === 'phone' || transcriptRef.current.length > 0);
      setSessionActive(false);
      setPhase('idle');
      if (hangupPhone && sessionModeRef.current === 'phone') {
        onSendCommand({ type: 'END_CALL' });
      }
      if (shouldSave) {
        await saveTranscriptRecord(recordStatus || (callAnsweredRef.current || sessionModeRef.current === 'local' ? 'completed' : 'no_answer'));
      }
      setStatusNote(recordStatus === 'no_answer' ? 'No answer — logged.' : 'Session ended and transcript saved.');
    },
    [onSendCommand, saveTranscriptRecord, stopAudioPlayback, stopMicCapture]
  );

  useEffect(() => {
    return () => {
      if (maxCallTimerRef.current !== null) window.clearTimeout(maxCallTimerRef.current);
      stopMicCapture();
      stopAudioPlayback();
    };
  }, [stopAudioPlayback, stopMicCapture]);

  const handleCompletedUtterance = useCallback(
    async (blob: Blob) => {
      if (!sessionActiveRef.current || processingRef.current) return;
      if (blob.size < 2000) return;

      const wasSpeaking = speakingRef.current;
      processingRef.current = true;
      if (!wasSpeaking) {
        setPhase('transcribing');
        setStatusNote('Transcribing with Fish Audio STT...');
      }

      try {
        const audioBase64 = await blobToBase64(blob);
        const cfg = callConfigRef.current;
        const sttRes = await fetch('/api/ai/stt', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
            'X-Requested-With': 'DialBridge',
          },
          body: JSON.stringify({
            audioBase64,
            mimeType: blob.type || 'audio/webm',
            model: cfg.sttModel,
            language: cfg.language,
            vocabulary: cfg.vocabulary,
          }),
        });

        if (!sttRes.ok) {
          const errData = (await sttRes.json().catch(() => ({}))) as { error?: string };
          setError(errData.error || 'Fish Audio STT request failed.');
          setPhase('listening');
          return;
        }

        const sttData = (await sttRes.json()) as { text: string; rawText: string; latencyMs: number };
        const cleaned = cleanSttTranscript(sttData.text);

        // Enforce 3-word barge-in / noise gate from specification
        if (!isValidVoiceTurn(cleaned, 3)) {
          if (!wasSpeaking && sessionActiveRef.current) {
            setPhase('listening');
            setStatusNote('Listening (waiting for at least 3 spoken words)...');
          }
          return;
        }

        // Caller spoke >= 3 valid words: interrupt active AI playback (barge-in)
        if (wasSpeaking) {
          stopAudioPlayback();
        }

        const userTurn: AiTranscriptTurn = {
          role: 'user',
          text: cleaned,
          rawStt: sttData.rawText !== cleaned ? sttData.rawText : undefined,
          latencyMs: sttData.latencyMs,
          timestamp: Date.now(),
        };
        const nextHistory = [...transcriptRef.current, userTurn];
        setLiveTranscript(nextHistory);

        setPhase('thinking');
        setStatusNote('Thinking via LLM failover chain...');

        const chatRes = await fetch('/api/ai/chat', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
            'X-Requested-With': 'DialBridge',
          },
          body: JSON.stringify({
            systemPrompt: cfg.systemPrompt,
            messages: nextHistory
              .filter((t) => t.role === 'user' || t.role === 'assistant')
              .map((t) => ({ role: t.role, content: t.text })),
            chain: cfg.llmChain,
            enableThinking,
            vocabulary: cfg.vocabulary,
          }),
        });

        if (!chatRes.ok) {
          const errData = (await chatRes.json().catch(() => ({}))) as { error?: string };
          setError(errData.error || 'LLM reply failed.');
          setPhase('listening');
          return;
        }

        const chatData = (await chatRes.json()) as {
          reply: string;
          provider: string;
          model: string;
          latencyMs: number;
        };

        const aiTurn: AiTranscriptTurn = {
          role: 'assistant',
          text: chatData.reply,
          provider: chatData.provider,
          model: chatData.model,
          latencyMs: chatData.latencyMs,
          timestamp: Date.now(),
        };
        setLiveTranscript((prev) => [...prev, aiTurn]);

        if (!sessionActiveRef.current) return;
        setStatusNote(`Speaking via Fish Audio (${chatData.provider})...`);
        await speakWithFishAudio(chatData.reply);
        if (sessionActiveRef.current) {
          setStatusNote('Listening for caller...');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Voice AI turn failed.');
        if (sessionActiveRef.current) setPhase('listening');
      } finally {
        processingRef.current = false;
      }
    },
    [enableThinking, sessionToken, speakWithFishAudio, stopAudioPlayback]
  );

  const startVadListening = useCallback(async () => {
    stopMicCapture();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: selectedInputId ? { exact: selectedInputId } : undefined,
        echoCancellation: sessionModeRef.current === 'local',
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    streamRef.current = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
        ? 'audio/ogg;codecs=opus'
        : '';

    const startChunkRecorder = () => {
      if (!streamRef.current || !sessionActiveRef.current) return;
      recordedChunksRef.current = [];
      const rec = mimeCandidate
        ? new MediaRecorder(streamRef.current, { mimeType: mimeCandidate })
        : new MediaRecorder(streamRef.current);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: rec.mimeType || 'audio/webm',
        });
        recordedChunksRef.current = [];
        void handleCompletedUtterance(blob);
      };
      recorderRef.current = rec;
      rec.start();
    };

    vadIntervalRef.current = window.setInterval(() => {
      if (!sessionActiveRef.current) return;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      setMicLevel(Math.min(1, rms * 8));

      const threshold = speakingRef.current ? 0.065 : 0.025;
      const now = Date.now();

      if (rms > threshold) {
        silenceSinceRef.current = null;
        if (!speechActiveRef.current && !processingRef.current) {
          speechActiveRef.current = true;
          startChunkRecorder();
        }
      } else if (speechActiveRef.current) {
        if (silenceSinceRef.current === null) {
          silenceSinceRef.current = now;
        } else if (now - silenceSinceRef.current > 950) {
          speechActiveRef.current = false;
          silenceSinceRef.current = null;
          if (recorderRef.current && recorderRef.current.state === 'recording') {
            try {
              recorderRef.current.stop();
            } catch {
              // Ignore
            }
          }
        }
      }
    }, 60);
  }, [handleCompletedUtterance, selectedInputId, stopMicCapture]);

  const startAiSession = useCallback(
    async (
      mode: 'phone' | 'local',
      overrideJob?: AiCallJobPayload
    ) => {
      setError('');
      if (mode === 'phone' && !deviceConnected) {
        setError('Connect your Android phone (or Phone Tester) before placing a 1-to-1 AI call.');
        return;
      }
      const targetNumber = (overrideJob?.number || phoneNumber).trim();
      if (mode === 'phone' && !targetNumber) {
        setError('Enter a phone number to call.');
        return;
      }
      if (providerStatus && !providerStatus.openrouter) {
        setError('Set OPENROUTER_API_KEY in server environment secrets before running Fish Audio AI calls.');
        return;
      }

      callSourceRef.current = overrideJob ? 'api' : 'web';
      callTargetRef.current = {
        number: mode === 'phone' ? targetNumber : 'Local Mic Test',
        contactName: (overrideJob?.contactName ?? contactName).trim(),
        simSlot: overrideJob?.simSlot ?? simSlot,
      };
      callConfigRef.current = {
        systemPrompt: overrideJob?.systemPrompt || systemPrompt,
        greeting: overrideJob?.greeting ?? greeting,
        voiceId: overrideJob?.voiceId || voiceId,
        sttModel: overrideJob?.sttModel || sttModel,
        ttsModel: overrideJob?.ttsModel || ttsModel,
        language: overrideJob?.language || language,
        vocabulary: overrideJob?.vocabulary?.length ? overrideJob.vocabulary : parseVocab(vocabText),
        llmChain: overrideJob?.llmChain?.length ? overrideJob.llmChain : llmChain,
      };

      setLiveTranscript([]);
      transcriptRef.current = [];
      sawNonIdleRef.current = false;
      greetedRef.current = false;
      callAnsweredRef.current = false;
      callStartedAtRef.current = Date.now();
      sessionModeRef.current = mode;
      setSessionMode(mode);
      sessionActiveRef.current = true;
      setSessionActive(true);

      // Unlock audio element synchronously inside user click
      const el = audioPlayerRef.current;
      if (el && !overrideJob) {
        el.muted = true;
        void el.play().then(() => { el.pause(); el.muted = false; }).catch(() => { el.muted = false; });
      }

      const maxSec = overrideJob?.maxDurationSec || maxDurationSec;
      maxCallTimerRef.current = window.setTimeout(() => {
        if (sessionActiveRef.current) {
          void endSession(mode === 'phone', 'completed');
        }
      }, Math.max(30, maxSec) * 1000);

      if (mode === 'local') {
        try {
          await startVadListening();
          setPhase('listening');
          if (callConfigRef.current.greeting.trim()) {
            const gText = callConfigRef.current.greeting.trim();
            setLiveTranscript([{ role: 'assistant', text: gText, timestamp: Date.now() }]);
            await speakWithFishAudio(gText);
          }
          setStatusNote('Listening on your mic — speak at least 3 words to chat.');
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not open microphone.');
          void endSession(false, 'failed');
        }
      } else {
        setPhase('dialing');
        setStatusNote(`Dialing ${targetNumber} on SIM ${callTargetRef.current.simSlot}...`);
        onSendCommand({
          type: 'PLACE_CALL',
          number: targetNumber,
          contactName: callTargetRef.current.contactName,
          simSlot: callTargetRef.current.simSlot,
        });
      }
    },
    [
      contactName,
      deviceConnected,
      endSession,
      greeting,
      language,
      llmChain,
      maxDurationSec,
      onSendCommand,
      parseVocab,
      phoneNumber,
      providerStatus,
      simSlot,
      speakWithFishAudio,
      startVadListening,
      sttModel,
      systemPrompt,
      ttsModel,
      vocabText,
      voiceId,
    ]
  );

  // Trigger AI call automatically when pushed from third-party API
  useEffect(() => {
    if (!incomingJob) return;
    onJobConsumed();
    void startAiSession('phone', incomingJob);
  }, [incomingJob, onJobConsumed, startAiSession]);

  // Synchronize live AI voice loop with real Android call state
  useEffect(() => {
    if (!sessionActive || sessionMode !== 'phone') return;
    if (activeCall && activeCall.state !== 'IDLE') {
      sawNonIdleRef.current = true;
    }

    if (activeCall?.state === 'ACTIVE' && !greetedRef.current) {
      greetedRef.current = true;
      callAnsweredRef.current = true;
      callStartedAtRef.current = Date.now();
      onSendCommand({ type: 'SET_AUDIO_ROUTE', audioRoute: phoneRoute });

      void (async () => {
        try {
          await startVadListening();
          setPhase('listening');
          const gText = callConfigRef.current.greeting.trim();
          if (gText) {
            setLiveTranscript([{ role: 'assistant', text: gText, timestamp: Date.now() }]);
            setStatusNote('Call answered — speaking greeting via Fish Audio...');
            await speakWithFishAudio(gText);
          }
          if (sessionActiveRef.current) {
            setStatusNote('Live 2-way AI active — listening for caller...');
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not open audio input line.');
        }
      })();
      return;
    }

    if ((!activeCall || activeCall.state === 'IDLE') && sawNonIdleRef.current) {
      void endSession(false, callAnsweredRef.current ? 'completed' : 'no_answer');
    }
  }, [activeCall, endSession, onSendCommand, phoneRoute, sessionActive, sessionMode, speakWithFishAudio, startVadListening]);

  const handlePreviewVoice = async () => {
    setError('');
    setPreviewingVoice(true);
    try {
      await speakWithFishAudio(
        greeting.trim() || '[warmly] Hello! I am ready whenever you are.',
        voiceId,
        ttsModel
      );
      setPhase('idle');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice preview failed.');
    } finally {
      setPreviewingVoice(false);
    }
  };

  const handleExportRecords = () => {
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dialbridge-ai-transcripts-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleClearRecords = async () => {
    await fetch(`/api/rooms/${encodeURIComponent(roomId)}/records/ai`, {
      method: 'DELETE',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-Requested-With': 'DialBridge',
      },
    }).catch(() => {});
  };

  const updateChainSlot = (index: number, model: string) => {
    setLlmChain((prev) =>
      prev.map((slot, i) => (i === index ? { provider: 'openrouter', model } : slot))
    );
  };

  const selectedVoice = FISH_VOICES.find((v) => v.referenceId === voiceId) || FISH_VOICES[0];

  return (
    <div className="space-y-6">
      <audio ref={audioPlayerRef} preload="auto" className="hidden" />

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Server Provider Key Availability Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <Sparkles className="h-4 w-4 text-emerald-700" />
          <span>OpenRouter (Fish Audio STT + TTS + All LLM Models)</span>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
          <span
            className={`h-2 w-2 rounded-full ${
              providerStatus?.openrouter ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          />
          <span>
            {providerStatus?.openrouter
              ? 'OPENROUTER_API_KEY configured'
              : 'OPENROUTER_API_KEY missing in server secrets'}
          </span>
        </span>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Call Controls & Fish Audio / LLM Settings */}
        <div className="xl:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Direct 1-to-1 AI Voice Call
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-600">Phone number</span>
                <input
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+919876543210"
                  className="mt-1 w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-600">Caller name (optional)</span>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Charu"
                  className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-xs text-slate-600">SIM slot</span>
                <select
                  value={simSlot}
                  onChange={(e) => setSimSlot(e.target.value === '2' ? 2 : 1)}
                  className="mt-1 w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value={1}>SIM 1</option>
                  <option value={2}>SIM 2</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-slate-600">Language</span>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'auto' | 'en' | 'hi')}
                  className="mt-1 w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="auto">Auto / Hinglish</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-slate-600">Max duration</span>
                <input
                  type="number"
                  min={30}
                  max={900}
                  value={maxDurationSec}
                  onChange={(e) => setMaxDurationSec(Math.max(30, Math.min(900, Number(e.target.value) || 180)))}
                  className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-600">Caller audio input (blue cable #2)</span>
                <select
                  value={selectedInputId}
                  onChange={(e) => setSelectedInputId(e.target.value)}
                  className="mt-1 w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="">System default mic</option>
                  {inputs.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Audio input ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-slate-600">AI voice output (green cable #1)</span>
                <select
                  value={selectedOutputId}
                  onChange={(e) => setSelectedOutputId(e.target.value)}
                  className="mt-1 w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="">System default output</option>
                  {outputs.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Audio output ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {!sessionActive ? (
                <>
                  <button
                    type="button"
                    onClick={() => void startAiSession('phone')}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors"
                  >
                    <PhoneCall className="h-3.5 w-3.5" />
                    <span>Call with AI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startAiSession('local')}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>Test on Mic</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void endSession(sessionMode === 'phone', 'completed')}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  <span>{sessionMode === 'phone' ? 'Hang Up & Save Transcript' : 'Stop Mic Test'}</span>
                </button>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Fish Audio Voice &amp; Prompt</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-600">Voice (bilingual EN + HI)</span>
                <select
                  value={voiceId}
                  onChange={(e) => setVoiceId(e.target.value)}
                  className="mt-1 w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {FISH_VOICES.map((v) => (
                    <option key={v.referenceId} value={v.referenceId}>
                      {v.name} ({v.gender})
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] text-slate-500">{selectedVoice.style}</span>
              </label>

              <div className="flex flex-col justify-between">
                <label className="block">
                  <span className="text-xs text-slate-600">Phone audio route</span>
                  <select
                    value={phoneRoute}
                    onChange={(e) => setPhoneRoute(e.target.value as AudioRoute)}
                    className="mt-1 w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <option value="wired">3.5mm TRRS Cable</option>
                    <option value="bluetooth">Bluetooth HFP</option>
                    <option value="speaker">Phone Speaker</option>
                    <option value="earpiece">Earpiece</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={previewingVoice || sessionActive}
                  onClick={() => void handlePreviewVoice()}
                  className="mt-2 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-50"
                >
                  {previewingVoice ? <Square className="h-3 w-3" /> : <Volume2 className="h-3.5 w-3.5" />}
                  <span>{previewingVoice ? 'Speaking...' : 'Preview Voice'}</span>
                </button>
              </div>
            </div>

            <label className="block">
              <span className="text-xs text-slate-600">Opening greeting</span>
              <input
                type="text"
                value={greeting}
                onChange={(e) => setGreeting(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {FISH_EMOTION_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setGreeting((prev) => `${tag} ${prev.replace(/^\[[a-z]+\]\s*/i, '')}`)}
                    className="px-1.5 py-0.5 text-[10px] font-mono text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </label>

            <label className="block">
              <span className="text-xs text-slate-600">AI persona &amp; call instructions</span>
              <textarea
                rows={4}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg"
            >
              <span>Advanced: STT/TTS Models, Name Vocabulary &amp; 4-Model LLM Chain</span>
              {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showAdvanced && (
              <div className="space-y-4 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-xs text-slate-600">Fish Audio STT model</span>
                    <select
                      value={sttModel}
                      onChange={(e) => setSttModel(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      {FISH_STT_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs text-slate-600">Fish Audio TTS model</span>
                    <select
                      value={ttsModel}
                      onChange={(e) => setTtsModel(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      {FISH_TTS_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block">
                  <span className="text-xs text-slate-600">Phonetic name correction list (comma-separated)</span>
                  <input
                    type="text"
                    value={vocabText}
                    onChange={(e) => setVocabText(e.target.value)}
                    placeholder="Charu, Hirak, Priya, Rahul"
                    className="mt-1 w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </label>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-700">
                    OpenRouter LLM Failover Chain (Primary → Fallback 3)
                  </p>
                  {llmChain.map((slot, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <span className="col-span-2 text-[11px] font-medium text-slate-500">
                        {idx === 0 ? 'Primary' : `FB ${idx}`}
                      </span>
                      <select
                        value={slot.model}
                        onChange={(e) => updateChainSlot(idx, e.target.value)}
                        className="col-span-10 px-2.5 py-1.5 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded"
                      >
                        {LLM_PROVIDER_REGISTRY.openrouter.models.map((m) => (
                          <option key={m.id} value={m.id}>{m.label}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableThinking}
                    onChange={(e) => setEnableThinking(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Enable model thinking (off recommended for fast live calls)</span>
                </label>
              </div>
            )}
          </section>
        </div>

        {/* Right: Live Call Transcript & Saved AI Call Records */}
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Live Conversation Transcript
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {statusNote || '3-word barge-in gate active — clicks and breathing will not interrupt the AI.'}
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-medium shrink-0">
                {sessionActive ? (
                  <Mic className="h-4 w-4 text-emerald-700" />
                ) : (
                  <MicOff className="h-4 w-4 text-slate-400" />
                )}
                <span className="uppercase tracking-wide text-[11px] text-slate-700">
                  {phase}
                </span>
              </div>
            </div>

            {sessionActive && (
              <div className="px-6 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-3">
                <span className="text-[11px] text-slate-500 shrink-0">Input level</span>
                <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-75"
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="p-6 min-h-[220px] max-h-[380px] overflow-y-auto space-y-3">
              {liveTranscript.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-12">
                  Click <strong>Call with AI</strong> for a real 1-to-1 SIM call, or <strong>Test on Mic</strong> to talk with Fish Audio directly on your Mac.
                </p>
              ) : (
                liveTranscript.map((turn, i) => (
                  <div
                    key={`${turn.timestamp}-${i}`}
                    className={`p-3 rounded-lg border text-xs ${
                      turn.role === 'assistant'
                        ? 'bg-slate-900 text-white border-slate-900 ml-6'
                        : 'bg-slate-50 text-slate-900 border-slate-200 mr-6'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] opacity-75 mb-1">
                      <span className="font-semibold uppercase">
                        {turn.role === 'assistant' ? `${selectedVoice.name} (AI)` : 'Caller'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {turn.model ? `${turn.provider}/${turn.model}` : ''}
                        {turn.latencyMs ? ` · ${turn.latencyMs}ms` : ''}
                      </span>
                    </div>
                    <p className="leading-relaxed">{turn.text}</p>
                    {turn.rawStt && (
                      <p className="mt-1 text-[10px] opacity-60">
                        Corrected from STT: &quot;{turn.rawStt}&quot;
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Recorded 1-to-1 AI Calls ({records.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Saved automatically and pushed to your webhook as <span className="font-mono">ai_call.completed</span>.
                </p>
              </div>
              {records.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportRecords}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearRecords()}
                    className="p-1.5 text-slate-500 hover:text-red-600 rounded"
                    aria-label="Clear AI call records"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {records.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                No recorded AI calls yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {records.map((rec) => {
                  const open = expandedRecordId === rec.id;
                  return (
                    <div key={rec.id} className="px-6 py-3.5">
                      <button
                        type="button"
                        onClick={() => setExpandedRecordId(open ? null : rec.id)}
                        className="w-full flex items-center justify-between gap-3 text-left"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 font-mono truncate">
                            {rec.number}
                            {rec.contactName ? ` · ${rec.contactName}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            {new Date(rec.startedAt).toLocaleString()} · {rec.durationSec}s · {rec.source.toUpperCase()} · {rec.summary}
                          </p>
                        </div>
                        {open ? <ChevronUp className="h-4 w-4 text-slate-400 shrink-0" /> : <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />}
                      </button>
                      {open && (
                        <div className="mt-3 space-y-2 pl-2 border-l-2 border-slate-200">
                          {rec.transcript.length === 0 ? (
                            <p className="text-xs text-slate-500">No spoken turns recorded.</p>
                          ) : (
                            rec.transcript.map((t, idx) => (
                              <p key={idx} className="text-xs text-slate-700 leading-relaxed">
                                <span className="font-semibold text-slate-900">
                                  {t.role === 'assistant' ? 'AI' : 'Caller'}:
                                </span>{' '}
                                {t.text}
                              </p>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
