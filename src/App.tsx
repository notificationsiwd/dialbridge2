import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Menu, QrCode, Smartphone } from 'lucide-react';
import type {
  AiCallJobPayload,
  AuthStatus,
  BulkCampaignJobPayload,
  CommandPayload,
  PublicUser,
  RoomSnapshot,
  ServerToClientMessage,
} from './shared/types';
import { Sidebar, type NavTab } from './components/Sidebar';
import { DialerView } from './components/DialerView';
import { CallQueueView } from './components/CallQueueView';
import { InboundIvrView } from './components/InboundIvrView';
import { AiVoiceAgentView } from './components/AiVoiceAgentView';
import { SmsView } from './components/SmsView';
import { CallLogView } from './components/CallLogView';
import { ApiDocsView } from './components/ApiDocsView';
import { AndroidApkView } from './components/AndroidApkView';
import { ArchitectureView } from './components/ArchitectureView';
import { ConnectionGuideView } from './components/ConnectionGuideView';
import { CommercialStoreView } from './components/CommercialStoreView';
import { AdminPanelView } from './components/AdminPanelView';
import { AuthView } from './components/AuthView';
import { PairDeviceModal } from './components/PairDeviceModal';
import { VirtualPhonePanel } from './components/VirtualPhonePanel';
import type { SharedAudioClip } from './components/AudioBridgeCard';

