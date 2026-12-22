import { useMemo, useRef, useState } from 'react';
import {
  Send,
  Upload,
  RefreshCw,
  ArrowDownLeft,
  ArrowUpRight,
  Square,
  MessageSquare,
} from 'lucide-react';
import type { CommandPayload, SmsMessage } from '../shared/types';

interface SmsViewProps {
  roomId: string;
  sessionToken: string;
  smsMessages: SmsMessage[];
  deviceConnected: boolean;
  onSendCommand: (command: CommandPayload) => void;
}

const PHONE_REGEX = /^[0-9+*#,\-()\s]{3,32}$/;
const MAX_IMPORT_ROWS = 100;

function parseBulkRecipients(raw: string): Array<{ number: string; name: string }> {
  const results: Array<{ number: string; name: string }> = [];
  const lines = raw.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(',').map((p) => p.trim().replace(/^["']|["']$/g, ''));
    if (parts.length >= 2 && PHONE_REGEX.test(parts[0]) && !PHONE_REGEX.test(parts[1])) {
      results.push({ number: parts[0], name: parts[1].slice(0, 60) });
      continue;
    }
    for (const piece of parts) {
      if (PHONE_REGEX.test(piece)) {
        results.push({ number: piece, name: '' });
      }
    }
    if (results.length >= MAX_IMPORT_ROWS) break;
  }
  return results.slice(0, MAX_IMPORT_ROWS);
}

function getSmsSegments(text: string): { chars: number; perSeg: number; segments: number; isUnicode: boolean } {
  const isUnicode = /[^\x00-\x7F]/.test(text);
  const perSeg = isUnicode ? 70 : 160;
  const concatPerSeg = isUnicode ? 67 : 153;
  const chars = text.length;
  if (chars === 0) return { chars: 0, perSeg, segments: 0, isUnicode };
  const segments = chars <= perSeg ? 1 : Math.ceil(chars / concatPerSeg);
  return { chars, perSeg, segments, isUnicode };
}

function formatClock(ts: number): string {
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const STATUS_STYLE: Record<SmsMessage['status'], string> = {
  queued: 'text-amber-700',
  sent: 'text-emerald-700',
  delivered: 'text-emerald-700',
  received: 'text-blue-700',
  failed: 'text-red-600',
};

export function SmsView({
  roomId,
  sessionToken,
  smsMessages,
  deviceConnected,
  onSendCommand,
}: SmsViewProps) {
  const [composeMode, setComposeMode] = useState<'single' | 'bulk'>('single');
  const [filter, setFilter] = useState<'all' | 'incoming' | 'outgoing'>('all');
  const [simSlot, setSimSlot] = useState<1 | 2>(1);

  const [singleNumber, setSingleNumber] = useState('');
  const [singleBody, setSingleBody] = useState('');

  const [bulkInput, setBulkInput] = useState('');
  const [bulkBody, setBulkBody] = useState('');
  const [delaySec, setDelaySec] = useState(4);

  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const parsedBulk = useMemo(() => parseBulkRecipients(bulkInput), [bulkInput]);
  const singleSeg = useMemo(() => getSmsSegments(singleBody), [singleBody]);
  const bulkSeg = useMemo(() => getSmsSegments(bulkBody), [bulkBody]);

  const filteredMessages = useMemo(() => {
    if (filter === 'all') return smsMessages;
    return smsMessages.filter((m) => m.direction === filter);
  }, [smsMessages, filter]);

  const handleSendSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const num = singleNumber.trim();
    const text = singleBody.trim();
    if (!PHONE_REGEX.test(num)) {
      setError('Enter a valid recipient phone number.');
      return;
    }
    if (!text) {
      setError('Enter a message to send.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/sms/send`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({ number: num, body: text, simSlot }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not send SMS.');
        return;
      }
      if (data.delivered === 0) {
        setError('Queued as failed — connect your Android phone (or Phone Tester) first.');
      } else {
        setNotice(`SMS queued on SIM ${simSlot} for ${num}.`);
        setSingleBody('');
      }
    } catch {
      setError('Network error sending SMS.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    if (file.size > 1024 * 1024) {
      setError('CSV/TXT file must be under 1 MB.');
      return;
    }
    const text = await file.text();
    setBulkInput((prev) => (prev.trim() ? `${prev.trim()}\n${text.trim()}` : text.trim()));
    if (csvInputRef.current) csvInputRef.current.value = '';
  };

  const handleSendBulk = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!deviceConnected) {
      setError('Connect your Android phone (or Phone Tester) before sending bulk SMS.');
      return;
    }
    if (parsedBulk.length === 0) {
      setError('Add at least one valid phone number.');
      return;
    }
    const template = bulkBody.trim();
    if (!template) {
      setError('Enter an SMS message template.');
      return;
    }

    const messages = parsedBulk.map((recipient) => ({
      number: recipient.number,
      body: template.replaceAll('{name}', recipient.name || 'there'),
      simSlot,
    }));

    setSubmitting(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/sms/bulk`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({ messages, simSlot, delaySec }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not start bulk SMS batch.');
        return;
      }
      setNotice(`Bulk SMS started: ${data.queuedCount} messages spaced ${data.delaySec}s apart on SIM ${simSlot}.`);
    } catch {
      setError('Network error starting bulk SMS.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStopBulk = async () => {
    setError('');
    try {
      await fetch(`/api/rooms/${encodeURIComponent(roomId)}/sms/bulk/stop`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      setNotice('Remaining bulk SMS messages cancelled.');
    } catch {
      setError('Could not cancel bulk SMS job.');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Compose Single / Bulk */}
      <div className="xl:col-span-5 space-y-5">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setComposeMode('single');
                  setError('');
                  setNotice('');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  composeMode === 'single'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Single SMS
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposeMode('bulk');
                  setError('');
                  setNotice('');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  composeMode === 'bulk'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bulk SMS
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSimSlot(1)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  simSlot === 1 ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                SIM 1
              </button>
              <button
                type="button"
                onClick={() => setSimSlot(2)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  simSlot === 2 ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                SIM 2
              </button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
            >
              {error}
            </p>
          )}
          {notice && (
            <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
              {notice}
            </p>
          )}

          {composeMode === 'single' ? (
            <form onSubmit={handleSendSingle} className="space-y-4">
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Recipient number</span>
                <input
                  type="tel"
                  required
                  value={singleNumber}
                  onChange={(e) => setSingleNumber(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="mt-1 w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">Message</span>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {singleSeg.chars} chars · {singleSeg.segments} SMS
                    {singleSeg.isUnicode ? ' (Unicode)' : ''}
                  </span>
                </div>
                <textarea
                  rows={4}
                  required
                  maxLength={1000}
                  value={singleBody}
                  onChange={(e) => setSingleBody(e.target.value)}
                  placeholder="Write your SMS message..."
                  className="mt-1 w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors"
              >
                <Send className="h-4 w-4" />
                <span>{submitting ? 'Sending...' : `Send SMS via SIM ${simSlot}`}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleSendBulk} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-slate-700">
                    Recipients ({parsedBulk.length}/{MAX_IMPORT_ROWS} max per batch)
                  </span>
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
                  >
                    <Upload className="h-3 w-3" />
                    <span>Import CSV/TXT</span>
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
                  value={bulkInput}
                  onChange={(e) => setBulkInput(e.target.value)}
                  placeholder={'+919876543210, Rahul\n+919811122233, Priya\n+15550148920'}
                  className="w-full px-3.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <label className="block">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">
                    Message template (supports <span className="font-mono">{'{name}'}</span>)
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {bulkSeg.chars} chars · {bulkSeg.segments} SMS
                  </span>
                </div>
                <textarea
                  rows={3}
                  required
                  maxLength={1000}
                  value={bulkBody}
                  onChange={(e) => setBulkBody(e.target.value)}
                  placeholder="Hi {name}, your appointment is confirmed for tomorrow."
                  className="mt-1 w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Delay between SMS</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={delaySec}
                    onChange={(e) =>
                      setDelaySec(Math.max(1, Math.min(30, Number(e.target.value) || 4)))
                    }
                    className="w-16 px-2 py-1 font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900"
                  />
                  <span>sec</span>
                </label>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Keep a 3–5 second delay between messages. Normal Indian SIM plans limit outgoing SMS to 100/day per carrier rules.
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={submitting || parsedBulk.length === 0}
                  className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors"
                >
                  <Send className="h-4 w-4" />
                  <span>{submitting ? 'Queuing...' : `Send ${parsedBulk.length} SMS`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleStopBulk()}
                  className="inline-flex items-center gap-1.5 py-2.5 px-3.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop</span>
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {/* Right: Inbox & Outbox */}
      <div className="xl:col-span-7">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-slate-700" />
              <h2 className="text-sm font-semibold text-slate-900">
                SMS Inbox &amp; Outbox
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['all', 'incoming', 'outgoing'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 ${
                      filter === key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {key === 'all' ? 'All' : key === 'incoming' ? 'Received' : 'Sent'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={!deviceConnected}
                onClick={() => onSendCommand({ type: 'SYNC_SMS' })}
                title="Sync SMS from Android phone"
                className="p-2 text-slate-600 hover:text-slate-900 disabled:opacity-40 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          </div>

          {filteredMessages.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-semibold text-slate-900">No SMS messages yet</p>
              <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                Send a single or bulk SMS on the left, or test incoming SMS from the Phone Tester panel.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-[580px] overflow-y-auto">
              {filteredMessages.map((msg) => (
                <li key={msg.id} className="px-6 py-4 hover:bg-slate-50 transition-colors space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {msg.direction === 'incoming' ? (
                        <ArrowDownLeft className="h-4 w-4 text-blue-700 shrink-0" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4 text-slate-500 shrink-0" />
                      )}
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {msg.number}
                      </span>
                      <span className="text-[11px] text-slate-500">SIM {msg.simSlot}</span>
                      <span className={`text-[11px] font-medium capitalize ${STATUS_STYLE[msg.status]}`}>
                        {msg.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <time className="text-[11px] font-mono tabular-nums text-slate-400">
                        {formatClock(msg.timestamp)}
                      </time>
                      {msg.direction === 'incoming' && (
                        <button
                          type="button"
                          onClick={() => {
                            setComposeMode('single');
                            setSingleNumber(msg.number);
                            setSimSlot(msg.simSlot === 2 ? 2 : 1);
                          }}
                          className="px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                        >
                          Reply
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap break-words pl-6">
                    {msg.body}
                  </p>
                  {msg.error && (
                    <p className="text-xs text-red-600 pl-6">{msg.error}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
