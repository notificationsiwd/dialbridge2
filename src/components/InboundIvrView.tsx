import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PhoneIncoming,
  PhoneOff,
  GitMerge,
  Mic,
  Volume2,
  Sparkles,
  Upload,
  Download,
  Trash2,
  Radio,
  Square,
  Play,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  AlertTriangle,
  Wand2,
} from 'lucide-react';
import type {
  ActiveCall,
  AiProviderStatus,
  AiTranscriptTurn,
  AudioRoute,
  CommandPayload,
  InboundIvrRecord,
  IvrMode,
  IvrRouteAction,
  IvrRouteRule,
  LlmModelSlot,
} from '../shared/types';
import { startDtmfListener, type DtmfListenerHandle } from '../lib/dtmfDetector';
import {
  cleanSttTranscript,
  DEFAULT_FISH_STT_MODEL,
  DEFAULT_FISH_TTS_MODEL,
  DEFAULT_FISH_VOICE_ID,
  FISH_STT_MODELS,
  FISH_TTS_MODELS,
  FISH_VOICES,
  isValidVoiceTurn,
  LLM_PROVIDER_REGISTRY,
  RECOMMENDED_LLM_CHAIN,
} from '../shared/voiceCatalog';
import type { SharedAudioClip } from './AudioBridgeCard';

interface InboundIvrViewProps {
  roomId: string;
  sessionToken: string;
  activeCall: ActiveCall | null;
  deviceConnected: boolean;
  records: InboundIvrRecord[];
  onSendCommand: (command: CommandPayload) => void;
  sharedClip: SharedAudioClip | null;
  onSelectClip: (clip: SharedAudioClip) => void;
}

type IvrPhase =
  | 'idle'
  | 'armed'
  | 'answering'
  | 'playing_welcome'
  | 'waiting_dtmf'
  | 'dialing_forward'
  | 'conferencing'
  | 'sms_sent'
  | 'ai_listening'
  | 'ai_transcribing'
  | 'ai_thinking'
  | 'ai_speaking';

const DEFAULT_RULES: IvrRouteRule[] = [
  {
    digit: '1',
    label: 'Sales Team',
    action: 'conference',
    forwardNumber: '',
    alertNumber: '',
    alertMessage: 'New IVR caller {caller} pressed 1 (Sales). Please call back.',
  },
  {
    digit: '2',
    label: 'Support',
    action: 'sms_alert',
    forwardNumber: '',
    alertNumber: '',
    alertMessage: 'New IVR caller {caller} pressed 2 (Support). Please call back.',
  },
  {
    digit: '3',
    label: 'Callback Request',
    action: 'sms_alert',
    forwardNumber: '',
    alertNumber: '',
    alertMessage: 'IVR caller {caller} requested a callback (pressed 3).',
  },
  {
    digit: '0',
    label: 'End Call',
    action: 'hangup',
    forwardNumber: '',
    alertNumber: '',
    alertMessage: '',
  },
];

const DEFAULT_INBOUND_AI_PROMPT =
  'You are a friendly, concise AI receptionist answering an incoming business phone call. Greet the caller warmly, ask how you can help, capture their name and reason for calling in natural spoken sentences (no markdown or lists), and confirm someone from the team will follow up if needed.';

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

