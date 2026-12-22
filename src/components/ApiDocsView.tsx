import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Trash2, Webhook, RefreshCw } from 'lucide-react';
import type { IntegrationSettings } from '../shared/types';

interface ApiDocsViewProps {
  roomId: string;
  sessionToken: string;
  serverUrl: string;
}

export function ApiDocsView({ roomId, sessionToken, serverUrl }: ApiDocsViewProps) {
  const [settings, setSettings] = useState<IntegrationSettings | null>(null);
  const [newApiKey, setNewApiKey] = useState('');
  const [webhookInput, setWebhookInput] = useState('');
  const [newWebhookSecret, setNewWebhookSecret] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const baseUrl = serverUrl || 'https://dialbridge.ai.studio';

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/integrations`, {
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as IntegrationSettings;
      setSettings(data);
      setWebhookInput(data.webhookUrl || '');
    } catch {
      // Ignore transient error
    }
  }, [roomId, sessionToken]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const copyText = (id: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(''), 1800);
  };

  const handleGenerateKey = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/api-key`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not generate API key.');
        return;
      }
      setNewApiKey(data.apiKey);
      setSettings((prev) => ({
        hasApiKey: true,
        apiKeyPrefix: data.apiKeyPrefix,
        apiKeyCreatedAt: data.apiKeyCreatedAt,
        webhookUrl: prev?.webhookUrl || '',
        webhookHasSecret: prev?.webhookHasSecret || false,
      }));
      setNotice('New API key created. Copy it now — it will not be shown again.');
    } catch {
      setError('Network error creating API key.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeKey = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/api-key`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      if (!res.ok) {
        setError('Could not revoke API key.');
        return;
      }
      setNewApiKey('');
      setSettings((prev) =>
        prev ? { ...prev, hasApiKey: false, apiKeyPrefix: null, apiKeyCreatedAt: null } : prev
      );
      setNotice('API key revoked. Third-party API access is now disabled.');
    } catch {
      setError('Network error revoking API key.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWebhook = async (rotateSecret = false) => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/webhook`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({
          webhookUrl: webhookInput.trim(),
          rotateSecret,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save webhook URL.');
        return;
      }
      if (data.webhookSecret) {
        setNewWebhookSecret(data.webhookSecret);
      }
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              webhookUrl: data.webhookUrl,
              webhookHasSecret: data.webhookHasSecret,
            }
          : prev
      );
      setNotice(data.webhookUrl ? 'Webhook URL saved.' : 'Webhook cleared.');
    } catch {
      setError('Network error saving webhook.');
    } finally {
      setBusy(false);
    }
  };

  const sampleKey = newApiKey || 'YOUR_API_KEY';

  const examples = [
    {
      id: 'call-place',
      title: 'Place a voice call (SIM 1 or SIM 2)',
      method: 'POST',
      path: '/api/v1/calls',
      curl: `curl -X POST "${baseUrl}/api/v1/calls" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"number":"+919876543210","simSlot":1}'`,
    },
    {
      id: 'call-end',
      title: 'End active call (or POST /api/v1/calls/answer to answer)',
      method: 'POST',
      path: '/api/v1/calls/end',
      curl: `curl -X POST "${baseUrl}/api/v1/calls/end" \\
  -H "Authorization: Bearer ${sampleKey}"`,
    },
    {
      id: 'sms-send',
      title: 'Send a single SMS',
      method: 'POST',
      path: '/api/v1/sms/send',
      curl: `curl -X POST "${baseUrl}/api/v1/sms/send" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"number":"+919876543210","body":"Hello from software!","simSlot":1}'`,
    },
    {
      id: 'sms-bulk',
      title: 'Send bulk SMS (paced safely)',
      method: 'POST',
      path: '/api/v1/sms/bulk',
      curl: `curl -X POST "${baseUrl}/api/v1/sms/bulk" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"numbers":["+919876543210","+919811122233"],"body":"Reminder message","simSlot":1,"delaySec":4}'`,
    },
    {
      id: 'sms-list',
      title: 'Read received & sent SMS',
      method: 'GET',
      path: '/api/v1/sms?direction=incoming&limit=50',
      curl: `curl "${baseUrl}/api/v1/sms?direction=incoming&limit=50" \\
  -H "Authorization: Bearer ${sampleKey}"`,
    },
    {
      id: 'bulk-ivr',
      title: 'Mode 1: Bulk broadcast call + DTMF keypad (press 1/2/3)',
      method: 'POST',
      path: '/api/v1/campaigns/bulk',
      curl: `curl -X POST "${baseUrl}/api/v1/campaigns/bulk" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"campaignName":"Offer Call","contacts":[{"number":"+919876543210","name":"Rahul"}],"messageText":"[warmly] Press 1 if you are interested, 2 for a callback, or 3 to opt out.","dtmfLabels":{"1":"Interested","2":"Callback","3":"Not interested"}}'`,
    },
    {
      id: 'ai-call',
      title: 'Mode 2: Direct 1-to-1 live AI call (Fish Audio STT/TTS + LLM)',
      method: 'POST',
      path: '/api/v1/calls/ai',
      curl: `curl -X POST "${baseUrl}/api/v1/calls/ai" \\
  -H "Authorization: Bearer ${sampleKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"number":"+919876543210","contactName":"Charu","simSlot":1,"language":"auto","voiceId":"9a9cf47702da476aa4629e2506d4a857","greeting":"[warmly] Hi! Quick follow up from our team.","systemPrompt":"Be polite and concise. Answer questions about pricing and book a callback.","vocabulary":["Charu","Hirak"]}'`,
    },
    {
      id: 'call-records',
      title: 'Read recorded DTMF keypad presses & AI call transcripts',
      method: 'GET',
      path: '/api/v1/calls/records?type=all&limit=50',
      curl: `curl "${baseUrl}/api/v1/calls/records?type=all&limit=50" \\
  -H "Authorization: Bearer ${sampleKey}"`,
    },
    {
      id: 'status',
      title: 'Check phone status & active call',
      method: 'GET',
      path: '/api/v1/status',
      curl: `curl "${baseUrl}/api/v1/status" \\
  -H "Authorization: Bearer ${sampleKey}"`,
    },
  ];

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="px-4 py-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* API Key Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-800 shrink-0">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Third-party API key</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Authenticate external software with <span className="font-mono">Authorization: Bearer</span> or <span className="font-mono">X-API-Key</span>. Scoped strictly to your private phone room.
              </p>
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
            {newApiKey ? (
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-slate-900 break-all">{newApiKey}</code>
                <button
                  type="button"
                  onClick={() => copyText('apikey', newApiKey)}
                  className="p-1.5 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-200 shrink-0"
                  aria-label="Copy API key"
                >
                  {copiedId === 'apikey' ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4" />}
                </button>
              </div>
            ) : settings?.hasApiKey ? (
              <p className="font-mono text-slate-700">
                Active key: <span className="font-semibold text-slate-900">{settings.apiKeyPrefix}</span>
              </p>
            ) : (
              <p className="text-slate-500">No API key created yet.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerateKey()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{settings?.hasApiKey ? 'Rotate API Key' : 'Generate API Key'}</span>
            </button>
            {settings?.hasApiKey && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevokeKey()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 disabled:opacity-60 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Revoke</span>
              </button>
            )}
          </div>
        </section>

        {/* Webhook Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-800 shrink-0">
              <Webhook className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Incoming SMS &amp; call webhook</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Receives real-time HTTPS POST events for <span className="font-mono">call.dtmf</span>, <span className="font-mono">ai_call.completed</span>, <span className="font-mono">sms.received</span>, <span className="font-mono">sms.status</span>, and <span className="font-mono">call.state</span> signed with <span className="font-mono">X-DialBridge-Signature</span>.
              </p>
            </div>
          </div>

          <input
            type="url"
            value={webhookInput}
            onChange={(e) => setWebhookInput(e.target.value)}
            placeholder="https://your-app.com/webhooks/dialbridge"
            aria-label="Webhook HTTPS URL"
            className="w-full px-3.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
          />

          {newWebhookSecret && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-amber-950 break-all">
                Signing secret: {newWebhookSecret}
              </span>
              <button
                type="button"
                onClick={() => copyText('whsec', newWebhookSecret)}
                className="p-1 text-amber-900 hover:bg-amber-100 rounded shrink-0"
              >
                {copiedId === 'whsec' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveWebhook(false)}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              Save Webhook
            </button>
            {settings?.webhookUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveWebhook(true)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-60 transition-colors"
              >
                Rotate Secret
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Endpoint Reference */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">REST API endpoints</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Rate limit: 60 requests/minute per IP. Bulk SMS accepts up to 100 numbers per request.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {examples.map((item) => (
            <div key={item.id} className="p-6 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded ${
                      item.method === 'GET'
                        ? 'bg-blue-50 text-blue-700'
                        : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {item.method}
                  </span>
                  <code className="text-xs font-mono font-semibold text-slate-900">
                    {item.path}
                  </code>
                  <span className="text-xs text-slate-500">· {item.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(item.id, item.curl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200"
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-700" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy cURL</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
                {item.curl}
              </pre>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
