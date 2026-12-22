import { useEffect, useState } from 'react';
import {
  Phone,
  PhoneOff,
  PhoneIncoming,
  Mic,
  MicOff,
  Volume2,
  Pause,
  Play,
  Delete,
  Smartphone,
  RefreshCw,
  ArrowUpRight,
  ArrowDownLeft,
  GitMerge,
} from 'lucide-react';
import type {
  ActiveCall,
  BridgeEventLog,
  CallLogEntry,
  CommandPayload,
  DeviceInfo,
} from '../shared/types';
import { playDtmfTone } from '../lib/audio';
import { AudioBridgeCard, type SharedAudioClip } from './AudioBridgeCard';

interface DialerViewProps {
  device: DeviceInfo | null;
  activeCall: ActiveCall | null;
  callLogs: CallLogEntry[];
  events: BridgeEventLog[];
  onSendCommand: (command: CommandPayload) => void;
  onOpenPair: () => void;
  onOpenTester: () => void;
  clip: SharedAudioClip | null;
  onSelectClip: (clip: SharedAudioClip) => void;
  onClearClip: () => void;
}

const KEYPAD: Array<{ digit: string; letters: string }> = [
  { digit: '1', letters: '' },
  { digit: '2', letters: 'ABC' },
  { digit: '3', letters: 'DEF' },
  { digit: '4', letters: 'GHI' },
  { digit: '5', letters: 'JKL' },
  { digit: '6', letters: 'MNO' },
  { digit: '7', letters: 'PQRS' },
  { digit: '8', letters: 'TUV' },
  { digit: '9', letters: 'WXYZ' },
  { digit: '*', letters: '' },
  { digit: '0', letters: '+' },
  { digit: '#', letters: '' },
];

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatClockTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function DialerView({
  device,
  activeCall,
  callLogs,
  events,
  onSendCommand,
  onOpenPair,
  onOpenTester,
  clip,
  onSelectClip,
  onClearClip,
}: DialerViewProps) {
  const [dialInput, setDialInput] = useState('');
  const [simSlot, setSimSlot] = useState<1 | 2>(1);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!activeCall || activeCall.answeredAt === null) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.floor((Date.now() - activeCall.answeredAt!) / 1000));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [activeCall]);

  const handleDigit = (digit: string) => {
    playDtmfTone(digit);
    setFormError('');
    if (activeCall && (activeCall.state === 'ACTIVE' || activeCall.state === 'HOLD')) {
      if (/^[0-9*#]$/.test(digit)) {
        onSendCommand({ type: 'SEND_DTMF', digit });
      }
      return;
    }
    setDialInput((prev) => (prev.length < 24 ? prev + digit : prev));
  };

  const handlePlaceCall = () => {
    const cleaned = dialInput.trim();
    if (!cleaned) {
      setFormError('Enter a phone number to dial.');
      return;
    }
    if (!/^[0-9+*#,\-()\s]{1,32}$/.test(cleaned)) {
      setFormError('Use digits and standard symbols (+, *, #, -).');
      return;
    }
    setFormError('');
    onSendCommand({
      type: 'PLACE_CALL',
      number: cleaned,
      simSlot,
    });
  };

  const isCallInProgress = Boolean(activeCall && activeCall.state !== 'IDLE');
  const recentNumbers = callLogs.slice(0, 4);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Primary Column: Call State & Dialpad */}
      <div className="xl:col-span-7 space-y-6">
        {/* Live Call Control Surface */}
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          {!activeCall || activeCall.state === 'IDLE' ? (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Line status · {device?.connected ? 'Ready for carrier calls' : 'Waiting for paired phone'}
                </p>
                <h2 className="mt-1 text-xl font-semibold text-slate-900 tracking-tight">
                  {device?.connected
                    ? `Controlling ${device.name}`
                    : 'Connect your Android phone to control calls'}
                </h2>
                <p className="mt-1 text-sm text-slate-600 max-w-xl">
                  Outgoing numbers are dialed through your phone&apos;s normal SIM card. Incoming calls appear here immediately so you can answer or reject from your desk.
                </p>
              </div>
              {!device?.connected && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenTester}
                    className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    Try Phone Tester
                  </button>
                  <button
                    type="button"
                    onClick={onOpenPair}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                  >
                    Pair APK
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                    {activeCall.state === 'RINGING_INCOMING' ? (
                      <PhoneIncoming className="h-3.5 w-3.5 text-emerald-700" />
                    ) : (
                      <Phone className="h-3.5 w-3.5 text-slate-700" />
                    )}
                    <span>
                      {activeCall.state === 'RINGING_INCOMING' && 'Incoming SIM call'}
                      {activeCall.state === 'DIALING' && 'Dialing on phone'}
                      {activeCall.state === 'ACTIVE' && 'Call active'}
                      {activeCall.state === 'HOLD' && 'On hold'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">SIM {activeCall.simSlot}</span>
                    {activeCall.answeredAt !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-900 font-semibold">
                          {formatDuration(elapsedSec)}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums tracking-tight">
                    {activeCall.number}
                  </p>
                  {activeCall.contactName && (
                    <p className="text-sm text-slate-600">{activeCall.contactName}</p>
                  )}
                </div>

                {activeCall.state === 'RINGING_INCOMING' ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSendCommand({ type: 'ANSWER_CALL' })}
                      className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Phone className="h-4 w-4" />
                      <span>Answer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSendCommand({ type: 'REJECT_CALL' })}
                      className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
                    >
                      <PhoneOff className="h-4 w-4" />
                      <span>Reject</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSendCommand({ type: 'END_CALL' })}
                    className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
                  >
                    <PhoneOff className="h-4 w-4" />
                    <span>End Call</span>
                  </button>
                )}
              </div>

              {(activeCall.state === 'ACTIVE' || activeCall.state === 'HOLD') && (
                <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() =>
                      onSendCommand({ type: 'SET_MUTE', enabled: !activeCall.muted })
                    }
                    className={`flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      activeCall.muted
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {activeCall.muted ? (
                      <MicOff className="h-3.5 w-3.5" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    <span>{activeCall.muted ? 'Muted' : 'Mute'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onSendCommand({ type: 'SET_SPEAKER', enabled: !activeCall.speaker })
                    }
                    className={`flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      activeCall.speaker
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Speaker</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onSendCommand({ type: 'SET_HOLD', enabled: !activeCall.onHold })
                    }
                    className={`flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      activeCall.onHold
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {activeCall.onHold ? (
                      <Play className="h-3.5 w-3.5" />
                    ) : (
                      <Pause className="h-3.5 w-3.5" />
                    )}
                    <span>{activeCall.onHold ? 'Resume' : 'Hold'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSendCommand({ type: 'MERGE_CALLS' })}
                    title="Merge active call and held call into a 3-way carrier conference"
                    className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 bg-slate-100 text-slate-700 hover:bg-slate-200"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    <span>Merge 3-Way</span>
                  </button>

                  {activeCall.lastDtmf && (
                    <span className="ml-auto text-xs text-slate-500 font-mono tabular-nums">
                      Last tone: {activeCall.lastDtmf}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Tactile SIM Dialpad */}
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-5">
            <h3 className="text-sm font-semibold text-slate-900">
              {activeCall && (activeCall.state === 'ACTIVE' || activeCall.state === 'HOLD')
                ? 'In-call DTMF keypad'
                : 'Direct SIM dialpad'}
            </h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Select SIM slot">
              <button
                type="button"
                onClick={() => setSimSlot(1)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  simSlot === 1
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                SIM 1
              </button>
              <button
                type="button"
                onClick={() => setSimSlot(2)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  simSlot === 2
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                SIM 2
              </button>
            </div>
          </div>

          <div className="relative mb-5">
            <input
              type="tel"
              value={dialInput}
              onChange={(e) => {
                setFormError('');
                setDialInput(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isCallInProgress) {
                  handlePlaceCall();
                }
              }}
              placeholder="Enter phone number, e.g. +1 555 014 8920"
              aria-label="Phone number to dial"
              className="w-full h-14 px-4 pr-12 font-mono text-xl tabular-nums tracking-wide text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
            />
            {dialInput && (
              <button
                type="button"
                onClick={() => setDialInput((prev) => prev.slice(0, -1))}
                aria-label="Backspace digit"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200/70 transition-colors"
              >
                <Delete className="h-5 w-5" />
              </button>
            )}
          </div>

          {formError && (
            <p className="mb-4 text-xs font-medium text-red-600">{formError}</p>
          )}

          <div className="grid grid-cols-3 gap-2.5 max-w-md mx-auto">
            {KEYPAD.map((key) => (
              <button
                key={key.digit}
                type="button"
                onClick={() => handleDigit(key.digit)}
                className="h-14 flex flex-col items-center justify-center rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 active:scale-[0.98] transition-all text-slate-900"
              >
                <span className="font-mono text-xl font-semibold leading-none tabular-nums">
                  {key.digit}
                </span>
                {key.letters && (
                  <span className="mt-1 text-[10px] font-medium tracking-widest text-slate-400">
                    {key.letters}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-center gap-3 max-w-md mx-auto">
            <button
              type="button"
              onClick={() => {
                playDtmfTone('0');
                setDialInput((prev) => (prev.startsWith('+') ? prev : `+${prev}`));
              }}
              className="px-4 py-3 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              Add +
            </button>
            <button
              type="button"
              disabled={isCallInProgress}
              onClick={handlePlaceCall}
              className={`flex-1 flex items-center justify-center gap-2 py-3 px-6 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                isCallInProgress
                  ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  : 'bg-emerald-700 text-white hover:bg-emerald-800'
              }`}
            >
              <Phone className="h-4 w-4" />
              <span>Call via SIM {simSlot}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Secondary Column: Device Info, Quick Redial, Command Log */}
      <div className="xl:col-span-5 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700 shrink-0">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {device ? device.name : 'No Android device paired'}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {device
                    ? `${device.androidVersion} · ${device.isVirtual ? 'Phone Tester' : 'Physical APK'}`
                    : 'Pair your phone or open the tester'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSendCommand({ type: 'SYNC_LOGS' })}
              disabled={!device?.connected}
              aria-label="Sync call logs from phone"
              className="p-2 text-slate-500 hover:text-slate-900 disabled:opacity-40 rounded-lg hover:bg-slate-100 transition-colors"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          <dl className="mt-5 grid grid-cols-3 gap-4 pt-4 border-t border-slate-100">
            <div>
              <dt className="text-xs text-slate-500">Status</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-900">
                {device?.connected ? 'Connected' : 'Offline'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Battery</dt>
              <dd className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900">
                {device ? `${device.batteryLevel}%` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Dialer role</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-900">
                {device ? (device.isDefaultDialer ? 'Full' : 'Basic') : '—'}
              </dd>
            </div>
          </dl>
        </section>

        <AudioBridgeCard
          activeCall={activeCall}
          deviceConnected={Boolean(device?.connected)}
          onSendCommand={onSendCommand}
          clip={clip}
          onSelectClip={onSelectClip}
          onClearClip={onClearClip}
        />

        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Quick redial</h3>
          {recentNumbers.length === 0 ? (
            <p className="text-sm text-slate-500">
              Recent calls synced from your Android phone will appear here for one-click dialing.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentNumbers.map((entry) => (
                <li
                  key={entry.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
                      {entry.direction === 'outgoing' ? (
                        <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ArrowDownLeft
                          className={`h-3.5 w-3.5 shrink-0 ${
                            entry.direction === 'missed' || entry.direction === 'rejected'
                              ? 'text-red-600'
                              : 'text-emerald-700'
                          }`}
                        />
                      )}
                      <span className="truncate font-mono tabular-nums">
                        {entry.number}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {entry.contactName ? `${entry.contactName} · ` : ''}
                      {entry.direction} · {formatDuration(entry.durationSec)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isCallInProgress}
                    onClick={() => {
                      setDialInput(entry.number);
                      onSendCommand({
                        type: 'PLACE_CALL',
                        number: entry.number,
                        contactName: entry.contactName,
                        simSlot,
                      });
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                  >
                    Call
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Bridge activity</h3>
          {events.length === 0 ? (
            <p className="text-sm text-slate-500">No commands exchanged yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
              {events.slice(0, 12).map((evt) => (
                <li key={evt.id} className="py-2 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900">
                      {evt.action}
                      <span className="ml-1.5 font-normal text-slate-500">
                        · {evt.source}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 truncate">{evt.detail}</p>
                  </div>
                  <time className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                    {formatClockTime(evt.timestamp)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
