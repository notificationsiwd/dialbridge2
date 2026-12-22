import { useEffect, useRef, useState } from 'react';
import { X, Smartphone, PhoneIncoming, Phone, PhoneOff, ListPlus, MessageSquarePlus } from 'lucide-react';
import type { ActiveCall, CallState, CommandPayload, DeviceEventPayload, ServerToClientMessage } from '../shared/types';

interface VirtualPhonePanelProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  pairingCode: string;
}

export function VirtualPhonePanel({
  open,
  onClose,
  roomId,
  pairingCode,
}: VirtualPhonePanelProps) {
  const [paired, setPaired] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [incomingNumber, setIncomingNumber] = useState('+1 555 019 4420');
  const [incomingName, setIncomingName] = useState('Maya Patel');
  const [incomingSmsBody, setIncomingSmsBody] = useState('Hello! Testing incoming SMS webhook.');
  const [phoneState, setPhoneState] = useState<CallState>('IDLE');
  const [phoneCall, setPhoneCall] = useState<ActiveCall | null>(null);
  const [lastCommand, setLastCommand] = useState('Waiting for command');
  const [autoAnswer, setAutoAnswer] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const stateRef = useRef<CallState>('IDLE');
  const activeCallRef = useRef<{ number: string; contactName: string; direction: 'incoming' | 'outgoing'; muted: boolean; speaker: boolean; onHold: boolean; simSlot: number } | null>(null);

  const sendDeviceEvent = (event: DeviceEventPayload) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'DEVICE_EVENT', event }));
    }
  };

  const handleIncomingCommand = (cmd: CommandPayload) => {
    setLastCommand(
      `${cmd.type}${cmd.number ? ` · ${cmd.number}` : cmd.digit ? ` · ${cmd.digit}` : cmd.audioRoute ? ` · ${cmd.audioRoute}` : ''}`
    );

    if (cmd.type === 'PLACE_CALL' && cmd.number) {
      const next = {
        number: cmd.number,
        contactName: cmd.contactName || '',
        direction: 'outgoing' as const,
        muted: false,
        speaker: false,
        onHold: false,
        simSlot: cmd.simSlot === 2 ? 2 : 1,
      };
      activeCallRef.current = next;
      stateRef.current = 'DIALING';
      setPhoneState('DIALING');
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...next, state: 'DIALING' },
      });
      if (autoAnswer) {
        window.setTimeout(() => {
          if (stateRef.current === 'DIALING' && activeCallRef.current) {
            stateRef.current = 'ACTIVE';
            setPhoneState('ACTIVE');
            sendDeviceEvent({
              type: 'CALL_STATE',
              call: { ...activeCallRef.current, state: 'ACTIVE' },
            });
          }
        }, 1200);
      }
      return;
    }

    if (cmd.type === 'ANSWER_CALL' && activeCallRef.current && stateRef.current === 'RINGING_INCOMING') {
      stateRef.current = 'ACTIVE';
      setPhoneState('ACTIVE');
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...activeCallRef.current, state: 'ACTIVE' },
      });
      return;
    }

    if (cmd.type === 'REJECT_CALL' && activeCallRef.current) {
      const prev = activeCallRef.current;
      activeCallRef.current = null;
      stateRef.current = 'IDLE';
      setPhoneState('IDLE');
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...prev, state: 'IDLE', endReason: 'rejected' },
      });
      return;
    }

    if (cmd.type === 'END_CALL' && activeCallRef.current) {
      const prev = activeCallRef.current;
      activeCallRef.current = null;
      stateRef.current = 'IDLE';
      setPhoneState('IDLE');
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...prev, state: 'IDLE', endReason: 'completed' },
      });
      return;
    }

    if (cmd.type === 'SET_MUTE' && activeCallRef.current) {
      activeCallRef.current = { ...activeCallRef.current, muted: Boolean(cmd.enabled) };
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...activeCallRef.current, state: stateRef.current },
      });
      return;
    }

    if (cmd.type === 'SET_SPEAKER' && activeCallRef.current) {
      activeCallRef.current = { ...activeCallRef.current, speaker: Boolean(cmd.enabled) };
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...activeCallRef.current, state: stateRef.current },
      });
      return;
    }

    if (cmd.type === 'SET_HOLD' && activeCallRef.current) {
      const onHold = Boolean(cmd.enabled);
      const nextState: CallState = onHold ? 'HOLD' : 'ACTIVE';
      stateRef.current = nextState;
      setPhoneState(nextState);
      activeCallRef.current = { ...activeCallRef.current, onHold };
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...activeCallRef.current, state: nextState },
      });
      return;
    }

    if (cmd.type === 'MERGE_CALLS' && activeCallRef.current) {
      stateRef.current = 'ACTIVE';
      setPhoneState('ACTIVE');
      activeCallRef.current = { ...activeCallRef.current, onHold: false };
      sendDeviceEvent({
        type: 'CALL_STATE',
        call: { ...activeCallRef.current, state: 'ACTIVE' },
      });
      return;
    }

    if (cmd.type === 'SYNC_LOGS') {
      pushSampleLogs();
      return;
    }

    if (cmd.type === 'SEND_SMS' && cmd.smsId) {
      window.setTimeout(() => {
        sendDeviceEvent({
          type: 'SMS_STATUS',
          sms: {
            id: cmd.smsId,
            status: 'sent',
          },
        });
      }, 600);
      return;
    }

    if (cmd.type === 'SYNC_SMS') {
      sendDeviceEvent({
        type: 'SMS_SYNC',
        smsList: [
          {
            id: 'sample-sms-1',
            number: '+919876543210',
            body: 'Confirmed for 4 PM today.',
            direction: 'incoming',
            status: 'received',
            simSlot: 1,
            timestamp: Date.now() - 1000 * 60 * 12,
          },
        ],
      });
    }
  };

  const pushSampleLogs = () => {
    const now = Date.now();
    sendDeviceEvent({
      type: 'CALL_LOG_SYNC',
      logs: [
        {
          id: 'sample-log-1',
          number: '+1 555 014 8821',
          contactName: 'Rohan Verma',
          direction: 'incoming',
          timestamp: now - 1000 * 60 * 32,
          durationSec: 214,
          simSlot: 1,
        },
        {
          id: 'sample-log-2',
          number: '+1 555 018 3904',
          contactName: 'Client Desk',
          direction: 'outgoing',
          timestamp: now - 1000 * 60 * 95,
          durationSec: 88,
          simSlot: 1,
        },
        {
          id: 'sample-log-3',
          number: '+1 555 012 7730',
          contactName: 'Courier Support',
          direction: 'missed',
          timestamp: now - 1000 * 60 * 240,
          durationSec: 0,
          simSlot: 2,
        },
      ],
    });
  };

  const connectVirtualPhone = async () => {
    if (!roomId || !pairingCode) {
      setError('Room is not ready yet.');
      return;
    }
    setConnecting(true);
    setError('');
    try {
      const res = await fetch('/api/device/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId,
          pairingCode,
          deviceName: 'Pixel 8 (Phone Tester)',
          androidVersion: 'Android 15',
          carrierName: 'Carrier SIM 1',
          batteryLevel: 88,
          isDefaultDialer: true,
          isVirtual: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not pair tester phone.');
        setConnecting(false);
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?role=device&roomId=${encodeURIComponent(
        data.roomId
      )}&token=${encodeURIComponent(data.deviceToken)}`;

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        setPaired(true);
        setConnecting(false);
        setLastCommand('Connected as real WebSocket device');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as ServerToClientMessage;
          if (msg.type === 'COMMAND') {
            handleIncomingCommand(msg.command);
          } else if (msg.type === 'SNAPSHOT' || msg.type === 'INIT') {
            setPhoneCall(msg.snapshot.activeCall);
            if (msg.snapshot.activeCall) {
              setPhoneState(msg.snapshot.activeCall.state);
              stateRef.current = msg.snapshot.activeCall.state;
            } else {
              setPhoneState('IDLE');
              stateRef.current = 'IDLE';
            }
          }
        } catch {
          // Ignore malformed test frame
        }
      };

      ws.onclose = () => {
        setPaired(false);
        setConnecting(false);
        wsRef.current = null;
      };

      ws.onerror = () => {
        setError('WebSocket connection failed.');
        setConnecting(false);
      };
    } catch {
      setError('Network error pairing virtual phone.');
      setConnecting(false);
    }
  };

  const disconnectVirtualPhone = () => {
    wsRef.current?.close();
    wsRef.current = null;
    setPaired(false);
  };

  useEffect(() => {
    return () => {
      wsRef.current?.close();
    };
  }, []);

  const triggerIncomingCall = () => {
    if (!paired) return;
    const cleaned = incomingNumber.trim();
    if (!/^[0-9+*#,\-()\s]{1,32}$/.test(cleaned)) {
      setError('Enter a valid caller phone number.');
      return;
    }
    setError('');
    const next = {
      number: cleaned,
      contactName: incomingName.trim(),
      direction: 'incoming' as const,
      muted: false,
      speaker: false,
      onHold: false,
      simSlot: 1,
    };
    activeCallRef.current = next;
    stateRef.current = 'RINGING_INCOMING';
    setPhoneState('RINGING_INCOMING');
    sendDeviceEvent({
      type: 'CALL_STATE',
      call: { ...next, state: 'RINGING_INCOMING' },
    });
  };

  const remotePeerAnswer = () => {
    if (!activeCallRef.current) return;
    stateRef.current = 'ACTIVE';
    setPhoneState('ACTIVE');
    sendDeviceEvent({
      type: 'CALL_STATE',
      call: { ...activeCallRef.current, state: 'ACTIVE' },
    });
  };

  const localHangup = () => {
    if (!activeCallRef.current) return;
    const prev = activeCallRef.current;
    activeCallRef.current = null;
    stateRef.current = 'IDLE';
    setPhoneState('IDLE');
    sendDeviceEvent({
      type: 'CALL_STATE',
      call: { ...prev, state: 'IDLE', endReason: 'completed' },
    });
  };

  if (!open) return null;

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-sm bg-white border-l border-slate-200 shadow-2xl flex flex-col">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-slate-800" />
          <h2 className="text-sm font-semibold text-slate-900">Android Phone Tester</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close phone tester"
          className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        <p className="text-xs text-slate-600 leading-relaxed">
          Connects as a real second WebSocket device (<span className="font-mono">/api/device/pair</span>) so you can test answering, placing, muting, and ending calls through the same server pipeline as the Android APK.
        </p>

        {error && (
          <p className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {!paired ? (
          <button
            type="button"
            disabled={connecting}
            onClick={connectVirtualPhone}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            {connecting ? 'Pairing...' : 'Pair & Connect Virtual Phone'}
          </button>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                <span className="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true" />
                <span>Virtual APK online</span>
              </div>
              <button
                type="button"
                onClick={disconnectVirtualPhone}
                className="text-xs font-medium text-red-600 hover:text-red-700"
              >
                Disconnect
              </button>
            </div>

            {/* Phone screen readout */}
            <div className="p-4 bg-slate-950 text-slate-100 rounded-xl space-y-2">
              <p className="text-[11px] font-mono text-slate-400">
                Line: {phoneState}
              </p>
              <p className="font-mono text-lg font-semibold tabular-nums">
                {phoneCall?.number || 'Ready for SIM calls'}
              </p>
              {phoneCall && (
                <p className="text-xs text-slate-300">
                  {phoneCall.muted ? 'Mic muted · ' : ''}
                  {phoneCall.speaker ? 'Speaker on · ' : ''}
                  {phoneCall.onHold ? 'On hold · ' : ''}
                  {phoneCall.direction}
                </p>
              )}
              <p className="pt-2 border-t border-slate-800 text-[11px] font-mono text-emerald-400 truncate">
                Last cmd: {lastCommand}
              </p>
            </div>

            {/* Outgoing remote pickup helper */}
            {phoneState === 'DIALING' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={remotePeerAnswer}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors"
                >
                  <Phone className="h-3.5 w-3.5" />
                  <span>Simulate Callee Answer</span>
                </button>
                <button
                  type="button"
                  onClick={localHangup}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {(phoneState === 'ACTIVE' || phoneState === 'HOLD') && (
              <button
                type="button"
                onClick={localHangup}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                <span>End Call on Phone</span>
              </button>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAnswer}
                onChange={(e) => setAutoAnswer(e.target.checked)}
                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
              <span>Auto-connect outgoing calls after 1.2s</span>
            </label>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Simulate incoming carrier call
              </h3>
              <input
                type="tel"
                value={incomingNumber}
                onChange={(e) => setIncomingNumber(e.target.value)}
                placeholder="+1 555 019 4420"
                aria-label="Incoming caller number"
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <input
                type="text"
                value={incomingName}
                onChange={(e) => setIncomingName(e.target.value)}
                placeholder="Caller name (optional)"
                aria-label="Incoming caller name"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <button
                type="button"
                disabled={phoneState !== 'IDLE'}
                onClick={triggerIncomingCall}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 transition-colors"
              >
                <PhoneIncoming className="h-3.5 w-3.5" />
                <span>Ring Desktop Controller</span>
              </button>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900">
                Simulate incoming SMS
              </h3>
              <input
                type="text"
                value={incomingSmsBody}
                onChange={(e) => setIncomingSmsBody(e.target.value)}
                placeholder="Incoming SMS message..."
                aria-label="Simulated incoming SMS body"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
              <button
                type="button"
                onClick={() => {
                  const num = incomingNumber.trim();
                  const text = incomingSmsBody.trim();
                  if (!num || !text) return;
                  sendDeviceEvent({
                    type: 'SMS_RECEIVED',
                    sms: {
                      id: `sim-sms-${Date.now()}`,
                      number: num,
                      body: text,
                      simSlot: 1,
                      timestamp: Date.now(),
                    },
                  });
                }}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-medium text-slate-800 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>Send Test Incoming SMS</span>
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={pushSampleLogs}
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
              >
                <ListPlus className="h-3.5 w-3.5" />
                <span>Push 3 Sample Call Logs</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