function csvCell(value: string | number | boolean | null | undefined): string {
  const s = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatDuration(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function statusBadge(status: InboundIvrRecord['status']) {
  switch (status) {
    case 'routed_conference':
      return { label: '3-Way Forwarded', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'sms_alert_sent':
      return { label: 'SMS Alert Sent', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
    case 'ai_completed':
      return { label: 'AI Handled', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
    case 'no_input':
      return { label: 'No Input', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    default:
      return { label: 'Ended', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
}

export function InboundIvrView({
  roomId,
  sessionToken,
  activeCall,
  deviceConnected,
  records,
  onSendCommand,
  sharedClip,
  onSelectClip,
}: InboundIvrViewProps) {
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null);
  const [mode, setMode] = useState<IvrMode>('dtmf_route');
  const [armed, setArmed] = useState(false);
  const [answerDelaySec, setAnswerDelaySec] = useState(2);
  const [noInputTimeoutSec, setNoInputTimeoutSec] = useState(15);
  const [autoMergeDelaySec, setAutoMergeDelaySec] = useState(8);
  const [phoneRoute, setPhoneRoute] = useState<AudioRoute>('wired');
  const [recordCalls, setRecordCalls] = useState(true);

  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [selectedOutputId, setSelectedOutputId] = useState('');

  // Mode 1: Welcome audio + Keypad rules
  const [welcomeScript, setWelcomeScript] = useState(
    'Welcome to our office. Press 1 for Sales, press 2 for Support, or press 3 to request a callback.'
  );
  const [generatingWelcome, setGeneratingWelcome] = useState(false);
  const [rules, setRules] = useState<IvrRouteRule[]>(DEFAULT_RULES);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Mode 2: AI Receptionist
  const [sttModel, setSttModel] = useState<string>(DEFAULT_FISH_STT_MODEL);
  const [ttsModel, setTtsModel] = useState<string>(DEFAULT_FISH_TTS_MODEL);
  const [voiceId, setVoiceId] = useState<string>(DEFAULT_FISH_VOICE_ID);
  const [language, setLanguage] = useState<'auto' | 'en' | 'hi'>('auto');
  const [aiGreeting, setAiGreeting] = useState(
    '[warmly] Hello, welcome! You have reached our assistant. How can I help you today?'
  );
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_INBOUND_AI_PROMPT);
  const [vocabText, setVocabText] = useState('Charu, Hirak, Priya, Rahul');
  const [llmChain, setLlmChain] = useState<LlmModelSlot[]>(RECOMMENDED_LLM_CHAIN);
  const [maxDurationSec, setMaxDurationSec] = useState(180);
  const [showAiAdvanced, setShowAiAdvanced] = useState(false);

  // Live runtime state
  const [phase, setPhase] = useState<IvrPhase>('idle');
  const [statusNote, setStatusNote] = useState('');
  const [error, setError] = useState('');
  const [liveTranscript, setLiveTranscript] = useState<AiTranscriptTurn[]>([]);
  const [localTestActive, setLocalTestActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [currentCaller, setCurrentCaller] = useState<string>('');
  const [isRecordingNow, setIsRecordingNow] = useState(false);

  // Refs for async handlers
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);
  const dtmfHandleRef = useRef<DtmfListenerHandle | null>(null);
  const handlingCallRef = useRef(false);
  const lastHandledCallIdRef = useRef<string | null>(null);
  const phaseRef = useRef<IvrPhase>('idle');
  const armedRef = useRef(false);
  const modeRef = useRef<IvrMode>('dtmf_route');
  const localTestRef = useRef(false);
  const recordCallsRef = useRef(true);
  const rulesRef = useRef<IvrRouteRule[]>(DEFAULT_RULES);
  const callerInfoRef = useRef({ number: 'Unknown', name: '', simSlot: 1, startedAt: 0 });
  const pendingForwardRef = useRef<{ number: string; digit: string; label: string } | null>(null);
  const activeRecordMetaRef = useRef<{
    status: InboundIvrRecord['status'];
    dtmfDigit: string | null;
    dtmfLabel: string | null;
    forwardedTo: string | null;
    summary: string;
  }>({
    status: 'ended',
    dtmfDigit: null,
    dtmfLabel: null,
    forwardedTo: null,
    summary: '',
  });
  const transcriptRef = useRef<AiTranscriptTurn[]>([]);

  // Timers
  const answerTimerRef = useRef<number | null>(null);
  const noInputTimerRef = useRef<number | null>(null);
  const mergeTimerRef = useRef<number | null>(null);
  const maxCallTimerRef = useRef<number | null>(null);

  // Full call audio recorder (mixed mic + playback when supported)
  const fullRecorderRef = useRef<MediaRecorder | null>(null);
  const fullChunksRef = useRef<Blob[]>([]);
  const fullRecStreamRef = useRef<MediaStream | null>(null);
  const mixerCtxRef = useRef<AudioContext | null>(null);

  // AI VAD refs
  const vadStreamRef = useRef<MediaStream | null>(null);
  const vadCtxRef = useRef<AudioContext | null>(null);
  const vadIntervalRef = useRef<number | null>(null);
  const uttRecorderRef = useRef<MediaRecorder | null>(null);
  const uttChunksRef = useRef<Blob[]>([]);
  const speechActiveRef = useRef(false);
  const silenceSinceRef = useRef<number | null>(null);
  const processingAiRef = useRef(false);
  const speakingRef = useRef(false);

  phaseRef.current = phase;
  armedRef.current = armed;
  modeRef.current = mode;
  localTestRef.current = localTestActive;
  recordCallsRef.current = recordCalls;
  rulesRef.current = rules;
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

  // Load OpenRouter key status and audio devices
  useEffect(() => {
    fetch('/api/ai/status', {
      credentials: 'include',
      headers: { Authorization: `Bearer ${sessionToken}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AiProviderStatus | null) => {
        if (data) setProviderStatus(data);
      })
      .catch(() => {});
  }, [sessionToken]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const ins = list.filter((d) => d.kind === 'audioinput');
      const outs = list.filter((d) => d.kind === 'audiooutput');
      setInputs(ins);
      setOutputs(outs);
      if (!selectedInputId && ins[0]?.deviceId) setSelectedInputId(ins[0].deviceId);
      if (!selectedOutputId && outs[0]?.deviceId) setSelectedOutputId(outs[0].deviceId);
    } catch {
      // Ignore permission restrictions until user starts
    }
  }, [selectedInputId, selectedOutputId]);

  useEffect(() => {
    void refreshDevices();
  }, [refreshDevices]);

  const clearTimers = useCallback(() => {
    if (answerTimerRef.current !== null) {
      window.clearTimeout(answerTimerRef.current);
      answerTimerRef.current = null;
    }
    if (noInputTimerRef.current !== null) {
      window.clearTimeout(noInputTimerRef.current);
      noInputTimerRef.current = null;
    }
    if (mergeTimerRef.current !== null) {
      window.clearTimeout(mergeTimerRef.current);
      mergeTimerRef.current = null;
    }
    if (maxCallTimerRef.current !== null) {
      window.clearTimeout(maxCallTimerRef.current);
      maxCallTimerRef.current = null;
    }
  }, []);

  const stopAudioPlayback = useCallback(() => {
    const el = audioPlayerRef.current;
    if (el) {
      el.pause();
      el.onended = null;
      el.onerror = null;
    }
    if (currentAudioUrlRef.current && currentAudioUrlRef.current !== sharedClip?.url) {
      URL.revokeObjectURL(currentAudioUrlRef.current);
    }
    currentAudioUrlRef.current = null;
    speakingRef.current = false;
  }, [sharedClip?.url]);

  const stopDtmf = useCallback(() => {
    if (dtmfHandleRef.current) {
      dtmfHandleRef.current.stop();
      dtmfHandleRef.current = null;
    }
  }, []);

  const stopAiVad = useCallback(() => {
    if (vadIntervalRef.current !== null) {
      window.clearInterval(vadIntervalRef.current);
      vadIntervalRef.current = null;
    }
    if (uttRecorderRef.current && uttRecorderRef.current.state !== 'inactive') {
      try {
        uttRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    uttRecorderRef.current = null;
    if (vadStreamRef.current) {
      vadStreamRef.current.getTracks().forEach((t) => t.stop());
      vadStreamRef.current = null;
    }
    if (vadCtxRef.current) {
      void vadCtxRef.current.close().catch(() => {});
      vadCtxRef.current = null;
    }
    setMicLevel(0);
    speechActiveRef.current = false;
    silenceSinceRef.current = null;
  }, []);

  // Full call audio recording (mixes caller mic + AI/welcome playback)
  const startFullRecording = useCallback(async () => {
    if (!recordCallsRef.current || !navigator.mediaDevices?.getUserMedia) return;
    if (fullRecorderRef.current && fullRecorderRef.current.state === 'recording') return;
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: selectedInputId ? { exact: selectedInputId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      fullRecStreamRef.current = micStream;

      let recordStream: MediaStream = micStream;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const mixCtx = new AudioCtx();
        mixerCtxRef.current = mixCtx;
        const dest = mixCtx.createMediaStreamDestination();
        mixCtx.createMediaStreamSource(micStream).connect(dest);

        const el = audioPlayerRef.current as
          | (HTMLAudioElement & { captureStream?: () => MediaStream })
          | null;
        if (el && typeof el.captureStream === 'function') {
          const elStream = el.captureStream();
          if (elStream.getAudioTracks().length > 0) {
            mixCtx.createMediaStreamSource(elStream).connect(dest);
          }
        }
        recordStream = dest.stream;
      } catch {
        // Fall back to mic-only stream if mixer isn't supported
        recordStream = micStream;
      }

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
            ? 'audio/ogg;codecs=opus'
            : '';

      const recorder = preferredMime
        ? new MediaRecorder(recordStream, { mimeType: preferredMime, audioBitsPerSecond: 32000 })
        : new MediaRecorder(recordStream);
      fullChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          fullChunksRef.current.push(ev.data);
        }
      };
      recorder.start(1000);
      fullRecorderRef.current = recorder;
      setIsRecordingNow(true);
    } catch {
      setIsRecordingNow(false);
    }
  }, [selectedInputId]);

  const stopFullRecordingAndGetBlob = useCallback(async (): Promise<Blob | null> => {
    const rec = fullRecorderRef.current;
    let blob: Blob | null = null;
    if (rec && rec.state !== 'inactive') {
      blob = await new Promise<Blob | null>((resolve) => {
        rec.onstop = () => {
          const mime = rec.mimeType || 'audio/webm';
          const out =
            fullChunksRef.current.length > 0 ? new Blob(fullChunksRef.current, { type: mime }) : null;
          resolve(out);
        };
        try {
          rec.stop();
        } catch {
          resolve(null);
        }
      });
    }
    fullRecorderRef.current = null;
    fullChunksRef.current = [];
    if (fullRecStreamRef.current) {
      fullRecStreamRef.current.getTracks().forEach((t) => t.stop());
      fullRecStreamRef.current = null;
    }
    if (mixerCtxRef.current) {
      void mixerCtxRef.current.close().catch(() => {});
      mixerCtxRef.current = null;
    }
    setIsRecordingNow(false);
    return blob;
  }, []);

  const saveIvrRecord = useCallback(
    async (recordingBlob: Blob | null) => {
      const info = callerInfoRef.current;
      const meta = activeRecordMetaRef.current;
      const now = Date.now();
      const durationSec = info.startedAt ? Math.max(0, Math.round((now - info.startedAt) / 1000)) : 0;

      let recordingBase64: string | undefined;
      let recordingMimeType: string | undefined;
      if (recordingBlob && recordingBlob.size > 800 && recordingBlob.size <= 5.5 * 1024 * 1024) {
        try {
          recordingBase64 = await blobToBase64(recordingBlob);
          recordingMimeType = (recordingBlob.type || 'audio/webm').split(';')[0];
        } catch {
          // Proceed saving metadata without audio if encoding fails
        }
      }

      try {
        await fetch(`/api/rooms/${encodeURIComponent(roomId)}/records/ivr`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
            'X-Requested-With': 'DialBridge',
          },
          body: JSON.stringify({
            callerNumber: info.number || 'Unknown',
            callerName: info.name || '',
            simSlot: info.simSlot || 1,
            mode: modeRef.current,
            status: meta.status,
            dtmfDigit: meta.dtmfDigit,
            dtmfLabel: meta.dtmfLabel,
            forwardedTo: meta.forwardedTo,
            startedAt: info.startedAt || now,
            endedAt: now,
            durationSec,
            recordingBase64,
            recordingMimeType,
            summary: meta.summary,
            transcript: transcriptRef.current,
          }),
        });
      } catch {
        setError('Could not save IVR call record to server.');
      }
    },
    [roomId, sessionToken]
  );

  const playBlobOnOutput = useCallback(
    async (blob: Blob, revokeAfter = true): Promise<void> => {
      stopAudioPlayback();
      const url = URL.createObjectURL(blob);
      currentAudioUrlRef.current = url;
      const el = audioPlayerRef.current;
      if (!el) return;
      if (selectedOutputId && typeof el.setSinkId === 'function') {
        try {
          await el.setSinkId(selectedOutputId);
        } catch {
          // Ignore sink error
        }
      }
      el.src = url;
      el.muted = false;
      el.volume = 1;
      speakingRef.current = true;
      await new Promise<void>((resolve, reject) => {
        el.onended = () => {
          speakingRef.current = false;
          if (revokeAfter && currentAudioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            currentAudioUrlRef.current = null;
          }
          resolve();
        };
        el.onerror = () => {
          speakingRef.current = false;
          reject(new Error('Audio playback failed on selected output.'));
        };
        void el.play().catch((err) => {
          speakingRef.current = false;
          reject(err);
        });
      });
    },
    [selectedOutputId, stopAudioPlayback]
  );

  const playUrlOnOutput = useCallback(
    async (url: string): Promise<void> => {
      stopAudioPlayback();
      currentAudioUrlRef.current = url;
      const el = audioPlayerRef.current;
      if (!el) return;
      if (selectedOutputId && typeof el.setSinkId === 'function') {
        try {
          await el.setSinkId(selectedOutputId);
        } catch {
          // Ignore sink error
        }
      }
      el.src = url;
      el.muted = false;
      el.volume = 1;
      speakingRef.current = true;
      await new Promise<void>((resolve, reject) => {
        el.onended = () => {
          speakingRef.current = false;
          resolve();
        };
        el.onerror = () => {
          speakingRef.current = false;
          reject(new Error('Welcome audio clip playback failed.'));
        };
        void el.play().catch((err) => {
          speakingRef.current = false;
          reject(err);
        });
      });
    },
    [selectedOutputId, stopAudioPlayback]
  );

  const speakWithFishAudio = useCallback(
    async (text: string) => {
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
          voiceId,
          model: ttsModel,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Fish Audio TTS failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      await playBlobOnOutput(blob, true);
    },
    [playBlobOnOutput, sessionToken, ttsModel, voiceId]
  );

  const finishCurrentCall = useCallback(
    async (hangupPhone: boolean, overrideNote?: string) => {
      clearTimers();
      stopDtmf();
      stopAiVad();
      stopAudioPlayback();
      const recBlob = await stopFullRecordingAndGetBlob();
      const wasHandling = handlingCallRef.current || localTestRef.current;
      handlingCallRef.current = false;
      pendingForwardRef.current = null;
      setLocalTestActive(false);

      if (hangupPhone) {
        onSendCommand({ type: 'END_CALL' });
      }
      if (wasHandling) {
        await saveIvrRecord(recBlob);
      }
      setCurrentCaller('');
      setPhase(armedRef.current ? 'armed' : 'idle');
      setStatusNote(
        overrideNote || (armedRef.current ? 'Call saved. Waiting for next incoming call.' : 'IVR stopped.')
      );
    },
    [clearTimers, onSendCommand, saveIvrRecord, stopAiVad, stopAudioPlayback, stopDtmf, stopFullRecordingAndGetBlob]
  );

  // Triggered when caller presses 1 / 2 / 3 / 0 during Mode 1
  const handleDtmfPressed = useCallback(
    async (digit: string) => {
      if (phaseRef.current !== 'waiting_dtmf' && phaseRef.current !== 'playing_welcome') return;
      const rule = rulesRef.current.find((r) => r.digit === digit);
      if (!rule) return;

      if (noInputTimerRef.current !== null) {
        window.clearTimeout(noInputTimerRef.current);
        noInputTimerRef.current = null;
      }
      stopAudioPlayback();
      stopDtmf();

      const caller = callerInfoRef.current.number;
      activeRecordMetaRef.current.dtmfDigit = digit;
      activeRecordMetaRef.current.dtmfLabel = rule.label;

      if (rule.action === 'conference') {
        const target = rule.forwardNumber.trim();
        if (!target) {
          setError(`No forward number set for Press ${digit} (${rule.label}).`);
          activeRecordMetaRef.current.status = 'ended';
          activeRecordMetaRef.current.summary = `Pressed ${digit} (${rule.label}) — no forward number configured.`;
          await finishCurrentCall(true, `Pressed ${digit}, but forward number is blank.`);
          return;
        }
        activeRecordMetaRef.current.status = 'routed_conference';
        activeRecordMetaRef.current.forwardedTo = target;
        activeRecordMetaRef.current.summary = `Caller pressed ${digit} (${rule.label}). Dialed ${target} for 3-way conference.`;
        pendingForwardRef.current = { number: target, digit, label: rule.label };
        setPhase('dialing_forward');
        setStatusNote(`Pressed ${digit} (${rule.label}) — dialing ${target} for 3-way merge...`);

        onSendCommand({
          type: 'PLACE_CALL',
          number: target,
          contactName: `IVR: ${rule.label}`,
          simSlot: callerInfoRef.current.simSlot,
        });

        // Auto-send MERGE_CALLS after carrier connects the second leg (user can also click Merge Now)
        mergeTimerRef.current = window.setTimeout(() => {
          onSendCommand({ type: 'MERGE_CALLS' });
          setPhase('conferencing');
          setStatusNote(`3-way merge sent (${caller} ↔ ${target}). Click End Call when done.`);
        }, Math.max(3, autoMergeDelaySec) * 1000);
        return;
      }

      if (rule.action === 'sms_alert') {
        const alertTo = rule.alertNumber.trim();
        const bodyText = (
          rule.alertMessage ||
          `New IVR caller ${caller} pressed ${digit} (${rule.label}). Please call back.`
        ).replace(/\{caller\}/g, caller);

        if (alertTo) {
          onSendCommand({
            type: 'SEND_SMS',
            number: alertTo,
            body: bodyText,
            simSlot: callerInfoRef.current.simSlot,
          });
          activeRecordMetaRef.current.forwardedTo = alertTo;
        }
        activeRecordMetaRef.current.status = 'sms_alert_sent';
        activeRecordMetaRef.current.summary = alertTo
          ? `Pressed ${digit} (${rule.label}). Sent SMS callback alert to ${alertTo}.`
          : `Pressed ${digit} (${rule.label}). No SMS alert number set.`;
        setPhase('sms_sent');
        setStatusNote(
          alertTo
            ? `Pressed ${digit} (${rule.label}) — SMS alert sent to ${alertTo}.`
            : `Pressed ${digit} (${rule.label}) logged.`
        );
        window.setTimeout(() => {
          void finishCurrentCall(true, `Pressed ${digit} (${rule.label}) — SMS alert dispatched.`);
        }, 1200);
        return;
      }

      // Hangup action
      activeRecordMetaRef.current.status = 'ended';
      activeRecordMetaRef.current.summary = `Caller pressed ${digit} (${rule.label}) — call ended.`;
      await finishCurrentCall(true, `Caller pressed ${digit} (${rule.label}) — call ended.`);
    },
    [autoMergeDelaySec, finishCurrentCall, onSendCommand, stopAudioPlayback, stopDtmf]
  );

  // Mode 2 AI turn handler (3-word barge-in + OpenRouter Fish Audio STT -> LLM -> TTS)
  const handleAiUtterance = useCallback(
    async (blob: Blob) => {
      if ((!handlingCallRef.current && !localTestRef.current) || processingAiRef.current) return;
      if (blob.size < 2000) return;

      const wasSpeaking = speakingRef.current;
      processingAiRef.current = true;
      if (!wasSpeaking) {
        setPhase('ai_transcribing');
        setStatusNote('Transcribing caller with Fish Audio STT...');
      }

      try {
        const audioBase64 = await blobToBase64(blob);
        const vocabulary = parseVocab(vocabText);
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
            model: sttModel,
            language,
            vocabulary,
          }),
        });
        if (!sttRes.ok) {
          const errData = (await sttRes.json().catch(() => ({}))) as { error?: string };
          setError(errData.error || 'Fish Audio STT failed.');
          setPhase('ai_listening');
          return;
        }
        const sttData = (await sttRes.json()) as { text: string; rawText: string; latencyMs: number };
        const cleaned = cleanSttTranscript(sttData.text);

        if (!isValidVoiceTurn(cleaned, 3)) {
          if (!wasSpeaking) {
            setPhase('ai_listening');
            setStatusNote('Listening (waiting for at least 3 spoken words)...');
          }
          return;
        }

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
        setPhase('ai_thinking');
        setStatusNote('Generating AI response via OpenRouter...');

        const chatRes = await fetch('/api/ai/chat', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
            'X-Requested-With': 'DialBridge',
          },
          body: JSON.stringify({
            systemPrompt,
            messages: nextHistory
              .filter((t) => t.role === 'user' || t.role === 'assistant')
              .map((t) => ({ role: t.role, content: t.text })),
            chain: llmChain,
            enableThinking: false,
            vocabulary,
          }),
        });
        if (!chatRes.ok) {
          const errData = (await chatRes.json().catch(() => ({}))) as { error?: string };
          setError(errData.error || 'OpenRouter LLM reply failed.');
          setPhase('ai_listening');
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
        setLiveTranscript([...nextHistory, aiTurn]);
        activeRecordMetaRef.current.summary = chatData.reply.slice(0, 180);

        setPhase('ai_speaking');
        setStatusNote(`Speaking (${chatData.model})...`);
        await speakWithFishAudio(chatData.reply);

        if (handlingCallRef.current || localTestRef.current) {
          setPhase('ai_listening');
          setStatusNote('Listening for caller...');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'AI voice turn error.');
        if (handlingCallRef.current || localTestRef.current) {
          setPhase('ai_listening');
        }
      } finally {
        processingAiRef.current = false;
      }
    },
    [language, llmChain, parseVocab, sessionToken, speakWithFishAudio, stopAudioPlayback, sttModel, systemPrompt, vocabText]
  );

  const startAiVad = useCallback(async () => {
    stopAiVad();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: selectedInputId ? { exact: selectedInputId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    vadStreamRef.current = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    vadCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);

    const data = new Float32Array(analyser.fftSize);
    const recMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

    const startTurnCapture = () => {
      if (uttRecorderRef.current && uttRecorderRef.current.state === 'recording') return;
      const rec = recMime ? new MediaRecorder(stream, { mimeType: recMime }) : new MediaRecorder(stream);
      uttChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) uttChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const mime = rec.mimeType || 'audio/webm';
        const blob = new Blob(uttChunksRef.current, { type: mime });
        uttChunksRef.current = [];
        void handleAiUtterance(blob);
      };
      rec.start();
      uttRecorderRef.current = rec;
    };

    vadIntervalRef.current = window.setInterval(() => {
      if (!handlingCallRef.current && !localTestRef.current) return;
      analyser.getFloatTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 1) sumSq += data[i] * data[i];
      const rms = Math.sqrt(sumSq / data.length);
      setMicLevel(Math.min(100, Math.round(rms * 380)));

      const threshold = speakingRef.current ? 0.045 : 0.022;
      const now = Date.now();
      if (rms >= threshold) {
        silenceSinceRef.current = null;
        if (!speechActiveRef.current) {
          speechActiveRef.current = true;
          startTurnCapture();
        }
      } else if (speechActiveRef.current) {
        if (silenceSinceRef.current === null) {
          silenceSinceRef.current = now;
        } else if (now - silenceSinceRef.current >= 950) {
          speechActiveRef.current = false;
          silenceSinceRef.current = null;
          if (uttRecorderRef.current && uttRecorderRef.current.state === 'recording') {
            uttRecorderRef.current.stop();
          }
        }
      }
    }, 60);
  }, [handleAiUtterance, selectedInputId, stopAiVad]);

  const startDtmfWelcomeFlow = useCallback(async () => {
    setError('');
    setPhase('playing_welcome');
    setStatusNote('Playing welcome message & listening for Press 1 / 2...');
    activeRecordMetaRef.current = {
      status: 'no_input',
      dtmfDigit: null,
      dtmfLabel: null,
      forwardedTo: null,
      summary: 'Welcome played — waiting for caller keypad press.',
    };

    // Start full call recording in parallel
    await startFullRecording();

    // Start DTMF listener immediately so callers can barge-in by pressing 1/2 early
    try {
      const handle = await startDtmfListener({
        deviceId: selectedInputId || undefined,
        onDigit: (digit) => {
          void handleDtmfPressed(digit);
        },
        onLevel: (rms) => setMicLevel(Math.min(100, Math.round(rms * 380))),
      });
      dtmfHandleRef.current = handle;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open audio input for DTMF.');
    }

    // Play welcome audio clip or generate one via Fish Audio TTS
    try {
      if (sharedClip?.url) {
        await playUrlOnOutput(sharedClip.url);
      } else if (welcomeScript.trim()) {
        await speakWithFishAudio(welcomeScript.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not play welcome audio.');
    }

    if (handlingCallRef.current && phaseRef.current === 'playing_welcome') {
      setPhase('waiting_dtmf');
      setStatusNote(`Waiting for caller keypad press (timeout ${noInputTimeoutSec}s)...`);
      noInputTimerRef.current = window.setTimeout(() => {
        activeRecordMetaRef.current.status = 'no_input';
        activeRecordMetaRef.current.summary = `No keypad input received within ${noInputTimeoutSec}s.`;
        void finishCurrentCall(true, 'No keypad input received — call ended.');
      }, Math.max(5, noInputTimeoutSec) * 1000);
    }
  }, [
    finishCurrentCall,
    handleDtmfPressed,
    noInputTimeoutSec,
    playUrlOnOutput,
    selectedInputId,
    sharedClip?.url,
    speakWithFishAudio,
    startFullRecording,
    welcomeScript,
  ]);

  const startAiReceptionistFlow = useCallback(
    async (isLocal: boolean) => {
      setError('');
      setLiveTranscript([]);
      transcriptRef.current = [];
      activeRecordMetaRef.current = {
        status: 'ai_completed',
        dtmfDigit: null,
        dtmfLabel: null,
        forwardedTo: null,
        summary: 'Inbound AI call started.',
      };

      await startFullRecording();
      await startAiVad();

      if (aiGreeting.trim()) {
        setPhase('ai_speaking');
        setStatusNote('Speaking welcome greeting (Fish Audio)...');
        const greetTurn: AiTranscriptTurn = {
          role: 'assistant',
          text: aiGreeting.trim(),
          timestamp: Date.now(),
        };
        setLiveTranscript([greetTurn]);
        try {
          await speakWithFishAudio(aiGreeting.trim());
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Greeting TTS failed.');
        }
      }

      if (handlingCallRef.current || isLocal) {
        setPhase('ai_listening');
        setStatusNote('AI Receptionist listening (3-word barge-in active)...');
      }

      maxCallTimerRef.current = window.setTimeout(() => {
        void finishCurrentCall(!isLocal, 'Maximum call duration reached — recording saved.');
      }, Math.max(30, maxDurationSec) * 1000);
    },
    [aiGreeting, finishCurrentCall, maxDurationSec, speakWithFishAudio, startAiVad, startFullRecording]
  );

  // Watch for incoming calls when Armed!
  useEffect(() => {
    if (!armed) return;
    if (!activeCall) {
      if (handlingCallRef.current && phaseRef.current !== 'dialing_forward') {
        void finishCurrentCall(false, 'Caller hung up — record & audio saved.');
      }
      return;
    }

    if (
      activeCall.direction === 'incoming' &&
      activeCall.state === 'RINGING_INCOMING' &&
      !handlingCallRef.current &&
      lastHandledCallIdRef.current !== activeCall.id
    ) {
      lastHandledCallIdRef.current = activeCall.id;
      handlingCallRef.current = true;
      callerInfoRef.current = {
        number: activeCall.number,
        name: activeCall.contactName || '',
        simSlot: activeCall.simSlot === 2 ? 2 : 1,
        startedAt: Date.now(),
      };
      setCurrentCaller(activeCall.number);
      setPhase('answering');
      setStatusNote(`Incoming call from ${activeCall.number} — answering in ${answerDelaySec}s...`);

      answerTimerRef.current = window.setTimeout(() => {
        onSendCommand({ type: 'SET_AUDIO_ROUTE', audioRoute: phoneRoute });
        onSendCommand({ type: 'ANSWER_CALL' });
      }, Math.max(0, answerDelaySec) * 1000);
    }

    if (
      handlingCallRef.current &&
      activeCall.state === 'ACTIVE' &&
      phaseRef.current === 'answering'
    ) {
      if (modeRef.current === 'dtmf_route') {
        void startDtmfWelcomeFlow();
      } else {
        void startAiReceptionistFlow(false);
      }
    }
  }, [
    activeCall,
    answerDelaySec,
    armed,
    finishCurrentCall,
    onSendCommand,
    phoneRoute,
    startAiReceptionistFlow,
    startDtmfWelcomeFlow,
  ]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      clearTimers();
      stopDtmf();
      stopAiVad();
      stopAudioPlayback();
      void stopFullRecordingAndGetBlob();
    };
  }, [clearTimers, stopAiVad, stopAudioPlayback, stopDtmf, stopFullRecordingAndGetBlob]);

  const toggleArmed = () => {
    setError('');
    if (armed) {
      setArmed(false);
      if (handlingCallRef.current) {
        void finishCurrentCall(false, 'IVR disarmed.');
      } else {
        clearTimers();
        setPhase('idle');
        setStatusNote('Inbound IVR paused.');
      }
      return;
    }
    if (mode === 'ai_voice' && !providerStatus?.openrouter) {
      setError('Set OPENROUTER_API_KEY in your server environment before arming AI Receptionist.');
      return;
    }
    setArmed(true);
    setPhase('armed');
    setStatusNote('Armed — waiting for incoming SIM calls...');
  };

  const startLocalAiTest = async () => {
    setError('');
    if (!providerStatus?.openrouter) {
      setError('OPENROUTER_API_KEY is not configured on the server.');
      return;
    }
    callerInfoRef.current = {
      number: 'Mic Test',
      name: 'Local Test',
      simSlot: 1,
      startedAt: Date.now(),
    };
    setCurrentCaller('Mic Test');
    setLocalTestActive(true);
    await startAiReceptionistFlow(true);
  };

  const handleUploadWelcome = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    onSelectClip({ name: file.name, url });
    setStatusNote(`Loaded welcome clip: ${file.name}`);
  };

  const handleGenerateWelcome = async () => {
    if (!welcomeScript.trim()) return;
    setGeneratingWelcome(true);
    setError('');
    try {
      const res = await fetch('/api/ai/tts', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({
          text: welcomeScript.trim(),
          voiceId,
          model: ttsModel,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not generate welcome audio.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      onSelectClip({ name: 'ivr-welcome-fish-audio.mp3', url });
      setStatusNote('Welcome audio generated with Fish Audio and loaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'TTS generation failed.');
    } finally {
      setGeneratingWelcome(false);
    }
  };

  const updateRule = (digit: string, patch: Partial<IvrRouteRule>) => {
    setRules((prev) => prev.map((r) => (r.digit === digit ? { ...r, ...patch } : r)));
  };

  const exportCsv = () => {
    const headers = [
      'Caller',
      'Mode',
      'Status',
      'Pressed Key',
      'Label',
      'Forwarded / Alert To',
      'Duration (s)',
      'Has Recording',
      'Summary',
      'Timestamp',
    ];
    const rows = records.map((r) =>
      [
        r.callerNumber,
        r.mode === 'ai_voice' ? 'AI Voice' : 'Welcome + DTMF',
        r.status,
        r.dtmfDigit || '',
        r.dtmfLabel || '',
        r.forwardedTo || '',
        r.durationSec,
        r.hasRecording ? 'Yes' : 'No',
        r.summary,
        new Date(r.startedAt).toISOString(),
      ]
        .map(csvCell)
        .join(',')
    );
    const blob = new Blob([[headers.map(csvCell).join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dialbridge-inbound-ivr-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const clearRecords = async () => {
    await fetch(`/api/rooms/${encodeURIComponent(roomId)}/records/ivr`, {
      method: 'DELETE',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-Requested-With': 'DialBridge',
      },
    }).catch(() => {});
  };

  return (
    <div className="space-y-6">
      <audio ref={audioPlayerRef} className="hidden" />

      {/* Top Arm / Mode Control Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                armed || localTestActive ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-white'
              }`}
            >
              <PhoneIncoming className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Inbound IVR &amp; Auto-Receptionist
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {deviceConnected
                  ? 'Android phone online — ready to auto-answer incoming SIM calls.'
                  : 'Pair your Android APK (or use Test on Mic for Mode 2) to handle calls.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {mode === 'ai_voice' && !armed && (
              <button
                type="button"
                onClick={() => (localTestActive ? void finishCurrentCall(false) : void startLocalAiTest())}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  localTestActive
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {localTestActive ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                <span>{localTestActive ? 'Stop Mic Test' : 'Test on Mic'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleArmed}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                armed
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-emerald-700 text-white hover:bg-emerald-800'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{armed ? 'Stop Auto-Answer' : 'Arm Incoming IVR'}</span>
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={armed || localTestActive}
            onClick={() => setMode('dtmf_route')}
            className={`p-4 rounded-xl border text-left transition-colors ${
              mode === 'dtmf_route'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            } disabled:opacity-70`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <GitMerge className="h-4 w-4 text-emerald-400" />
              <span>Mode 1 · Recorded Welcome + Press 1 / 2 Routing</span>
            </div>
            <p
              className={`mt-1.5 text-[11px] leading-relaxed ${
                mode === 'dtmf_route' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Play a welcome clip, detect keypad presses, and route callers via 3-way conference merge or instant SMS callback alert.
            </p>
          </button>

          <button
            type="button"
            disabled={armed || localTestActive}
            onClick={() => setMode('ai_voice')}
            className={`p-4 rounded-xl border text-left transition-colors ${
              mode === 'ai_voice'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            } disabled:opacity-70`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <span>Mode 2 · Incoming AI Voice + Full Recording</span>
            </div>
            <p
              className={`mt-1.5 text-[11px] leading-relaxed ${
                mode === 'ai_voice' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Auto-answer and talk two-way using Fish Audio + OpenRouter LLM failover, recording full call audio and transcript.
            </p>
          </button>
        </div>

        {/* Live status strip */}
        {(armed || localTestActive || error || statusNote) && (
          <div
            className={`px-4 py-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
              error
                ? 'bg-red-50 border-red-200 text-red-700'
                : isRecordingNow
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  error
                    ? 'bg-red-600'
                    : isRecordingNow
                      ? 'bg-red-500 animate-pulse'
                      : armed
                        ? 'bg-emerald-600'
                        : 'bg-slate-400'
                }`}
              />
              <span className="font-medium truncate">
                {error || statusNote || `Phase: ${phase}`}
              </span>
              {currentCaller && (
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  ({currentCaller})
                </span>
              )}
              {isRecordingNow && (
                <span className="text-[11px] font-semibold text-red-600 shrink-0">REC</span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {(phase === 'dialing_forward' || phase === 'conferencing') && (
                <button
                  type="button"
                  onClick={() => {
                    onSendCommand({ type: 'MERGE_CALLS' });
                    setPhase('conferencing');
                    setStatusNote('Manual 3-way merge command sent.');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 text-[11px] font-medium"
                >
                  <GitMerge className="h-3 w-3" />
                  <span>Merge 3-Way Now</span>
                </button>
              )}
              {(handlingCallRef.current || localTestActive) && (
                <button
                  type="button"
                  onClick={() => void finishCurrentCall(!localTestActive)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 text-white hover:bg-red-700 text-[11px] font-medium"
                >
                  <PhoneOff className="h-3 w-3" />
                  <span>End &amp; Save</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Audio bridge & common call options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <label className="text-xs space-y-1">
            <span className="text-slate-600 font-medium flex items-center gap-1">
              <Mic className="h-3 w-3" /> Caller Audio Input
            </span>
            <select
              value={selectedInputId}
              onChange={(e) => setSelectedInputId(e.target.value)}
              className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="">Default Microphone</option>
              {inputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Audio Input'}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs space-y-1">
            <span className="text-slate-600 font-medium flex items-center gap-1">
              <Volume2 className="h-3 w-3" /> Voice Output
            </span>
            <select
              value={selectedOutputId}
              onChange={(e) => setSelectedOutputId(e.target.value)}
              className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="">Default Speaker / Cable</option>
              {outputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Audio Output'}
                </option>
              ))}
            </select>
          </label>

          <label className="text-xs space-y-1">
            <span className="text-slate-600 font-medium">Answer Delay / Phone Route</span>
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                max={10}
                value={answerDelaySec}
                onChange={(e) => setAnswerDelaySec(Number(e.target.value) || 0)}
                className="w-16 px-2 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                title="Seconds before auto-answer"
              />
              <select
                value={phoneRoute}
                onChange={(e) => setPhoneRoute(e.target.value as AudioRoute)}
                className="flex-1 px-2 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="wired">Wired TRRS</option>
                <option value="bluetooth">Bluetooth HFP</option>
                <option value="speaker">Speaker</option>
                <option value="earpiece">Earpiece</option>
              </select>
            </div>
          </label>

          <div className="text-xs flex flex-col justify-between">
            <span className="text-slate-600 font-medium">Call Recording</span>
            <label className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={recordCalls}
                onChange={(e) => setRecordCalls(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span className="text-slate-800 font-medium">Record audio (max 6 MB)</span>
            </label>
          </div>
        </div>
        {(armed || localTestActive) && (
          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-75"
              style={{ width: `${micLevel}%` }}
            />
          </div>
        )}
      </section>

      {/* MODE 1 CONFIGURATION */}
      {mode === 'dtmf_route' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">1. Welcome Voice Message</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload an MP3/WAV clip or generate one right here with Fish Audio (OpenRouter).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleUploadWelcome}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload Audio</span>
                </button>
              </div>
            </div>

            {sharedClip && (
              <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-900">
                <span className="font-medium truncate">Active clip: {sharedClip.name}</span>
                <button
                  type="button"
                  onClick={() => void playUrlOnOutput(sharedClip.url)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-emerald-200 hover:bg-emerald-100 text-emerald-800 font-medium"
                >
                  <Play className="h-3 w-3" />
                  <span>Preview</span>
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <textarea
                rows={2}
                value={welcomeScript}
                onChange={(e) => setWelcomeScript(e.target.value)}
                placeholder="Welcome message script to speak or generate..."
                className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <button
                type="button"
                disabled={generatingWelcome || !providerStatus?.openrouter}
                onClick={() => void handleGenerateWelcome()}
                title={
                  providerStatus?.openrouter
                    ? 'Generate MP3 using Fish Audio via OpenRouter'
                    : 'Set OPENROUTER_API_KEY on server to generate audio'
                }
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>{generatingWelcome ? 'Generating...' : 'Generate MP3'}</span>
              </button>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">2. Keypad Routing Rules</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  <strong>3-Way Conference Forward</strong> dials the number and sends <span className="font-mono">MERGE_CALLS</span> (requires updated APK + carrier conference). <strong>SMS Alert</strong> works with your existing APK.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <label className="flex items-center gap-1.5">
                  <span>Timeout (s)</span>
                  <input
                    type="number"
                    min={5}
                    max={45}
                    value={noInputTimeoutSec}
                    onChange={(e) => setNoInputTimeoutSec(Number(e.target.value) || 15)}
                    className="w-14 px-2 py-1 bg-slate-50 border border-slate-200 rounded tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span>Merge wait (s)</span>
                  <input
                    type="number"
                    min={3}
                    max={25}
                    value={autoMergeDelaySec}
                    onChange={(e) => setAutoMergeDelaySec(Number(e.target.value) || 8)}
                    className="w-14 px-2 py-1 bg-slate-50 border border-slate-200 rounded tabular-nums"
                  />
                </label>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {rules.map((rule) => (
                <div key={rule.digit} className="p-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                  <div className="lg:col-span-3 flex items-center gap-2.5">
                    <span className="h-8 w-8 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {rule.digit}
                    </span>
                    <input
                      type="text"
                      value={rule.label}
                      onChange={(e) => updateRule(rule.digit, { label: e.target.value })}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      placeholder="Label"
                    />
                  </div>

                  <div className="lg:col-span-3">
                    <select
                      value={rule.action}
                      onChange={(e) =>
                        updateRule(rule.digit, { action: e.target.value as IvrRouteAction })
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      <option value="conference">3-Way Conference Forward</option>
                      <option value="sms_alert">Instant SMS Callback Alert</option>
                      <option value="hangup">End Call</option>
                    </select>
                  </div>

                  <div className="lg:col-span-6">
                    {rule.action === 'conference' && (
                      <input
                        type="tel"
                        value={rule.forwardNumber}
                        onChange={(e) => updateRule(rule.digit, { forwardNumber: e.target.value })}
                        placeholder="Team phone number to dial & merge (e.g. +919876543210)"
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-mono"
                      />
                    )}
                    {rule.action === 'sms_alert' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="tel"
                          value={rule.alertNumber}
                          onChange={(e) => updateRule(rule.digit, { alertNumber: e.target.value })}
                          placeholder="Alert SMS number"
                          className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-mono"
                        />
                        <input
                          type="text"
                          value={rule.alertMessage}
                          onChange={(e) => updateRule(rule.digit, { alertMessage: e.target.value })}
                          placeholder="Message ({caller} auto-fills)"
                          className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                        />
                      </div>
                    )}
                    {rule.action === 'hangup' && (
                      <span className="text-xs text-slate-400">Disconnects the call immediately.</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* MODE 2 CONFIGURATION */}
      {mode === 'ai_voice' && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          {providerStatus && !providerStatus.openrouter && (
            <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <p>
                Add <span className="font-mono font-semibold">OPENROUTER_API_KEY</span> to your server environment to enable Fish Audio STT/TTS and OpenRouter LLM replies.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="text-xs space-y-1">
              <span className="font-medium text-slate-700">Fish Audio Voice</span>
              <select
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                {FISH_VOICES.map((v) => (
                  <option key={v.referenceId} value={v.referenceId}>
                    {v.name} ({v.gender})
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs space-y-1">
              <span className="font-medium text-slate-700">Language Hint</span>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'auto' | 'en' | 'hi')}
                className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="auto">Auto (English + Hindi / Hinglish)</option>
                <option value="en">English</option>
                <option value="hi">Hindi</option>
              </select>
            </label>

            <label className="text-xs space-y-1">
              <span className="font-medium text-slate-700">Max Call Duration (s)</span>
              <input
                type="number"
                min={30}
                max={600}
                value={maxDurationSec}
                onChange={(e) => setMaxDurationSec(Number(e.target.value) || 180)}
                className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
              />
            </label>
          </div>

          <label className="block text-xs space-y-1">
            <span className="font-medium text-slate-700">Incoming AI Welcome Greeting</span>
            <input
              type="text"
              value={aiGreeting}
              onChange={(e) => setAiGreeting(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            />
          </label>

          <label className="block text-xs space-y-1">
            <span className="font-medium text-slate-700">Receptionist Instructions (System Prompt)</span>
            <textarea
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            />
          </label>

          <button
            type="button"
            onClick={() => setShowAiAdvanced((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            {showAiAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>Models, Failover Chain &amp; Name Vocabulary</span>
          </button>

          {showAiAdvanced && (
            <div className="space-y-4 pt-2 border-t border-slate-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs space-y-1">
                  <span className="font-medium text-slate-700">Fish Audio STT Model</span>
                  <select
                    value={sttModel}
                    onChange={(e) => setSttModel(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    {FISH_STT_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs space-y-1">
                  <span className="font-medium text-slate-700">Fish Audio TTS Model</span>
                  <select
                    value={ttsModel}
                    onChange={(e) => setTtsModel(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    {FISH_TTS_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {llmChain.map((slot, idx) => (
                  <label key={idx} className="text-xs space-y-1">
                    <span className="font-medium text-slate-600">
                      {idx === 0 ? 'Primary LLM' : `Fallback ${idx}`}
                    </span>
                    <select
                      value={slot.model}
                      onChange={(e) =>
                        setLlmChain((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, model: e.target.value } : item
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      {LLM_PROVIDER_REGISTRY.openrouter.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              <label className="block text-xs space-y-1">
                <span className="font-medium text-slate-700">
                  Phonetic Name Correction Vocabulary (comma-separated)
                </span>
                <input
                  type="text"
                  value={vocabText}
                  onChange={(e) => setVocabText(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                />
              </label>
            </div>
          )}

          {liveTranscript.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 max-h-60 overflow-y-auto">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                Live Transcript
              </p>
              {liveTranscript.map((turn, i) => (
                <div key={i} className="text-xs leading-relaxed">
                  <span
                    className={`font-semibold mr-2 ${
                      turn.role === 'assistant' ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {turn.role === 'assistant' ? 'AI:' : 'Caller:'}
                  </span>
                  <span className="text-slate-700">{turn.text}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* SAVED INCOMING IVR LOGS & RECORDINGS */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Incoming IVR Logs &amp; Call Recordings ({records.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Play or download the last 12 recorded calls directly from server memory (up to 6 MB each).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={records.length === 0}
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={records.length === 0}
              onClick={() => void clearRecords()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 rounded-lg"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {records.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No incoming IVR calls recorded yet. Arm Incoming IVR above (or run Test on Mic) to capture your first call.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {records.map((rec) => {
              const badge = statusBadge(rec.status);
              const expanded = expandedRecordId === rec.id;
              const recUrl = `/api/rooms/${encodeURIComponent(roomId)}/records/ivr/${encodeURIComponent(rec.id)}/recording`;
              return (
                <div key={rec.id} className="p-4 sm:px-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {rec.callerNumber}
                      </span>
                      <span className={`px-2 py-0.5 text-[11px] font-medium rounded-full border ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {rec.dtmfDigit && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-slate-100 text-slate-700 rounded">
                          Key {rec.dtmfDigit}
                          {rec.dtmfLabel ? ` · ${rec.dtmfLabel}` : ''}
                        </span>
                      )}
                      {rec.forwardedTo && (
                        <span className="text-[11px] text-slate-500 font-mono">
                          → {rec.forwardedTo}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-slate-500 tabular-nums">
                      <span>{formatDuration(rec.durationSec)}</span>
                      <span>{new Date(rec.startedAt).toLocaleString()}</span>
                      {rec.transcript.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedRecordId(expanded ? null : rec.id)}
                          className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-medium"
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{expanded ? 'Hide' : `${rec.transcript.length} turns`}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {rec.summary && (
                    <p className="text-xs text-slate-600">{rec.summary}</p>
                  )}

                  {rec.hasRecording && (
                    <div className="flex flex-wrap items-center gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      <audio controls preload="none" src={recUrl} className="h-8 flex-1 min-w-[200px]" />
                      <a
                        href={`${recUrl}?download=1`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3 w-3" />
                        <span>Download</span>
                      </a>
                    </div>
                  )}

                  {expanded && rec.transcript.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                      {rec.transcript.map((turn, i) => (
                        <div key={i} className="text-xs">
                          <span
                            className={`font-semibold mr-2 ${
                              turn.role === 'assistant' ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {turn.role === 'assistant' ? 'AI:' : 'Caller:'}
                          </span>
                          <span className="text-slate-700">{turn.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
