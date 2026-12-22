import {
  Phone,
  ListOrdered,
  MessageSquare,
  Webhook,
  Clock,
  FileCode2,
  Layers,
  Shield,
  Smartphone,
  QrCode,
  LogOut,
  X,
  Sparkles,
  BookOpen,
  PhoneIncoming,
  KeyRound,
} from 'lucide-react';
import type { DeviceInfo, PublicUser } from '../shared/types';

export type NavTab = 'dialer' | 'queue' | 'ivr' | 'ai' | 'sms' | 'logs' | 'api' | 'apk' | 'architecture' | 'guide' | 'store' | 'admin';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  user: PublicUser;
  device: DeviceInfo | null;
  wsConnected: boolean;
  onOpenPair: () => void;
  onOpenTester: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  commercialMode?: boolean;
}

const BASE_NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Phone }> = [
  { id: 'dialer', label: 'Dialer', icon: Phone },
  { id: 'queue', label: 'Call Queue', icon: ListOrdered },
  { id: 'ivr', label: 'Inbound IVR', icon: PhoneIncoming },
  { id: 'ai', label: 'AI Voice Agent', icon: Sparkles },
  { id: 'sms', label: 'SMS', icon: MessageSquare },
  { id: 'logs', label: 'Call Log', icon: Clock },
  { id: 'api', label: 'API & Webhooks', icon: Webhook },
  { id: 'apk', label: 'Android APK', icon: FileCode2 },
  { id: 'architecture', label: 'Architecture', icon: Layers },
  { id: 'guide', label: 'Connection Guide', icon: BookOpen },
  { id: 'store', label: 'Licenses & Store', icon: KeyRound },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  user,
  device,
  wsConnected,
  onOpenPair,
  onOpenTester,
  onSignOut,
  mobileOpen,
  onCloseMobile,
  commercialMode = false,
}: SidebarProps) {
  const isDeviceOnline = Boolean(device?.connected && wsConnected);
  const visibleBase = commercialMode
    ? BASE_NAV_ITEMS.filter((item) => item.id !== 'apk' && item.id !== 'store')
    : BASE_NAV_ITEMS;
  const navItems =
    user.role === 'admin'
      ? [...visibleBase, { id: 'admin' as NavTab, label: 'Admin', icon: Shield }]
      : visibleBase;

  const sidebarBody = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex items-center justify-between px-6 h-16 border-b border-slate-200">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          DialBridge
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1" aria-label="Primary navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="px-2">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <span
              className={`inline-block h-2 w-2 rounded-full shrink-0 ${
                isDeviceOnline ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">
              {isDeviceOnline
                ? device?.name || 'Android Connected'
                : 'No phone connected'}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {isDeviceOnline
              ? `${device?.carrierName || 'SIM 1'} · ${device?.batteryLevel ?? 100}% battery`
              : wsConnected
                ? 'Private room listening'
                : 'Reconnecting bridge'}
          </p>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              onOpenPair();
              onCloseMobile();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <QrCode className="h-3.5 w-3.5 shrink-0" />
            <span>Pair Android APK</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenTester();
              onCloseMobile();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0" />
            <span>Phone Tester</span>
          </button>
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">{user.name}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {user.role === 'admin' ? 'Master Admin' : 'Private User'}
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-60 shrink-0 h-screen sticky top-0">
        {sidebarBody}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}
