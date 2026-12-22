import { useState } from 'react';
import { X, Copy, Check, RotateCw, Smartphone } from 'lucide-react';

interface PairDeviceModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  pairingCode: string;
  serverUrl: string;
  onRotateCode: () => void;
  onOpenTester: () => void;
}

export function PairDeviceModal({
  open,
  onClose,
  roomId,
  pairingCode,
  serverUrl,
  onRotateCode,
  onOpenTester,
}: PairDeviceModalProps) {
  const [copiedField, setCopiedField] = useState<string | null>(null);

  if (!open) return null;

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedField(key);
    window.setTimeout(() => setCopiedField(null), 1600);
  };

  const curlSnippet = `curl -X POST ${serverUrl}/api/device/pair \\
  -H "Content-Type: application/json" \\
  -d '{"roomId":"${roomId}","pairingCode":"${pairingCode}","deviceName":"My Android"}'`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pair-modal-title"
        className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 id="pair-modal-title" className="text-base font-semibold text-slate-900">
            Pair Android APK
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pairing dialog"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-sm text-slate-600">
            Enter these details inside the <strong>DialBridge Agent</strong> Android app to connect your phone&apos;s SIM calls to this browser tab over WebSockets.
          </p>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="min-w-0">
                <p className="text-xs text-slate-500">Server URL</p>
                <p className="font-mono text-xs text-slate-900 truncate">{serverUrl}</p>
              </div>
              <button
                type="button"
                onClick={() => copyText('url', serverUrl)}
                className="p-2 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-200/70 transition-colors shrink-0"
                aria-label="Copy server URL"
              >
                {copiedField === 'url' ? (
                  <Check className="h-4 w-4 text-emerald-700" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center justify-between gap-2 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <p className="text-xs text-slate-500">Room ID</p>
                  <p className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                    {roomId || '—'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('room', roomId)}
                  className="p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-200/70 transition-colors"
                  aria-label="Copy Room ID"
                >
                  {copiedField === 'room' ? (
                    <Check className="h-4 w-4 text-emerald-700" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <p className="text-xs text-slate-500">Pairing code</p>
                  <p className="font-mono text-base font-semibold text-slate-900 tabular-nums tracking-wider">
                    {pairingCode || '—'}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onRotateCode}
                    className="p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-200/70 transition-colors"
                    aria-label="Rotate pairing code"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('code', pairingCode)}
                    className="p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-200/70 transition-colors"
                    aria-label="Copy pairing code"
                  >
                    {copiedField === 'code' ? (
                      <Check className="h-4 w-4 text-emerald-700" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs font-medium text-slate-600">REST pairing test</p>
              <button
                type="button"
                onClick={() => copyText('curl', curlSnippet)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                {copiedField === 'curl' ? 'Copied' : 'Copy command'}
              </button>
            </div>
            <pre className="p-3 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed">
              <code>{curlSnippet}</code>
            </pre>
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              No APK built yet? Test live over WebSockets now.
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenTester();
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Open Phone Tester</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
