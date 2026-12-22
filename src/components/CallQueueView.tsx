import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  SkipForward,
  Upload,
  Trash2,
  Volume2,
  FileSpreadsheet,
  Info,
  Download,
  Mic,
} from 'lucide-react';
import type {
  ActiveCall,
  AudioRoute,
  BulkCampaignJobPayload,
  BulkDtmfRecord,
  CommandPayload,
} from '../shared/types';
import { DEFAULT_FISH_TTS_MODEL, DEFAULT_FISH_VOICE_ID } from '../shared/voiceCatalog';
import { startDtmfListener, type DtmfListenerHandle } from '../lib/dtmfDetector';
import type { SharedAudioClip } from './AudioBridgeCard';

interface CallQueueViewProps {
  roomId: string;
  sessionToken: string;
  activeCall: ActiveCall | null;
  deviceConnected: boolean;
  dtmfRecords: BulkDtmfRecord[];
  onSendCommand: (command: CommandPayload) => void;
  clip: SharedAudioClip | null;
  onSelectClip: (clip: SharedAudioClip) => void;
  onClearClip: () => void;
  incomingCampaign: BulkCampaignJobPayload | null;
  onCampaignConsumed: () => void;
}

type QueueItemStatus =
  | 'pending'
  | 'dialing'
  | 'waiting'
  | 'playing'
  | 'completed'
  | 'no_answer'
  | 'skipped';

interface QueueItem {
  id: string;
  number: string;
  contactName: string;
  status: QueueItemStatus;
  durationSec: number;
  dtmfDigit?: string | null;
  dtmfLabel?: string | null;
}

