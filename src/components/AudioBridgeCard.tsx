import { useEffect, useRef, useState } from 'react';
import {
  Upload,
  Play,
  Square,
  Trash2,
  Headphones,
  Volume2,
} from 'lucide-react';
import type { ActiveCall, AudioRoute, CommandPayload } from '../shared/types';

export interface SharedAudioClip {
  name: string;
  url: string;
}

interface AudioBridgeCardProps {
  activeCall: ActiveCall | null;
  deviceConnected: boolean;
  onSendCommand: (command: CommandPayload) => void;
  clip: SharedAudioClip | null;
  onSelectClip: (clip: SharedAudioClip) => void;
  onClearClip: () => void;
}

type PlaybackPhase = 'idle' | 'waiting' | 'playing' | 'done' | 'error';

const ROUTE_OPTIONS: Array<{ value: AudioRoute; label: string }> = [
  { value: 'wired', label: '3.5mm / USB Cable' },
  { value: 'bluetooth', label: 'Bluetooth HFP' },
  { value: 'speaker', label: 'Phone Speaker' },
  { value: 'earpiece', label: 'Earpiece' },
];

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB client-side limit

export function AudioBridgeCard({
  activeCall,
  deviceConnected,
  onSendCommand,
  clip,
  onSelectClip,
  onClearClip,
}: AudioBridgeCardProps) {
  const [autoPlay, setAutoPlay] = useState(true);
  const [delaySec, setDelaySec] = useState(1);
  const [autoHangup, setAutoHangup] = useState(false);
  const [autoCutEnabled, setAutoCutEnabled] = useState(false);
  const [autoCutSec, setAutoCutSec] = useState(30);
  const [phoneRoute, setPhoneRoute] = useState<AudioRoute>('wired');
  const [phase, setPhase] = useState<PlaybackPhase>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedSinkId, setSelectedSinkId] = useState('');
  const [supportsSinkSelect, setSupportsSinkSelect] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [lastOutcome, setLastOutcome] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const delayTimerRef = useRef<number | null>(null);
  const autoCutTimerRef = useRef<number | null>(null);
  const lastTriggeredCallIdRef = useRef<string | null>(null);
  const phaseRef = useRef<PlaybackPhase>('idle');
  const unlockingRef = useRef(false);
  const unlockedClipUrlRef = useRef<string | null>(null);
  const activeCallRef = useRef<ActiveCall | null>(activeCall);

  phaseRef.current = phase;
  activeCallRef.current = activeCall;

  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl || typeof audioEl.setSinkId !== 'function') return;
    setSupportsSinkSelect(true);

    const loadOutputs = async () => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        const list = await navigator.mediaDevices.enumerateDevices();
        setOutputs(list.filter((d) => d.kind === 'audiooutput'));
      } catch {
        // Ignore permission errors quietly
      }
    };
    loadOutputs();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadOutputs);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadOutputs);
    };
  }, []);

  const clearTimers = () => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (autoCutTimerRef.current !== null) {
      window.clearTimeout(autoCutTimerRef.current);
      autoCutTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  // Automatically unlock the audio element on the first user click/tap (e.g. clicking Call)
  useEffect(() => {
    if (!clip?.url) {
      setAudioUnlocked(false);
      unlockedClipUrlRef.current = null;
      return;
    }
    if (unlockedClipUrlRef.current === clip.url) return;
    setAudioUnlocked(false);

    const tryUnlock = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-audio-play-btn="true"]')) return;
      const el = audioRef.current;
      if (!el || unlockingRef.current || unlockedClipUrlRef.current === clip.url) return;
      if (phaseRef.current !== 'idle' || activeCallRef.current?.state === 'ACTIVE') return;
      unlockingRef.current = true;
      const prevMuted = el.muted;
      el.muted = true;
      el.play()
        .then(() => {
          if (phaseRef.current === 'idle') {
            el.pause();
            el.currentTime = 0;
          }
          el.muted = prevMuted;
          unlockedClipUrlRef.current = clip.url;
          setAudioUnlocked(true);
        })
        .catch(() => {
          el.muted = prevMuted;
        })
        .finally(() => {
          unlockingRef.current = false;
        });
    };

    window.addEventListener('pointerdown', tryUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', tryUnlock);
    };
  }, [clip?.url]);

  const stopPlayback = (preserveMessage = false) => {
    clearTimers();
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setPhase('idle');
    if (!preserveMessage) {
      setStatusMessage('');
    }
  };

  const formatTimeNow = () =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const applySinkAndPlay = async (fromCallTrigger: boolean) => {
    const el = audioRef.current;
    if (!el || !clip?.url) return;
    try {
      el.muted = false;
      el.volume = 1;
      if (selectedSinkId && typeof el.setSinkId === 'function') {
        await el.setSinkId(selectedSinkId);
      }
      el.currentTime = 0;
      await el.play();
      unlockedClipUrlRef.current = clip.url;
      setAudioUnlocked(true);
      setPhase('playing');
      setStatusMessage(
        fromCallTrigger ? `Playing "${clip.name}" into call audio path` : `Previewing "${clip.name}"`
      );
      if (fromCallTrigger) {
        setLastOutcome(`Last call: played "${clip.name}" at ${formatTimeNow()}`);
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      setPhase('error');
      const msg =
        name === 'NotAllowedError'
          ? 'Browser blocked autoplay. Click Preview once to unlock audio for this tab.'
          : 'Could not play this audio file. Try re-uploading as standard MP3 or WAV.';
      setStatusMessage(msg);
      if (fromCallTrigger) {
        setLastOutcome(`Last call (${formatTimeNow()}): ${msg}`);
      }
    }
  };

  // Trigger uploaded audio and optional auto-cut timer when a call becomes ACTIVE
  useEffect(() => {
    if (!activeCall || activeCall.state === 'IDLE') {
      lastTriggeredCallIdRef.current = null;
      if (phaseRef.current === 'waiting' || phaseRef.current === 'playing') {
        stopPlayback(true);
        setStatusMessage('');
      } else {
        clearTimers();
      }
      return;
    }

    if (
      activeCall.state === 'ACTIVE' &&
      lastTriggeredCallIdRef.current !== activeCall.id
    ) {
      lastTriggeredCallIdRef.current = activeCall.id;

      if (autoCutEnabled && autoCutSec > 0) {
        autoCutTimerRef.current = window.setTimeout(() => {
          autoCutTimerRef.current = null;
          stopPlayback(true);
          setLastOutcome(`Last call (${formatTimeNow()}): auto-cut at ${autoCutSec}s`);
          onSendCommand({ type: 'END_CALL' });
        }, Math.max(1, autoCutSec) * 1000);
      }

      if (autoPlay && clip?.url) {
        if (deviceConnected) {
          onSendCommand({ type: 'SET_AUDIO_ROUTE', audioRoute: phoneRoute });
        }
        const waitMs = Math.max(0, Math.min(10000, Math.round(delaySec * 1000)));
        if (waitMs === 0) {
          void applySinkAndPlay(true);
        } else {
          setPhase('waiting');
          setStatusMessage(`Call answered — playing in ${delaySec.toFixed(1)}s`);
          delayTimerRef.current = window.setTimeout(() => {
            delayTimerRef.current = null;
            void applySinkAndPlay(true);
          }, waitMs);
        }
      } else if (!clip?.url) {
        setLastOutcome(`Last call (${formatTimeNow()}): connected, no audio clip uploaded`);
      } else {
        setLastOutcome(`Last call (${formatTimeNow()}): connected, auto-play is unchecked`);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeCall?.id,
    activeCall?.state,
    autoPlay,
    autoCutEnabled,
    autoCutSec,
    clip?.url,
    delaySec,
    phoneRoute,
    deviceConnected,
  ]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      setPhase('error');
      setStatusMessage('Choose a valid audio file (.mp3, .wav, .ogg, or .m4a).');
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setPhase('error');
      setStatusMessage('Audio clip must be under 20 MB.');
      return;
    }
    stopPlayback();
    onSelectClip({ name: file.name, url: URL.createObjectURL(file) });
    setPhase('idle');
    setStatusMessage('Ready — shared with Call Queue too');
  };

  const handleClear = () => {
    stopPlayback();
    onClearClip();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleEnded = () => {
    const wasAutoTriggered =
      lastTriggeredCallIdRef.current !== null && activeCall?.state === 'ACTIVE';
    setPhase('done');
    setStatusMessage(
      wasAutoTriggered && autoHangup ? 'Finished — hanging up call' : 'Playback finished'
    );
    if (wasAutoTriggered && autoHangup) {
      clearTimers();
      onSendCommand({ type: 'END_CALL' });
    }
  };

  const handleRouteChange = (route: AudioRoute) => {
    setPhoneRoute(route);
    if (deviceConnected && activeCall && activeCall.state !== 'IDLE') {
      onSendCommand({ type: 'SET_AUDIO_ROUTE', audioRoute: route });
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Auto-play audio &amp; auto-cut
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Click Preview once after opening this tab so your browser permits autoplay when calls connect.
          </p>
        </div>
        <Headphones className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />
      </div>

      <audio
        ref={audioRef}
        src={clip?.url || undefined}
        onEnded={handleEnded}
        onError={() => {
          if (clip?.url) {
            setPhase('error');
            setStatusMessage('Audio file failed to load. Try a standard .mp3 or .wav file.');
          }
        }}
        preload="auto"
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload audio clip"
      />

      {!clip?.url ? (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full py-4 px-4 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
        >
          <Upload className="h-4 w-4 text-slate-600" />
          <span className="text-xs font-medium text-slate-800">
            Upload sound clip (.mp3, .wav, .m4a, .ogg)
          </span>
          <span className="text-[11px] text-slate-500">
            Available in both Dialer and Call Queue
          </span>
        </button>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="min-w-0 flex items-center gap-2">
              <Volume2 className="h-4 w-4 text-slate-700 shrink-0" />
              <span className="text-xs font-medium text-slate-900 truncate">
                {clip.name}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {phase === 'playing' || phase === 'waiting' ? (
                <button
                  type="button"
                  onClick={() => stopPlayback(false)}
                  aria-label="Stop playback"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 transition-colors"
                >
                  <Square className="h-3 w-3" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-audio-play-btn="true"
                  onClick={() =>
                    void applySinkAndPlay(activeCall?.state === 'ACTIVE')
                  }
                  aria-label={activeCall?.state === 'ACTIVE' ? 'Play now' : 'Preview sound clip'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 transition-colors"
                >
                  <Play className="h-3 w-3" />
                  <span>{activeCall?.state === 'ACTIVE' ? 'Play Now' : 'Preview'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleClear}
                aria-label="Remove sound clip"
                className="p-1.5 text-slate-500 hover:text-red-600 rounded-md hover:bg-slate-200/60 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {audioUnlocked
              ? 'Browser audio unlocked — plays from this computer when the call connects.'
              : 'Click Preview once (or click anywhere before dialing) to unlock autoplay in this tab.'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <label className="block">
          <span className="text-xs text-slate-600">Delay after answer</span>
          <div className="mt-1 flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={10}
              step={0.5}
              value={delaySec}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (Number.isFinite(val)) setDelaySec(Math.max(0, Math.min(10, val)));
              }}
              className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <span className="text-xs text-slate-500">sec</span>
          </div>
        </label>

        <label className="block">
          <span className="text-xs text-slate-600">Phone audio route</span>
          <select
            value={phoneRoute}
            onChange={(e) => handleRouteChange(e.target.value as AudioRoute)}
            className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            {ROUTE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {supportsSinkSelect && outputs.length > 0 && (
        <label className="block">
          <span className="text-xs text-slate-600">PC / Mac output device</span>
          <select
            value={selectedSinkId}
            onChange={(e) => setSelectedSinkId(e.target.value)}
            className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="">System default output</option>
            {outputs.map((device, index) => (
              <option key={device.deviceId || index} value={device.deviceId}>
                {device.label || `Audio output ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoPlay}
            onChange={(e) => setAutoPlay(e.target.checked)}
            className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
          />
          <span>Auto-play on answer</span>
        </label>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoHangup}
            onChange={(e) => setAutoHangup(e.target.checked)}
            className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
          />
          <span>Hang up when finished</span>
        </label>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoCutEnabled}
            onChange={(e) => setAutoCutEnabled(e.target.checked)}
            className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
          />
          <span>Auto-cut after</span>
          <input
            type="number"
            min={5}
            max={600}
            value={autoCutSec}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val)) setAutoCutSec(Math.max(5, Math.min(600, val)));
            }}
            aria-label="Auto-cut seconds"
            className="w-16 px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <span>sec</span>
        </label>
      </div>

      {(statusMessage || lastOutcome) && (
        <div className="space-y-0.5">
          {statusMessage && (
            <p
              className={`text-xs font-medium ${
                phase === 'error'
                  ? 'text-red-600'
                  : phase === 'playing' || phase === 'waiting'
                    ? 'text-emerald-700'
                    : 'text-slate-600'
              }`}
            >
              {statusMessage}
            </p>
          )}
          {lastOutcome && (
            <p className="text-[11px] text-slate-500 tabular-nums">{lastOutcome}</p>
          )}
        </div>
      )}
    </section>
  );
}