const TAB_TITLES: Record<NavTab, { title: string; subtitle: string }> = {
  dialer: {
    title: 'Dialer & Call Control',
    subtitle: 'Place and answer regular SIM calls on your private paired phone',
  },
  queue: {
    title: 'Bulk Call Queue & Keypad IVR',
    subtitle: 'Broadcast audio, detect caller button press (1 / 2 / 3), and log results',
  },
  ivr: {
    title: 'Inbound IVR & Call Recordings',
    subtitle: 'Auto-answer with recorded welcome + 3-way routing or OpenRouter AI voice with recording',
  },
  ai: {
    title: 'AI Voice Agent (OpenRouter)',
    subtitle: 'Direct 1-to-1 live AI calls with Fish Audio STT/TTS and LLM failover via OpenRouter',
  },
  sms: {
    title: 'SMS & Bulk Messaging',
    subtitle: 'Send single or paced bulk SMS and receive replies through your SIM card',
  },
  logs: {
    title: 'Call Log',
    subtitle: 'Carrier call history isolated to your account',
  },
  api: {
    title: 'Third-Party API & Webhooks',
    subtitle: 'Trigger voice calls and send/receive SMS from external software',
  },
  apk: {
    title: 'Android APK',
    subtitle: 'Complete Kotlin source code to compile and sideload',
  },
  architecture: {
    title: 'Architecture & Feasibility',
    subtitle: 'How direct SIM call control works without cloud telephony',
  },
  guide: {
    title: 'Connection Guide',
    subtitle: 'Step-by-step Windows, Mac mini, bulk keypad, and live AI voice call setup',
  },
  store: {
    title: 'Licenses, Trials & Downloads',
    subtitle: '24-hour Single-User trial, ₹4,999 Single-User & ₹14,999 Reseller 25-key pack via Razorpay',
  },
  admin: {
    title: 'Master Admin Panel',
    subtitle: 'Manage user accounts, registration rules, and isolated phone workspaces',
  },
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoadError, setAuthLoadError] = useState('');
  const [sessionToken, setSessionToken] = useState('');
  const [user, setUser] = useState<PublicUser | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dialer');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [testerOpen, setTesterOpen] = useState(false);
  const [commercialMode, setCommercialMode] = useState<boolean>(
    import.meta.env.VITE_COMMERCIAL_MODE === 'true'
  );

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [bannerError, setBannerError] = useState('');
  const [sharedClip, setSharedClip] = useState<SharedAudioClip | null>(null);
  const [incomingAiJob, setIncomingAiJob] = useState<AiCallJobPayload | null>(null);
  const [incomingCampaign, setIncomingCampaign] = useState<BulkCampaignJobPayload | null>(null);

  const handleSelectClip = useCallback((nextClip: SharedAudioClip) => {
    setSharedClip((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return nextClip;
    });
  }, []);

  const handleClearClip = useCallback(() => {
    setSharedClip((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (sharedClip?.url) URL.revokeObjectURL(sharedClip.url);
    };
  }, [sharedClip]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  const serverUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const loadAuthStatus = useCallback(async () => {
    setAuthLoadError('');
    try {
      const [statusRes, meRes] = await Promise.all([
        fetch('/api/auth/status', { credentials: 'include' }),
        fetch('/api/auth/me', { credentials: 'include' }),
      ]);
      if (!statusRes.ok) throw new Error('Server returned an error.');
      const statusData = (await statusRes.json()) as AuthStatus;
      setAuthStatus(statusData);

      if (meRes.ok) {
        const meData = (await meRes.json()) as {
          sessionToken: string;
          user: PublicUser;
          snapshot: RoomSnapshot;
        };
        setSessionToken(meData.sessionToken);
        setUser(meData.user);
        setSnapshot(meData.snapshot);
      }
    } catch {
      setAuthLoadError('Unable to reach the DialBridge server.');
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
    fetch('/api/app-mode')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { commercialMode?: boolean } | null) => {
        if (data?.commercialMode) setCommercialMode(true);
      })
      .catch(() => {});
  }, [loadAuthStatus]);

  // Connect WebSocket scoped strictly to the logged-in user's private room
  useEffect(() => {
    if (!user || !sessionToken) return;
    let active = true;

    const connect = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?role=controller&roomId=${encodeURIComponent(
        user.roomId
      )}&token=${encodeURIComponent(sessionToken)}`;

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setWsConnected(true);
        setBannerError('');
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data) as ServerToClientMessage;
          if (msg.type === 'INIT' || msg.type === 'SNAPSHOT') {
            setSnapshot(msg.snapshot);
          } else if (msg.type === 'AI_CALL_JOB') {
            setIncomingAiJob(msg.job);
            setActiveTab('ai');
          } else if (msg.type === 'BULK_CAMPAIGN_JOB') {
            setIncomingCampaign(msg.job);
            setActiveTab('queue');
          } else if (msg.type === 'ERROR') {
            setBannerError(msg.message);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (ev) => {
        if (!active) return;
        setWsConnected(false);
        if (ev.code === 1008) {
          // Session revoked or suspended by Master Admin
          setSessionToken('');
          setUser(null);
          setSnapshot(null);
          setActiveTab('dialer');
          void loadAuthStatus();
          return;
        }
        reconnectTimerRef.current = window.setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user, sessionToken, loadAuthStatus]);

  const sendCommand = useCallback(
    (command: CommandPayload) => {
      if (!user || !sessionToken) return;
      setBannerError('');
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'COMMAND', command }));
        return;
      }
      fetch(`/api/rooms/${encodeURIComponent(user.roomId)}/command`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify(command),
      }).catch(() => {
        setBannerError('Could not send command while offline.');
      });
    },
    [user, sessionToken]
  );

  const handleRotateCode = useCallback(async () => {
    if (!user || !sessionToken) return;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(user.roomId)}/rotate-code`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { pairingCode: string };
      setSnapshot((prev) => (prev ? { ...prev, pairingCode: data.pairingCode } : prev));
    } catch {
      setBannerError('Failed to rotate pairing code.');
    }
  }, [user, sessionToken]);

  const handleSignOut = useCallback(async () => {
    const token = sessionToken;
    wsRef.current?.close();
    wsRef.current = null;
    setSessionToken('');
    setUser(null);
    setSnapshot(null);
    setWsConnected(false);
    setTesterOpen(false);
    setPairModalOpen(false);
    setActiveTab('dialer');
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'X-Requested-With': 'DialBridge',
      },
    }).catch(() => {});
    await loadAuthStatus();
  }, [sessionToken, loadAuthStatus]);

  if (!user || !sessionToken) {
    if (authLoadError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-sm w-full text-center space-y-3">
            <p className="text-sm font-medium text-red-700">{authLoadError}</p>
            <button
              type="button"
              onClick={() => void loadAuthStatus()}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    if (!authStatus) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 text-sm text-slate-500">
          Loading DialBridge...
        </div>
      );
    }
    if (!commercialMode) {
      return <CommercialStoreView />;
    }
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <div className="flex-1">
          <AuthView
            authStatus={authStatus}
            onRefreshAuthStatus={loadAuthStatus}
            onAuthenticated={({ sessionToken: token, user: nextUser, snapshot: initialSnapshot }) => {
              setSessionToken(token);
              setUser(nextUser);
              setSnapshot(initialSnapshot);
              setActiveTab('dialer');
            }}
          />
        </div>
      </div>
    );
  }

  const safeTab: NavTab =
    activeTab === 'admin' && user.role !== 'admin'
      ? 'dialer'
      : commercialMode && (activeTab === 'apk' || activeTab === 'store')
        ? 'dialer'
        : activeTab;
  const activeMeta = TAB_TITLES[safeTab];
  const deviceOnline = Boolean(snapshot?.device?.connected && wsConnected);

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeTab={safeTab}
        onSelectTab={setActiveTab}
        user={user}
        device={snapshot?.device || null}
        wsConnected={wsConnected}
        onOpenPair={() => setPairModalOpen(true)}
        onOpenTester={() => setTesterOpen(true)}
        onSignOut={() => void handleSignOut()}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        commercialMode={commercialMode}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-slate-900 truncate">
                {activeMeta.title}
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 truncate">
                {activeMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:flex items-center gap-2 pr-3 mr-1 border-r border-slate-200 text-xs text-slate-600 whitespace-nowrap">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  deviceOnline ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
              <span>{deviceOnline ? 'Phone online' : 'Not paired'}</span>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                safeTab === 'guide'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Connection Guide</span>
              <span className="md:hidden">Guide</span>
            </button>
            <button
              type="button"
              onClick={() => setTesterOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Phone Tester</span>
            </button>
            <button
              type="button"
              onClick={() => setPairModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>Pair APK</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {bannerError && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-3"
            >
              <span>{bannerError}</span>
              <button
                type="button"
                onClick={() => setBannerError('')}
                className="text-red-700 underline underline-offset-2 whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {safeTab === 'dialer' && (
            <DialerView
              device={snapshot?.device || null}
              activeCall={snapshot?.activeCall || null}
              callLogs={snapshot?.callLogs || []}
              events={snapshot?.events || []}
              onSendCommand={sendCommand}
              onOpenPair={() => setPairModalOpen(true)}
              onOpenTester={() => setTesterOpen(true)}
              clip={sharedClip}
              onSelectClip={handleSelectClip}
              onClearClip={handleClearClip}
            />
          )}

          {safeTab === 'queue' && (
            <CallQueueView
              roomId={user.roomId}
              sessionToken={sessionToken}
              activeCall={snapshot?.activeCall || null}
              deviceConnected={deviceOnline}
              dtmfRecords={snapshot?.bulkDtmfRecords || []}
              onSendCommand={sendCommand}
              clip={sharedClip}
              onSelectClip={handleSelectClip}
              onClearClip={handleClearClip}
              incomingCampaign={incomingCampaign}
              onCampaignConsumed={() => setIncomingCampaign(null)}
            />
          )}

          {safeTab === 'ivr' && (
            <InboundIvrView
              roomId={user.roomId}
              sessionToken={sessionToken}
              activeCall={snapshot?.activeCall || null}
              deviceConnected={deviceOnline}
              records={snapshot?.inboundIvrRecords || []}
              onSendCommand={sendCommand}
              sharedClip={sharedClip}
              onSelectClip={handleSelectClip}
            />
          )}

          {safeTab === 'ai' && (
            <AiVoiceAgentView
              roomId={user.roomId}
              sessionToken={sessionToken}
              activeCall={snapshot?.activeCall || null}
              deviceConnected={deviceOnline}
              records={snapshot?.aiCallRecords || []}
              onSendCommand={sendCommand}
              incomingJob={incomingAiJob}
              onJobConsumed={() => setIncomingAiJob(null)}
            />
          )}

          {safeTab === 'sms' && (
            <SmsView
              roomId={user.roomId}
              sessionToken={sessionToken}
              smsMessages={snapshot?.smsMessages || []}
              deviceConnected={deviceOnline}
              onSendCommand={sendCommand}
            />
          )}

          {safeTab === 'logs' && (
            <CallLogView
              logs={snapshot?.callLogs || []}
              deviceConnected={deviceOnline}
              onDialNumber={(number, contactName) => {
                setActiveTab('dialer');
                sendCommand({
                  type: 'PLACE_CALL',
                  number,
                  contactName,
                  simSlot: 1,
                });
              }}
              onSyncLogs={() => sendCommand({ type: 'SYNC_LOGS' })}
            />
          )}

          {safeTab === 'api' && (
            <ApiDocsView
              roomId={user.roomId}
              sessionToken={sessionToken}
              serverUrl={serverUrl}
            />
          )}

          {safeTab === 'apk' && <AndroidApkView serverUrl={serverUrl} />}

          {safeTab === 'architecture' && <ArchitectureView />}

          {safeTab === 'guide' && <ConnectionGuideView onNavigate={setActiveTab} />}

          {safeTab === 'store' && !commercialMode && <CommercialStoreView embedded />}

          {safeTab === 'admin' && user.role === 'admin' && (
            <AdminPanelView sessionToken={sessionToken} currentUserId={user.id} />
          )}
        </main>
      </div>

      <PairDeviceModal
        open={pairModalOpen}
        onClose={() => setPairModalOpen(false)}
        roomId={user.roomId}
        pairingCode={snapshot?.pairingCode || ''}
        serverUrl={serverUrl}
        onRotateCode={handleRotateCode}
        onOpenTester={() => setTesterOpen(true)}
      />

      <VirtualPhonePanel
        open={testerOpen}
        onClose={() => setTesterOpen(false)}
        roomId={user.roomId}
        pairingCode={snapshot?.pairingCode || ''}
      />
    </div>
  );
}