const PHONE_REGEX = /^[0-9+*#,\-()\s]{3,32}$/;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_IMPORT_ROWS = 500;

function parseNumbersText(raw: string): Array<{ number: string; contactName: string }> {
  const results: Array<{ number: string; contactName: string }> = [];
  const lines = raw.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Support simple CSV row: number,name OR comma-separated numbers
    const parts = line.split(',').map((p) => p.trim().replace(/^["']|["']$/g, ''));
    if (parts.length >= 2 && PHONE_REGEX.test(parts[0]) && !PHONE_REGEX.test(parts[1])) {
      results.push({ number: parts[0], contactName: parts[1].slice(0, 60) });
      continue;
    }

    for (const piece of parts) {
      if (PHONE_REGEX.test(piece)) {
        results.push({ number: piece, contactName: '' });
      }
    }
    if (results.length >= MAX_IMPORT_ROWS) break;
  }

  return results.slice(0, MAX_IMPORT_ROWS);
}

const STATUS_LABEL: Record<QueueItemStatus, { text: string; cls: string }> = {
  pending: { text: 'Pending', cls: 'text-slate-500' },
  dialing: { text: 'Dialing', cls: 'text-blue-700 font-medium' },
  waiting: { text: 'Delaying', cls: 'text-amber-700 font-medium' },
  playing: { text: 'Playing', cls: 'text-emerald-700 font-medium' },
  completed: { text: 'Done', cls: 'text-emerald-700' },
  no_answer: { text: 'No answer', cls: 'text-amber-700' },
  skipped: { text: 'Skipped', cls: 'text-slate-400' },
};

export function CallQueueView({
  roomId,
  sessionToken,
  activeCall,
  deviceConnected,
  dtmfRecords,
  onSendCommand,
  clip,
  onSelectClip,
  onClearClip,
  incomingCampaign,
  onCampaignConsumed,
}: CallQueueViewProps) {
  const [pasteInput, setPasteInput] = useState('');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const [simSlot, setSimSlot] = useState<1 | 2>(1);
  const [delaySec, setDelaySec] = useState(1);
  const [autoCutSec, setAutoCutSec] = useState(35);
  const [ringTimeoutSec, setRingTimeoutSec] = useState(30);
  const [cooldownSec, setCooldownSec] = useState(5);
  const [hangupOnAudioEnd, setHangupOnAudioEnd] = useState(false);
  const [phoneRoute, setPhoneRoute] = useState<AudioRoute>('wired');
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedSinkId, setSelectedSinkId] = useState('');
  const [selectedInputId, setSelectedInputId] = useState('');
  const [supportsSinkSelect, setSupportsSinkSelect] = useState(false);

  const [dtmfEnabled, setDtmfEnabled] = useState(true);
  const [hangupOnDtmf, setHangupOnDtmf] = useState(true);
  const [label1, setLabel1] = useState('Interested');
  const [label2, setLabel2] = useState('Call back later');
  const [label3, setLabel3] = useState('Not interested');
  const [campaignName, setCampaignName] = useState('Bulk Broadcast');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const dtmfHandleRef = useRef<DtmfListenerHandle | null>(null);
  const campaignIdRef = useRef<string>('web-campaign');
  const campaignSourceRef = useRef<'web' | 'api'>('web');
  const dtmfLabelsRef = useRef<Record<string, string>>({});
  const capturedDtmfRef = useRef<{ digit: string; label: string; at: number } | null>(null);

  const currentItemIdRef = useRef<string | null>(null);
  const sawNonIdleRef = useRef(false);
  const answeredRef = useRef(false);
  const answeredAtRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  const ringTimerRef = useRef<number | null>(null);
  const playDelayTimerRef = useRef<number | null>(null);
  const autoCutTimerRef = useRef<number | null>(null);
  const cooldownTimerRef = useRef<number | null>(null);
  const itemsRef = useRef<QueueItem[]>([]);

  itemsRef.current = items;
  runningRef.current = running;
  dtmfLabelsRef.current = {
    '1': label1.trim() || 'Pressed 1',
    '2': label2.trim() || 'Pressed 2',
    '3': label3.trim() || 'Pressed 3',
  };

  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl || typeof audioEl.setSinkId !== 'function') return;
    setSupportsSinkSelect(true);
    const loadOutputs = async () => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        const list = await navigator.mediaDevices.enumerateDevices();
        setOutputs(list.filter((d) => d.kind === 'audiooutput'));
        setInputs(list.filter((d) => d.kind === 'audioinput'));
      } catch {
        // Ignore
      }
    };
    loadOutputs();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadOutputs);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadOutputs);
    };
  }, []);

  const clearTimers = () => {
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (playDelayTimerRef.current !== null) {
      window.clearTimeout(playDelayTimerRef.current);
      playDelayTimerRef.current = null;
    }
    if (autoCutTimerRef.current !== null) {
      window.clearTimeout(autoCutTimerRef.current);
      autoCutTimerRef.current = null;
    }
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
  };

  const stopDtmfListening = () => {
    dtmfHandleRef.current?.stop();
    dtmfHandleRef.current = null;
  };

  useEffect(() => {
    return () => {
      clearTimers();
      stopDtmfListening();
    };
  }, []);

  const stopAudio = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
  };

  const persistDtmfRecord = (
    item: QueueItem,
    status: 'completed' | 'no_answer' | 'skipped' | 'failed',
    durationSec: number,
    dtmf: { digit: string; label: string; at: number } | null
  ) => {
    fetch(`/api/rooms/${encodeURIComponent(roomId)}/records/dtmf`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
        'X-Requested-With': 'DialBridge',
      },
      body: JSON.stringify({
        campaignId: campaignIdRef.current,
        campaignName,
        number: item.number,
        contactName: item.contactName,
        simSlot,
        source: campaignSourceRef.current,
        status,
        dtmfDigit: dtmf?.digit || null,
        dtmfLabel: dtmf?.label || null,
        dtmfAt: dtmf?.at || null,
        durationSec,
      }),
    }).catch(() => {});
  };

  const updateItem = (id: string, patch: Partial<QueueItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const dialNextPending = () => {
    if (!runningRef.current) return;
    const next = itemsRef.current.find((it) => it.status === 'pending');
    if (!next) {
      setRunning(false);
      currentItemIdRef.current = null;
      setStatusNote('Queue finished — all numbers processed.');
      return;
    }

    currentItemIdRef.current = next.id;
    sawNonIdleRef.current = false;
    answeredRef.current = false;
    answeredAtRef.current = null;
    capturedDtmfRef.current = null;
    updateItem(next.id, { status: 'dialing', durationSec: 0, dtmfDigit: null, dtmfLabel: null });
    setStatusNote(`Dialing ${next.number} on SIM ${simSlot}...`);
    onSendCommand({
      type: 'PLACE_CALL',
      number: next.number,
      contactName: next.contactName,
      simSlot,
    });

    ringTimerRef.current = window.setTimeout(() => {
      if (!answeredRef.current && currentItemIdRef.current === next.id) {
        updateItem(next.id, { status: 'no_answer' });
        setStatusNote(`No answer from ${next.number} — ending call.`);
        onSendCommand({ type: 'END_CALL' });
      }
    }, Math.max(10, ringTimeoutSec) * 1000);
  };

  const playClipForQueue = async (itemId: string) => {
    const el = audioRef.current;
    if (!el || !clip?.url) return;
    try {
      if (selectedSinkId && typeof el.setSinkId === 'function') {
        await el.setSinkId(selectedSinkId);
      }
      el.currentTime = 0;
      await el.play();
      updateItem(itemId, { status: 'playing' });
      setStatusNote('Playing sound clip into call audio path...');
    } catch {
      setError('Browser blocked autoplay. Click Preview once before starting the queue.');
    }
  };

  // Drive queue transitions from real server activeCall state
  useEffect(() => {
    const activeId = currentItemIdRef.current;
    if (!activeId) return;

    if (activeCall && activeCall.state !== 'IDLE') {
      sawNonIdleRef.current = true;
    }

    if (activeCall?.state === 'ACTIVE' && !answeredRef.current) {
      answeredRef.current = true;
      answeredAtRef.current = Date.now();
      if (ringTimerRef.current !== null) {
        window.clearTimeout(ringTimerRef.current);
        ringTimerRef.current = null;
      }

      onSendCommand({ type: 'SET_AUDIO_ROUTE', audioRoute: phoneRoute });

      // Start Goertzel DTMF listener on blue cable #2 to catch caller 1/2/3 press
      if (dtmfEnabled) {
        stopDtmfListening();
        void startDtmfListener({
          deviceId: selectedInputId || undefined,
          onDigit: (digit) => {
            if (currentItemIdRef.current !== activeId || capturedDtmfRef.current) return;
            const mappedLabel = dtmfLabelsRef.current[digit] || `Pressed ${digit}`;
            const now = Date.now();
            capturedDtmfRef.current = { digit, label: mappedLabel, at: now };
            updateItem(activeId, { dtmfDigit: digit, dtmfLabel: mappedLabel });
            setStatusNote(`Caller pressed ${digit} (${mappedLabel})`);
            if (hangupOnDtmf) {
              stopAudio();
              onSendCommand({ type: 'END_CALL' });
            }
          },
        })
          .then((handle) => {
            dtmfHandleRef.current = handle;
          })
          .catch(() => {
            setStatusNote('Answered — mic input unavailable for keypad detection.');
          });
      }

      // Guaranteed auto-cut timer XX seconds after answer
      autoCutTimerRef.current = window.setTimeout(() => {
        if (currentItemIdRef.current === activeId) {
          stopAudio();
          setStatusNote(`Auto-cut reached (${autoCutSec}s) — hanging up.`);
          onSendCommand({ type: 'END_CALL' });
        }
      }, Math.max(5, autoCutSec) * 1000);

      if (clip?.url) {
        const waitMs = Math.max(0, Math.min(10000, Math.round(delaySec * 1000)));
        if (waitMs === 0) {
          void playClipForQueue(activeId);
        } else {
          updateItem(activeId, { status: 'waiting' });
          setStatusNote(`Answered — playing clip in ${delaySec.toFixed(1)}s`);
          playDelayTimerRef.current = window.setTimeout(() => {
            if (currentItemIdRef.current === activeId) {
              void playClipForQueue(activeId);
            }
          }, waitMs);
        }
      } else {
        setStatusNote(`Call answered — will auto-cut in ${autoCutSec}s.`);
      }
      return;
    }

    if ((!activeCall || activeCall.state === 'IDLE') && sawNonIdleRef.current) {
      const wasAnswered = answeredRef.current;
      const elapsed =
        answeredAtRef.current !== null
          ? Math.max(0, Math.round((Date.now() - answeredAtRef.current) / 1000))
          : 0;
      const finishedItem = itemsRef.current.find((i) => i.id === activeId);

      if (ringTimerRef.current !== null) {
        window.clearTimeout(ringTimerRef.current);
        ringTimerRef.current = null;
      }
      if (playDelayTimerRef.current !== null) {
        window.clearTimeout(playDelayTimerRef.current);
        playDelayTimerRef.current = null;
      }
      if (autoCutTimerRef.current !== null) {
        window.clearTimeout(autoCutTimerRef.current);
        autoCutTimerRef.current = null;
      }
      stopAudio();
      stopDtmfListening();

      const recordedDtmf = capturedDtmfRef.current;
      if (finishedItem) {
        if (wasAnswered) {
          updateItem(activeId, {
            status: 'completed',
            durationSec: elapsed,
            dtmfDigit: recordedDtmf?.digit || null,
            dtmfLabel: recordedDtmf?.label || null,
          });
          persistDtmfRecord(finishedItem, 'completed', elapsed, recordedDtmf);
        } else if (finishedItem.status === 'dialing') {
          updateItem(activeId, { status: 'no_answer', durationSec: 0 });
          persistDtmfRecord(finishedItem, 'no_answer', 0, null);
        }
      }
      capturedDtmfRef.current = null;

      currentItemIdRef.current = null;
      sawNonIdleRef.current = false;
      answeredRef.current = false;
      answeredAtRef.current = null;

      if (runningRef.current) {
        setStatusNote(`Waiting ${cooldownSec}s before next number...`);
        cooldownTimerRef.current = window.setTimeout(() => {
          cooldownTimerRef.current = null;
          dialNextPending();
        }, Math.max(2, cooldownSec) * 1000);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCall?.state, activeCall?.id]);

  const handleAudioEnded = () => {
    const activeId = currentItemIdRef.current;
    if (!activeId || !hangupOnAudioEnd) return;
    setStatusNote('Sound finished — hanging up call.');
    if (autoCutTimerRef.current !== null) {
      window.clearTimeout(autoCutTimerRef.current);
      autoCutTimerRef.current = null;
    }
    onSendCommand({ type: 'END_CALL' });
  };

  const handleAddNumbers = () => {
    setError('');
    const parsed = parseNumbersText(pasteInput);
    if (parsed.length === 0) {
      setError('Paste at least one valid phone number (one per line or comma-separated).');
      return;
    }
    const created: QueueItem[] = parsed.map((row) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      number: row.number,
      contactName: row.contactName,
      status: 'pending',
      durationSec: 0,
    }));
    setItems((prev) => [...prev, ...created].slice(0, MAX_IMPORT_ROWS));
    setPasteInput('');
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    if (file.size > 2 * 1024 * 1024) {
      setError('CSV/TXT file must be under 2 MB.');
      return;
    }
    const text = await file.text();
    const parsed = parseNumbersText(text);
    if (parsed.length === 0) {
      setError('No valid phone numbers found in that file.');
      return;
    }
    const created: QueueItem[] = parsed.map((row) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      number: row.number,
      contactName: row.contactName,
      status: 'pending',
      durationSec: 0,
    }));
    setItems((prev) => [...prev, ...created].slice(0, MAX_IMPORT_ROWS));
    if (csvInputRef.current) csvInputRef.current.value = '';
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      setError('Select a valid audio file (.mp3, .wav, .m4a, .ogg).');
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setError('Audio clip must be under 20 MB.');
      return;
    }
    setError('');
    onSelectClip({ name: file.name, url: URL.createObjectURL(file) });
  };

  const handleStart = () => {
    setError('');
    if (!deviceConnected) {
      setError('Connect your Android phone (or Phone Tester) before starting the queue.');
      return;
    }
    if (!items.some((it) => it.status === 'pending')) {
      setError('Add at least one pending phone number to the queue.');
      return;
    }
    // Unlock audio element synchronously inside click gesture when a clip is loaded
    const el = audioRef.current;
    if (el && clip?.url) {
      const prevMuted = el.muted;
      el.muted = true;
      el.play()
        .then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = prevMuted;
        })
        .catch(() => {
          el.muted = prevMuted;
        });
    }
    runningRef.current = true;
    setRunning(true);
    dialNextPending();
  };

  const handlePause = () => {
    runningRef.current = false;
    setRunning(false);
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    setStatusNote('Queue paused after current call.');
  };

  // Execute bulk broadcast campaigns dispatched from third-party API
  useEffect(() => {
    if (!incomingCampaign) return;
    const job = incomingCampaign;
    onCampaignConsumed();
    void (async () => {
      campaignIdRef.current = job.campaignId;
      campaignSourceRef.current = 'api';
      setCampaignName(job.campaignName);
      setSimSlot(job.simSlot);
      setDelaySec(job.delaySec);
      setAutoCutSec(job.autoCutSec);
      setRingTimeoutSec(job.ringTimeoutSec);
      setCooldownSec(job.cooldownSec);
      setHangupOnDtmf(job.hangupOnDtmf);
      if (job.dtmfLabels['1']) setLabel1(job.dtmfLabels['1']);
      if (job.dtmfLabels['2']) setLabel2(job.dtmfLabels['2']);
      if (job.dtmfLabels['3']) setLabel3(job.dtmfLabels['3']);
      setDtmfEnabled(true);

      if (job.messageText) {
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
              text: job.messageText,
              voiceId: job.voiceId || DEFAULT_FISH_VOICE_ID,
              model: job.ttsModel || DEFAULT_FISH_TTS_MODEL,
            }),
          });
          if (res.ok) {
            const blob = await res.blob();
            onSelectClip({ name: `${job.campaignName}.mp3`, url: URL.createObjectURL(blob) });
          }
        } catch {
          // Proceed with existing clip if TTS unavailable
        }
      }

      const queued: QueueItem[] = job.contacts.map((c, idx) => ({
        id: `${job.campaignId}-${idx}-${Date.now()}`,
        number: c.number,
        contactName: c.contactName,
        status: 'pending',
        durationSec: 0,
      }));
      itemsRef.current = queued;
      setItems(queued);
      runningRef.current = true;
      setRunning(true);
      setStatusNote(`API campaign "${job.campaignName}" started (${queued.length} contacts).`);
      window.setTimeout(() => dialNextPending(), 250);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingCampaign]);

  const handleStopAndHangup = () => {
    runningRef.current = false;
    setRunning(false);
    clearTimers();
    stopAudio();
    stopDtmfListening();
    if (currentItemIdRef.current) {
      updateItem(currentItemIdRef.current, { status: 'skipped' });
      currentItemIdRef.current = null;
    }
    if (activeCall && activeCall.state !== 'IDLE') {
      onSendCommand({ type: 'END_CALL' });
    }
    setStatusNote('Queue stopped.');
  };

  const handleExportDtmfCsv = () => {
    const header = 'timestamp,campaign,number,name,status,dtmf_digit,dtmf_label,duration_sec,source';
    const rows = dtmfRecords.map((r) =>
      [
        new Date(r.timestamp).toISOString(),
        `"${r.campaignName.replace(/"/g, '""')}"`,
        `"${r.number.replace(/"/g, '""')}"`,
        `"${r.contactName.replace(/"/g, '""')}"`,
        r.status,
        r.dtmfDigit || '',
        `"${(r.dtmfLabel || '').replace(/"/g, '""')}"`,
        r.durationSec,
        r.source,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `dialbridge-dtmf-results-${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleSkip = () => {
    const activeId = currentItemIdRef.current;
    if (!activeId) return;
    clearTimers();
    stopAudio();
    updateItem(activeId, { status: 'skipped' });
    onSendCommand({ type: 'END_CALL' });
    currentItemIdRef.current = null;
    answeredRef.current = false;
    if (runningRef.current) {
      cooldownTimerRef.current = window.setTimeout(() => dialNextPending(), 2500);
    }
  };

  const pendingCount = items.filter((i) => i.status === 'pending').length;
  const doneCount = items.filter((i) => i.status === 'completed').length;

  return (
    <div className="space-y-6">
      <audio
        ref={audioRef}
        src={clip?.url || undefined}
        onEnded={handleAudioEnded}
        preload="auto"
      />

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Input & Timing Settings */}
        <div className="xl:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">
                1. Add phone numbers
              </h2>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Import CSV / TXT</span>
              </button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                onChange={(e) => void handleCsvUpload(e)}
                className="hidden"
              />
            </div>

            <textarea
              rows={4}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              placeholder={'+919876543210, Rahul\n+919811122233, Priya\n+15550148920'}
              aria-label="Phone numbers list"
              className="w-full px-3.5 py-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <button
              type="button"
              onClick={handleAddNumbers}
              className="w-full py-2 px-4 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
            >
              Add to Queue
            </button>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              2. Sound &amp; auto-cut settings
            </h2>

            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              onChange={handleAudioUpload}
              className="hidden"
            />

            {!clip?.url ? (
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="w-full py-3 px-4 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 transition-colors flex items-center justify-center gap-2 text-xs font-medium text-slate-800"
              >
                <Upload className="h-4 w-4 text-slate-600" />
                <span>Upload sound (.mp3, .wav, .m4a)</span>
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="min-w-0 flex items-center gap-2">
                  <Volume2 className="h-4 w-4 text-slate-700 shrink-0" />
                  <span className="text-xs font-medium text-slate-900 truncate">
                    {clip.name}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (audioRef.current) {
                        void audioRef.current.play().catch(() => {
                          setError('Could not play sound preview.');
                        });
                      }
                    }}
                    className="px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopAudio();
                      onClearClip();
                    }}
                    aria-label="Remove sound clip"
                    className="p-1 text-slate-500 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-600">SIM slot</span>
                <select
                  value={simSlot}
                  onChange={(e) => setSimSlot(e.target.value === '2' ? 2 : 1)}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value={1}>SIM 1</option>
                  <option value={2}>SIM 2</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs text-slate-600">Phone audio route</span>
                <select
                  value={phoneRoute}
                  onChange={(e) => setPhoneRoute(e.target.value as AudioRoute)}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="wired">3.5mm / USB Cable</option>
                  <option value="bluetooth">Bluetooth HFP</option>
                  <option value="speaker">Phone Speaker</option>
                  <option value="earpiece">Earpiece</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs text-slate-600">Play delay (sec)</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  value={delaySec}
                  onChange={(e) => setDelaySec(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block">
                <span className="text-xs text-slate-600">Auto-cut after (sec)</span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={autoCutSec}
                  onChange={(e) => setAutoCutSec(Math.max(5, Math.min(600, Number(e.target.value) || 25)))}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block">
                <span className="text-xs text-slate-600">Ring timeout (sec)</span>
                <input
                  type="number"
                  min={10}
                  max={90}
                  value={ringTimeoutSec}
                  onChange={(e) => setRingTimeoutSec(Math.max(10, Math.min(90, Number(e.target.value) || 30)))}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block">
                <span className="text-xs text-slate-600">Gap between calls (sec)</span>
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={cooldownSec}
                  onChange={(e) => setCooldownSec(Math.max(2, Math.min(60, Number(e.target.value) || 5)))}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>
            </div>

            {supportsSinkSelect && outputs.length > 0 && (
              <label className="block">
                <span className="text-xs text-slate-600">Mac / PC output device</span>
                <select
                  value={selectedSinkId}
                  onChange={(e) => setSelectedSinkId(e.target.value)}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="">System default output</option>
                  {outputs.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Audio output ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={hangupOnAudioEnd}
                onChange={(e) => setHangupOnAudioEnd(e.target.checked)}
                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              <span>Hang up immediately when sound ends</span>
            </label>
          </section>

          {/* 3. DTMF Keypad Response Recorder (Press 1 / 2 / 3) */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mic className="h-4 w-4 text-emerald-700 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Record caller button press (1 / 2 / 3)
                </h2>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dtmfEnabled}
                  onChange={(e) => setDtmfEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>Enable</span>
              </label>
            </div>

            {dtmfEnabled && (
              <>
                <label className="block">
                  <span className="text-xs text-slate-600">Caller audio input (blue cable #2)</span>
                  <select
                    value={selectedInputId}
                    onChange={(e) => setSelectedInputId(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <option value="">System default mic</option>
                    {inputs.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Audio input ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="text-[11px] font-mono text-slate-500">Key 1 label</span>
                    <input
                      type="text"
                      value={label1}
                      onChange={(e) => setLabel1(e.target.value)}
                      className="mt-0.5 w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-mono text-slate-500">Key 2 label</span>
                    <input
                      type="text"
                      value={label2}
                      onChange={(e) => setLabel2(e.target.value)}
                      className="mt-0.5 w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-mono text-slate-500">Key 3 label</span>
                    <input
                      type="text"
                      value={label3}
                      onChange={(e) => setLabel3(e.target.value)}
                      className="mt-0.5 w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded"
                    />
                  </label>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hangupOnDtmf}
                    onChange={(e) => setHangupOnDtmf(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900"
                  />
                  <span>Hang up as soon as caller presses a key</span>
                </label>
              </>
            )}
          </section>

          {/* Compact Mac mini Audio Bridge note */}
          <section className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Info className="h-4 w-4 text-slate-600 shrink-0" />
              <span>Mac mini audio bridge note</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              macOS cannot natively act as a Bluetooth HFP headset for an Android phone. To send clear sound from your Mac mini into the phone&apos;s call mic, use a <strong>TRRS 3.5mm audio splitter cable</strong> (or USB audio adapter) connecting Mac headphone-out to the Android phone&apos;s mic-in, and pick that output above.
            </p>
          </section>
        </div>

        {/* Right: Runner & Queue List */}
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500 tabular-nums">
                {pendingCount} pending · {doneCount} completed · {items.length} total
              </p>
              <p className="mt-0.5 text-sm font-semibold text-slate-900">
                {statusNote || (running ? 'Queue running...' : 'Ready to run campaign')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!running ? (
                <button
                  type="button"
                  onClick={handleStart}
                  disabled={pendingCount === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Start Queue</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePause}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-amber-100 rounded-lg hover:bg-amber-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </button>
              )}
              {currentItemIdRef.current && (
                <button
                  type="button"
                  onClick={handleSkip}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  <span>Skip</span>
                </button>
              )}
              {(running || currentItemIdRef.current) && (
                <button
                  type="button"
                  onClick={handleStopAndHangup}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop</span>
                </button>
              )}
              {items.some((i) => i.status !== 'pending') && !running && (
                <button
                  type="button"
                  onClick={() => setItems((prev) => prev.filter((i) => i.status === 'pending'))}
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Clear Done
                </button>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {items.length === 0 ? (
              <div className="p-12 text-center">
                <h3 className="text-sm font-semibold text-slate-900">Queue is empty</h3>
                <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                  Paste numbers or import a CSV/TXT file on the left, attach your sound clip, set your auto-cut timer, and click Start Queue.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-3 px-5">#</th>
                      <th className="py-3 px-4">Number</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Button</th>
                      <th className="py-3 px-4 text-right">Duration</th>
                      <th className="py-3 px-5 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {items.map((item, idx) => {
                      const meta = STATUS_LABEL[item.status];
                      return (
                        <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                          <td className="py-2.5 px-5 font-mono text-xs text-slate-400 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-4">
                            <p className="font-mono text-xs font-medium text-slate-900 tabular-nums">
                              {item.number}
                            </p>
                            {item.contactName && (
                              <p className="text-[11px] text-slate-500">{item.contactName}</p>
                            )}
                          </td>
                          <td className={`py-2.5 px-4 text-xs ${meta.cls}`}>
                            {meta.text}
                          </td>
                          <td className="py-2.5 px-4 text-xs">
                            {item.dtmfDigit ? (
                              <span className="font-semibold text-emerald-700">
                                {item.dtmfDigit} · {item.dtmfLabel}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                            {item.durationSec > 0 ? `${item.durationSec}s` : '—'}
                          </td>
                          <td className="py-2.5 px-5 text-right">
                            <button
                              type="button"
                              disabled={item.id === currentItemIdRef.current}
                              onClick={() =>
                                setItems((prev) => prev.filter((it) => it.id !== item.id))
                              }
                              aria-label={`Remove ${item.number}`}
                              className="p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30 rounded"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {dtmfRecords.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Recorded Keypad Responses ({dtmfRecords.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Saved automatically and forwarded to your webhook as <span className="font-mono">call.dtmf</span>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportDtmfCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 text-xs">
                {dtmfRecords.slice(0, 30).map((r) => (
                  <div key={r.id} className="px-5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-mono font-medium text-slate-900">{r.number}</span>
                      {r.contactName && <span className="text-slate-500"> · {r.contactName}</span>}
                    </div>
                    <span className={r.dtmfDigit ? 'font-semibold text-emerald-700' : 'text-slate-400'}>
                      {r.dtmfDigit ? `Pressed ${r.dtmfDigit} (${r.dtmfLabel})` : r.status}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
