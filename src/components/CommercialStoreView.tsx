import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { LandingPageSection } from './LandingPageSection';
import { downloadAndroidProjectZip } from '../lib/androidProject';

interface PlanRow {
  code: string;
  name: string;
  description: string;
  priceInrPaise: number;
  licenseCount: number;
  trialHours: number | null;
  updateDays: number;
  isActive: boolean;
}

interface ReleaseRow {
  id: number;
  edition: string;
  version: string;
  downloadUrl?: string;
  sha256: string;
  notes: string;
  publishedAt: string;
}

interface PortalUser {
  id: number;
  name: string;
  email: string;
  phone: string;
  role: string;
  createdAt?: string;
}

interface PortalLicense {
  id: string;
  licenseKey: string;
  keyPrefix: string;
  keyBatchId: string;
  planCode: string;
  edition: string;
  status: string;
  activatedAt: string | null;
  expiresAt: string | null;
  updatesUntil: string | null;
  machineBound: boolean;
  machineLabel: string | null;
  resetCount: number;
  lastResetAt: string | null;
  lastCheckInAt: string | null;
  createdAt: string;
}

interface PortalOrder {
  id: string;
  planCode: string;
  orderType: string;
  targetLicenseId: string | null;
  targetBatchId: string | null;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  amountPaise: number;
  currency: string;
  status: string;
  paidAt: string | null;
  createdAt: string;
}

interface PortalOverview {
  user: PortalUser;
  serverNow: string;
  hasClaimedTrial: boolean;
  hasDownloadAccess: boolean;
  licenses: PortalLicense[];
  orders: PortalOrder[];
  releases: ReleaseRow[];
}

interface AdminOverview {
  stats: {
    totalCustomers: number;
    activeTrials: number;
    activePaidKeys: number;
    paidRevenuePaise: number;
  };
  plans: PlanRow[];
  customers: Array<{
    id: number;
    name: string;
    email: string;
    phone: string;
    role: string;
    createdAt: string;
  }>;
  licenses: Array<{
    id: string;
    keyPrefix: string;
    planCode: string;
    edition: string;
    status: string;
    ownerEmail: string;
    ownerName: string;
    ownerPhone: string;
    machineBound: boolean;
    expiresAt: string | null;
    updatesUntil: string | null;
    lastCheckInAt: string | null;
    createdAt: string;
  }>;
  orders: Array<{
    id: string;
    ownerEmail: string;
    ownerPhone: string;
    planCode: string;
    orderType: string;
    razorpayOrderId: string;
    razorpayPaymentId: string | null;
    amountPaise: number;
    status: string;
    paidAt: string | null;
    createdAt: string;
  }>;
  releases: ReleaseRow[];
}

interface CommercialStoreViewProps {
  embedded?: boolean;
}

type RazorpayHandlerResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type CheckoutPayload = {
  planCode:
    | 'single_onetime'
    | 'reseller_25_pack'
    | 'updates_renewal_single'
    | 'updates_renewal_reseller';
  licenseId?: string;
  keyBatchId?: string;
};

type PendingAction =
  | { type: 'trial' }
  | { type: 'buy'; payload: CheckoutPayload }
  | null;

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

function formatInr(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

function formatCountdown(targetIso: string | null, serverOffsetMs: number, nowTick: number): string {
  if (!targetIso) return '';
  const serverNow = nowTick + serverOffsetMs;
  const remaining = new Date(targetIso).getTime() - serverNow;
  if (remaining <= 0) return 'Expired';
  const hrs = Math.floor(remaining / (1000 * 60 * 60));
  const mins = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
  const secs = Math.floor((remaining % (1000 * 60)) / 1000);
  return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

function formatPlanLabel(code: string): string {
  switch (code) {
    case 'single_trial':
      return '24h Trial';
    case 'single_onetime':
      return 'Single-User License';
    case 'reseller_25_pack':
      return 'Reseller 25-Key Pack';
    case 'updates_renewal_single':
      return 'Single-User Updates Renewal';
    case 'updates_renewal_reseller':
      return 'Reseller Batch Updates Renewal';
    default:
      return code;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function csvCell(val: string | number | boolean | null | undefined): string {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function CommercialStoreView({ embedded = false }: CommercialStoreViewProps) {
  // Custom portal session (Bearer token kept strictly in React memory + HttpOnly cookie fallback)
  const [sessionToken, setSessionToken] = useState('');
  const [currentUser, setCurrentUser] = useState<PortalUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [needsOwnerSetup, setNeedsOwnerSetup] = useState(false);

  // Auth form fields
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formPassword, setFormPassword] = useState('');

  // Profile edit fields
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');

  // Navigation
  const [activeSection, setActiveSection] = useState<'store' | 'portal' | 'admin'>(
    embedded ? 'portal' : 'store'
  );
  const [portalTab, setPortalTab] = useState<'licenses' | 'shop' | 'downloads' | 'orders'>(
    'licenses'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Store & portal data
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [publicReleases, setPublicReleases] = useState<ReleaseRow[]>([]);
  const [razorpayConfigured, setRazorpayConfigured] = useState(false);
  const [portal, setPortal] = useState<PortalOverview | null>(null);
  const [adminData, setAdminData] = useState<AdminOverview | null>(null);

  const [busyAction, setBusyAction] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  // Admin release form
  const [relMode, setRelMode] = useState<'upload' | 'url'>('upload');
  const [relEdition, setRelEdition] = useState<'windows_bundle' | 'apk'>('windows_bundle');
  const [relVersion, setRelVersion] = useState('1.0.0');
  const [relUrl, setRelUrl] = useState('');
  const [relSha, setRelSha] = useState('');
  const [relNotes, setRelNotes] = useState('');
  const [relFile, setRelFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadingRelease, setUploadingRelease] = useState(false);

  // Admin price editor state
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});

  const portalFetch = useCallback(
    (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      headers.set('X-Requested-With', 'DialBridge');
      if (sessionToken) {
        headers.set('Authorization', `Bearer ${sessionToken}`);
      }
      return fetch(url, {
        ...init,
        credentials: 'include',
        headers,
      });
    },
    [sessionToken]
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadStore = useCallback(async () => {
    try {
      const res = await fetch('/api/store/plans');
      if (!res.ok) return;
      const data = (await res.json()) as {
        plans: PlanRow[];
        releases: ReleaseRow[];
        razorpayConfigured: boolean;
        serverNow: string;
      };
      setPlans(data.plans || []);
      setPublicReleases(data.releases || []);
      setRazorpayConfigured(Boolean(data.razorpayConfigured));
      if (data.serverNow) {
        setServerOffsetMs(new Date(data.serverNow).getTime() - Date.now());
      }
    } catch {
      // Quiet retry on action
    }
  }, []);

  const checkSession = useCallback(async () => {
    try {
      const [meRes, statusRes] = await Promise.all([
        fetch('/api/portal/auth/me', {
          credentials: 'include',
          headers: { 'X-Requested-With': 'DialBridge' },
        }),
        fetch('/api/portal/auth/status').catch(() => null),
      ]);
      if (statusRes?.ok) {
        const s = (await statusRes.json()) as { needsOwnerSetup?: boolean };
        setNeedsOwnerSetup(Boolean(s.needsOwnerSetup));
      }
      if (meRes.ok) {
        const data = (await meRes.json()) as { sessionToken: string; user: PortalUser };
        setSessionToken(data.sessionToken || '');
        setCurrentUser(data.user);
        setProfileName(data.user.name);
        setProfilePhone(data.user.phone);
      } else {
        setSessionToken('');
        setCurrentUser(null);
      }
    } catch {
      // Server unreachable
    } finally {
      setAuthReady(true);
    }
  }, []);

  const loadPortal = useCallback(async () => {
    if (!currentUser) {
      setPortal(null);
      return;
    }
    try {
      const res = await portalFetch('/api/portal/overview');
      if (!res.ok) {
        if (res.status === 401) {
          setSessionToken('');
          setCurrentUser(null);
          setPortal(null);
        }
        return;
      }
      const data = (await res.json()) as PortalOverview;
      setPortal(data);
      setProfileName(data.user.name);
      setProfilePhone(data.user.phone);
      if (data.serverNow) {
        setServerOffsetMs(new Date(data.serverNow).getTime() - Date.now());
      }
    } catch {
      // Ignore silent load errors
    }
  }, [currentUser, portalFetch]);

  const loadAdmin = useCallback(async () => {
    if (!currentUser || currentUser.role !== 'owner') {
      setAdminData(null);
      return;
    }
    try {
      const res = await portalFetch('/api/store/admin/overview');
      if (!res.ok) {
        setAdminData(null);
        return;
      }
      const data = (await res.json()) as AdminOverview;
      setAdminData(data);
      const drafts: Record<string, string> = {};
      for (const p of data.plans) {
        drafts[p.code] = String(Math.round(p.priceInrPaise / 100));
      }
      setPriceDrafts(drafts);
    } catch {
      setAdminData(null);
    }
  }, [currentUser, portalFetch]);

  useEffect(() => {
    void loadStore();
    void checkSession();
  }, [loadStore, checkSession]);

  useEffect(() => {
    if (currentUser) {
      void loadPortal();
      void loadAdmin();
    } else {
      setPortal(null);
      setAdminData(null);
    }
  }, [currentUser, loadPortal, loadAdmin]);

  const singlePlan = useMemo(
    () => plans.find((p) => p.code === 'single_onetime'),
    [plans]
  );
  const resellerPlan = useMemo(
    () => plans.find((p) => p.code === 'reseller_25_pack'),
    [plans]
  );
  const renewalSinglePlan = useMemo(
    () => plans.find((p) => p.code === 'updates_renewal_single'),
    [plans]
  );
  const renewalResellerPlan = useMemo(
    () => plans.find((p) => p.code === 'updates_renewal_reseller'),
    [plans]
  );

  // Group reseller keys into batches so buyers can renew a full 25-key batch in 1 click
  const resellerBatches = useMemo(() => {
    const map = new Map<
      string,
      { batchId: string; keys: PortalLicense[]; updatesUntil: string | null }
    >();
    for (const lic of portal?.licenses || []) {
      if (lic.edition !== 'reseller_key') continue;
      const existing = map.get(lic.keyBatchId);
      if (existing) {
        existing.keys.push(lic);
        if (
          lic.updatesUntil &&
          (!existing.updatesUntil || lic.updatesUntil > existing.updatesUntil)
        ) {
          existing.updatesUntil = lic.updatesUntil;
        }
      } else {
        map.set(lic.keyBatchId, {
          batchId: lic.keyBatchId,
          keys: [lic],
          updatesUntil: lic.updatesUntil,
        });
      }
    }
    return Array.from(map.values());
  }, [portal?.licenses]);

  const paidSingleLicenses = useMemo(
    () =>
      (portal?.licenses || []).filter(
        (l) => l.edition === 'single' && l.planCode !== 'single_trial'
      ),
    [portal?.licenses]
  );

  const navigateToAnchor = (anchorId: string) => {
    setMobileMenuOpen(false);
    if (activeSection !== 'store') {
      setActiveSection('store');
      window.setTimeout(() => {
        document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
      return;
    }
    document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth' });
  };

  const openPortalAuth = (mode: 'login' | 'register', action: PendingAction = null) => {
    setError('');
    setMessage('');
    setAuthMode(mode);
    setPendingAction(action);
    setActiveSection('portal');
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const runTrialClaim = async (tokenOverride?: string) => {
    setError('');
    setMessage('');
    setBusyAction('trial');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'DialBridge',
      };
      const tok = tokenOverride || sessionToken;
      if (tok) headers.Authorization = `Bearer ${tok}`;

      const res = await fetch('/api/portal/trial', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        licenseKey?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || 'Could not start your 24-hour free trial.');
        setActiveSection('portal');
        setPortalTab('licenses');
        await loadPortal();
        return;
      }
      setMessage(
        'Your 24-hour Single-User trial is active. Copy your key and download the software below.'
      );
      setActiveSection('portal');
      setPortalTab('licenses');
      await loadPortal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Trial activation failed.');
    } finally {
      setBusyAction('');
    }
  };

  const runCheckout = async (payload: CheckoutPayload, tokenOverride?: string) => {
    setError('');
    setMessage('');
    setBusyAction(payload.licenseId || payload.keyBatchId || payload.planCode);
    try {
      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        setError('Could not load Razorpay Checkout. Check your internet connection.');
        return;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'DialBridge',
      };
      const tok = tokenOverride || sessionToken;
      if (tok) headers.Authorization = `Bearer ${tok}`;

      const orderRes = await fetch('/api/payments/razorpay/order', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(payload),
      });
      const orderData = (await orderRes.json()) as {
        keyId?: string;
        orderId?: string;
        amount?: number;
        currency?: string;
        planName?: string;
        orderType?: string;
        customerEmail?: string;
        customerName?: string;
        customerPhone?: string;
        error?: string;
      };
      if (!orderRes.ok || !orderData.keyId || !orderData.orderId) {
        setError(orderData.error || 'Payment checkout is not ready yet.');
        return;
      }

      const rzp = new window.Razorpay({
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency || 'INR',
        name: 'DialBridge',
        description: orderData.planName || 'DialBridge License',
        order_id: orderData.orderId,
        prefill: {
          email: orderData.customerEmail || '',
          name: orderData.customerName || '',
          contact: orderData.customerPhone || '',
        },
        theme: { color: '#0f172a' },
        handler: async (response: RazorpayHandlerResponse) => {
          setBusyAction('verify');
          try {
            const verifyRes = await fetch('/api/payments/razorpay/verify', {
              method: 'POST',
              credentials: 'include',
              headers,
              body: JSON.stringify(response),
            });
            const verifyData = (await verifyRes.json()) as {
              ok?: boolean;
              orderType?: string;
              keysCount?: number;
              error?: string;
            };
            if (!verifyRes.ok) {
              setError(verifyData.error || 'Payment received — confirming via webhook shortly.');
            } else if (verifyData.orderType === 'renewal') {
              setMessage(
                `Renewal confirmed! Extended updates & support by 1 year for ${verifyData.keysCount || 1} key(s).`
              );
              setActiveSection('portal');
              setPortalTab('licenses');
              await loadPortal();
              await loadAdmin();
            } else {
              setMessage(
                `Payment confirmed! Generated ${verifyData.keysCount || 1} perpetual license key(s) with 1 year of updates and support.`
              );
              setActiveSection('portal');
              setPortalTab('licenses');
              await loadPortal();
              await loadAdmin();
            }
          } finally {
            setBusyAction('');
          }
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setBusyAction('');
    }
  };

  const handleClaimTrial = () => {
    if (!currentUser) {
      openPortalAuth('register', { type: 'trial' });
      return;
    }
    void runTrialClaim();
  };

  const handleCheckout = (payload: CheckoutPayload) => {
    if (!currentUser) {
      openPortalAuth('register', { type: 'buy', payload });
      return;
    }
    void runCheckout(payload);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const email = formEmail.trim().toLowerCase();
    const password = formPassword;

    if (authMode === 'register') {
      const name = formName.trim();
      const phone = formPhone.trim();
      if (name.length < 2) {
        setError('Full name is required.');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        setError('Please enter a valid email address.');
        return;
      }
      const digits = phone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        setError('A valid phone number (10–15 digits) is required.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
    }

    setBusyAction('auth');
    try {
      const endpoint =
        authMode === 'register' ? '/api/portal/auth/register' : '/api/portal/auth/login';
      const bodyPayload =
        authMode === 'register'
          ? { name: formName.trim(), email, phone: formPhone.trim(), password }
          : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json()) as {
        sessionToken?: string;
        user?: PortalUser;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setError(data.error || 'Authentication failed. Please check your details.');
        return;
      }

      const token = data.sessionToken || '';
      setSessionToken(token);
      setCurrentUser(data.user);
      setProfileName(data.user.name);
      setProfilePhone(data.user.phone);
      setFormPassword('');
      setActiveSection('portal');
      setPortalTab('licenses');

      const action = pendingAction;
      setPendingAction(null);
      if (action?.type === 'trial') {
        await runTrialClaim(token);
      } else if (action?.type === 'buy') {
        setPortalTab('shop');
        await runCheckout(action.payload, token);
      } else {
        setMessage(
          authMode === 'register'
            ? `Welcome, ${data.user.name}! Your customer account is ready.`
            : `Welcome back, ${data.user.name}.`
        );
      }
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setBusyAction('');
    }
  };

  const handleLogout = async () => {
    await portalFetch('/api/portal/auth/logout', { method: 'POST' }).catch(() => {});
    setSessionToken('');
    setCurrentUser(null);
    setPortal(null);
    setAdminData(null);
    setPendingAction(null);
    setMessage('');
    setError('');
    if (!embedded) setActiveSection('store');
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusyAction('profile');
    try {
      const res = await portalFetch('/api/portal/auth/profile', {
        method: 'POST',
        body: JSON.stringify({ name: profileName.trim(), phone: profilePhone.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; user?: PortalUser; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error || 'Could not update profile.');
        return;
      }
      setCurrentUser(data.user);
      setMessage('Account details updated.');
      await loadPortal();
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadRelease = async (releaseId: number) => {
    setError('');
    setBusyAction(`dl-${releaseId}`);
    try {
      const res = await portalFetch('/api/portal/download-link', {
        method: 'POST',
        body: JSON.stringify({ releaseId }),
      });
      const data = (await res.json()) as { downloadUrl?: string; error?: string };
      if (!res.ok || !data.downloadUrl) {
        setError(data.error || 'Download is locked for this account.');
        return;
      }
      const a = document.createElement('a');
      a.href = data.downloadUrl;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setMessage('Download started. Your signed link remains valid for 15 minutes.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start download.');
    } finally {
      setBusyAction('');
    }
  };

  const handleResetMachine = async (licenseId: string) => {
    setError('');
    setMessage('');
    const res = await portalFetch(
      `/api/portal/licenses/${encodeURIComponent(licenseId)}/reset-machine`,
      { method: 'POST' }
    );
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok) {
      setError(data.error || 'Could not reset machine binding.');
      return;
    }
    setMessage('Machine binding cleared. You can activate this key on your new Windows PC.');
    await loadPortal();
  };

  const copyText = (text: string, tag: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(tag);
    window.setTimeout(() => setCopiedKey(''), 1800);
  };

  const exportKeysCsv = (keys: PortalLicense[]) => {
    const header = ['License Key', 'Edition', 'Status', 'Updates Until', 'Machine Bound']
      .map(csvCell)
      .join(',');
    const rows = keys.map((l) =>
      [
        l.licenseKey,
        l.edition === 'reseller_key' ? 'Reseller Key' : 'Single-User',
        l.status,
        l.updatesUntil ? l.updatesUntil.slice(0, 10) : '',
        l.machineBound ? 'Yes' : 'No',
      ]
        .map(csvCell)
        .join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dialbridge-license-keys-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSavePlanPrice = async (code: string) => {
    const parsed = Number(priceDrafts[code]);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    setError('');
    const res = await portalFetch(`/api/store/admin/plans/${encodeURIComponent(code)}`, {
      method: 'POST',
      body: JSON.stringify({ priceInr: parsed }),
    });
    if (!res.ok) {
      setError('Could not update plan price.');
      return;
    }
    setMessage('Plan pricing updated.');
    await loadStore();
    await loadAdmin();
  };

  const handlePublishRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (relMode === 'upload') {
      if (!relFile) {
        setError(
          relEdition === 'apk'
            ? 'Choose an Android .apk file to upload.'
            : 'Choose a Windows .exe, .zip, or .msi file to upload.'
        );
        return;
      }
      setUploadingRelease(true);
      setUploadProgress(0);
      try {
        const initRes = await portalFetch('/api/store/admin/releases/upload-init', {
          method: 'POST',
          body: JSON.stringify({
            edition: relEdition,
            version: relVersion,
            filename: relFile.name,
            totalBytes: relFile.size,
            notes: relNotes,
          }),
        });
        const initData = (await initRes.json()) as {
          uploadId?: string;
          chunkSizeBytes?: number;
          error?: string;
        };
        if (!initRes.ok || !initData.uploadId) {
          setError(initData.error || 'Could not start file upload.');
          return;
        }

        const chunkSize = initData.chunkSizeBytes || 4 * 1024 * 1024;
        let offset = 0;
        while (offset < relFile.size) {
          const end = Math.min(offset + chunkSize, relFile.size);
          const slice = relFile.slice(offset, end);
          const chunkRes = await portalFetch(
            `/api/store/admin/releases/upload-chunk/${encodeURIComponent(initData.uploadId)}`,
            {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-Upload-Offset': String(offset),
              },
              body: slice,
            }
          );
          if (!chunkRes.ok) {
            const errData = (await chunkRes.json().catch(() => ({}))) as { error?: string };
            setError(errData.error || 'Upload interrupted. Please try again.');
            return;
          }
          offset = end;
          setUploadProgress(Math.min(99, Math.round((offset / relFile.size) * 100)));
        }

        const doneRes = await portalFetch(
          `/api/store/admin/releases/upload-complete/${encodeURIComponent(initData.uploadId)}`,
          { method: 'POST' }
        );
        const doneData = (await doneRes.json()) as { ok?: boolean; error?: string };
        if (!doneRes.ok) {
          setError(doneData.error || 'Could not finalize uploaded release.');
          return;
        }

        setUploadProgress(100);
        setRelFile(null);
        setRelNotes('');
        setMessage('Installer uploaded and published — buyers can download it immediately.');
        await loadStore();
        await loadPortal();
        await loadAdmin();
      } catch {
        setError('Network error during upload. Please try again.');
      } finally {
        setUploadingRelease(false);
        window.setTimeout(() => setUploadProgress(null), 1200);
      }
      return;
    }

    const res = await portalFetch('/api/store/admin/releases', {
      method: 'POST',
      body: JSON.stringify({
        edition: relEdition,
        version: relVersion,
        downloadUrl: relUrl,
        sha256: relSha,
        notes: relNotes,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok) {
      setError(data.error || 'Could not publish release.');
      return;
    }
    setRelUrl('');
    setRelSha('');
    setRelNotes('');
    setMessage('Release published — buyers can download it immediately.');
    await loadStore();
    await loadPortal();
    await loadAdmin();
  };

  const handleDeleteRelease = async (id: number) => {
    await portalFetch(`/api/store/admin/releases/${id}`, { method: 'DELETE' });
    await loadStore();
    await loadPortal();
    await loadAdmin();
  };

  const handleAdminLicenseAction = async (
    licenseId: string,
    payload: { status?: string; resetMachine?: boolean; extendUpdateDays?: number }
  ) => {
    await portalFetch(`/api/store/admin/licenses/${encodeURIComponent(licenseId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadAdmin();
    await loadPortal();
  };

  const handleDownloadApkProject = async () => {
    setError('');
    setBusyAction('apk-zip');
    try {
      await downloadAndroidProjectZip(window.location.origin);
      setMessage(
        'Downloaded dialbridge-android-agent.zip. Unzip it and open in Android Studio to build your APK.'
      );
    } catch {
      setError('Could not prepare the Android APK project ZIP.');
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadSchemaSql = async () => {
    setError('');
    try {
      const res = await portalFetch('/api/store/admin/schema.sql');
      if (!res.ok) {
        setError('Could not download PostgreSQL schema file.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'dialbridge-schema.sql';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('Schema download failed.');
    }
  };

  const activeTrial = portal?.licenses.find(
    (l) => l.planCode === 'single_trial' && l.status === 'trial'
  );
  const isOwner = currentUser?.role === 'owner';

  return (
    <div className={embedded ? 'space-y-6' : 'min-h-screen bg-white text-slate-900'}>
      {/* Strict 3-Zone Top Navigation Bar (NO Web App link!) */}
      {!embedded && (
        <header className="sticky top-0 z-40 h-[72px] bg-white/90 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 flex items-center justify-between gap-8">
          <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-8">
            {/* Zone 1: Single-element brand wordmark */}
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setActiveSection('store');
                setMobileMenuOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="text-lg font-bold tracking-[-0.02em] text-slate-950 whitespace-nowrap shrink-0"
            >
              DialBridge
            </a>

            {/* Zone 2: 4 concise single-line text nav links */}
            <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
              <button
                type="button"
                onClick={() => navigateToAnchor('features')}
                className="hover:text-slate-950 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Features
              </button>
              <button
                type="button"
                onClick={() => navigateToAnchor('how-it-works')}
                className="hover:text-slate-950 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                How It Works
              </button>
              <button
                type="button"
                onClick={() => navigateToAnchor('pricing')}
                className="hover:text-slate-950 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Pricing
              </button>
              <button
                type="button"
                onClick={() => navigateToAnchor('faq')}
                className="hover:text-slate-950 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                FAQ
              </button>
            </nav>

            {/* Zone 3: 1 primary action */}
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveSection('portal');
                  setMobileMenuOpen(false);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="px-4 py-2.5 text-xs font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {currentUser ? 'My Portal' : 'Customer Portal'}
              </button>
              <button
                type="button"
                aria-label="Toggle navigation menu"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="md:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Mobile Dropdown Drawer */}
      {!embedded && mobileMenuOpen && (
        <div className="md:hidden sticky top-16 z-30 bg-white border-b border-slate-200 px-4 py-3 flex flex-col gap-1 text-sm font-medium text-slate-700">
          <button
            type="button"
            onClick={() => navigateToAnchor('features')}
            className="text-left py-2.5 px-2 rounded-lg hover:bg-slate-50"
          >
            Features
          </button>
          <button
            type="button"
            onClick={() => navigateToAnchor('how-it-works')}
            className="text-left py-2.5 px-2 rounded-lg hover:bg-slate-50"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => navigateToAnchor('pricing')}
            className="text-left py-2.5 px-2 rounded-lg hover:bg-slate-50"
          >
            Pricing
          </button>
          <button
            type="button"
            onClick={() => navigateToAnchor('faq')}
            className="text-left py-2.5 px-2 rounded-lg hover:bg-slate-50"
          >
            FAQ
          </button>
        </div>
      )}

      {/* Feedback Banners (full-width centered container so they work on both landing and portal) */}
      {(error || message) && (
        <div className={embedded ? 'space-y-2' : 'max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-2'}>
          {error && (
            <div
              role="alert"
              className="px-4 py-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError('')}
                className="underline shrink-0 whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          )}
          {message && (
            <div className="px-4 py-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-3">
              <span>{message}</span>
              <button
                type="button"
                onClick={() => setMessage('')}
                className="underline shrink-0 whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Embedded mode toolbar */}
      {embedded && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveSection('portal')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeSection === 'portal'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Customer Portal
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('store')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeSection === 'store'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Plans &amp; Pricing
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setActiveSection('admin')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    activeSection === 'admin'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Owner Console
                </button>
              )}
            </div>

            {currentUser && (
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <span className="truncate max-w-[200px]">{currentUser.email}</span>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Log Out</span>
                </button>
              </div>
            )}
          </div>
        )}

      {/* PUBLIC LANDING PAGE (Full-bleed architectural layout) */}
      {activeSection === 'store' && (
        <LandingPageSection
          embedded={embedded}
          isSignedIn={Boolean(currentUser)}
          busyAction={busyAction}
          razorpayConfigured={razorpayConfigured}
          publicReleasesCount={publicReleases.length}
          singlePlan={singlePlan}
          resellerPlan={resellerPlan}
          renewalSinglePlan={renewalSinglePlan}
          renewalResellerPlan={renewalResellerPlan}
          onClaimTrial={handleClaimTrial}
          onBuyPlan={(planCode) => handleCheckout({ planCode })}
          onOpenPortal={(mode = 'login') => openPortalAuth(mode)}
          onNavigateAnchor={navigateToAnchor}
        />
      )}

      {/* Centered workspace container for Customer Portal & Owner Console */}
      {activeSection !== 'store' && (
        <div
          className={
            embedded
              ? 'space-y-6'
              : 'min-h-[calc(100vh-72px)] bg-slate-50 py-8 sm:py-12'
          }
        >
          <div className={embedded ? 'space-y-6' : 'max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8'}>
        {/* ================================================================= */}
        {activeSection === 'portal' && (
          <div className="space-y-6">
            {!authReady ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                Loading your customer portal...
              </div>
            ) : !currentUser ? (
              <section className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-7 sm:p-8 space-y-6">
                <div className="text-center space-y-1.5">
                  <KeyRound className="h-7 w-7 text-slate-700 mx-auto" />
                  <h2 className="text-xl font-bold text-slate-900">Customer Portal</h2>
                  <p className="text-xs text-slate-600">
                    {pendingAction?.type === 'trial'
                      ? 'Create an account to activate your 24-hour free trial.'
                      : pendingAction?.type === 'buy'
                        ? 'Register or log in to complete checkout and receive your license keys.'
                        : 'Register or log in to buy, renew, and download DialBridge licenses.'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setError('');
                    }}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                      authMode === 'register'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Register
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setError('');
                    }}
                    className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                      authMode === 'login'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Log In
                  </button>
                </div>

                {needsOwnerSetup && (
                  <p className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <strong>First-time Owner setup:</strong> No owner account exists yet. Create your account on the <strong>Register</strong> tab — the first registered account automatically receives Owner Console access.
                  </p>
                )}

                <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-4">
                  {authMode === 'register' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Full Name <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        autoComplete="name"
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        placeholder="Enter your full name"
                        className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Email Address <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  {authMode === 'register' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Phone Number <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="tel"
                        required
                        autoComplete="tel"
                        value={formPhone}
                        onChange={(e) => setFormPhone(e.target.value)}
                        placeholder="+91 98765 43210"
                        className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Password <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="password"
                      required
                      minLength={authMode === 'register' ? 8 : 1}
                      autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                      value={formPassword}
                      onChange={(e) => setFormPassword(e.target.value)}
                      placeholder={
                        authMode === 'register' ? 'At least 8 characters' : 'Enter your password'
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === 'auth'}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors"
                  >
                    {busyAction === 'auth'
                      ? 'Please wait...'
                      : authMode === 'register'
                        ? 'Create Account'
                        : 'Log In'}
                  </button>
                </form>

                {!embedded && (
                  <button
                    type="button"
                    onClick={() => setActiveSection('store')}
                    className="w-full text-center text-xs text-slate-500 hover:text-slate-900"
                  >
                    ← Back to Landing Page
                  </button>
                )}
              </section>
            ) : (
              <>
                {/* Portal Header */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-2xl font-bold text-slate-900">Customer Portal</h2>
                    <p className="mt-1 text-xs text-slate-600">
                      {currentUser.name} · {currentUser.email}
                      {currentUser.phone ? ` · ${currentUser.phone}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {isOwner && !embedded && (
                      <button
                        type="button"
                        onClick={() => setActiveSection('admin')}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                      >
                        Owner Console
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadPortal()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Refresh</span>
                    </button>
                    {!embedded && (
                      <button
                        type="button"
                        onClick={() => void handleLogout()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Log Out</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Portal Sub-Navigation */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
                  {(
                    [
                      ['licenses', 'My Licenses'],
                      ['shop', 'Buy / Renew'],
                      ['downloads', 'Downloads'],
                      ['orders', 'Orders & Profile'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPortalTab(id)}
                      className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        portalTab === id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Live 24h Trial Countdown */}
                {activeTrial && activeTrial.expiresAt && (
                  <section className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-emerald-900">
                        24-Hour Free Trial Active
                      </p>
                      <p className="mt-1 text-xs text-emerald-800">
                        Locks automatically in{' '}
                        <span className="font-mono font-semibold tabular-nums">
                          {formatCountdown(activeTrial.expiresAt, serverOffsetMs, nowTick)}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCheckout({ planCode: 'single_onetime' })}
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      Upgrade — {formatInr(singlePlan?.priceInrPaise ?? 499900)}
                    </button>
                  </section>
                )}

                {/* PORTAL TAB: MY LICENSES */}
                {portalTab === 'licenses' && (
                  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Your License Keys ({portal?.licenses.length ?? 0})
                      </h3>
                      {(portal?.licenses.length ?? 0) > 0 && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                portal!.licenses.map((l) => l.licenseKey).join('\n'),
                                'all'
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                          >
                            {copiedKey === 'all' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedKey === 'all' ? 'Copied All' : 'Copy All'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => exportKeysCsv(portal!.licenses)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Export CSV</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {(portal?.licenses.length ?? 0) === 0 ? (
                      <div className="p-8 text-center space-y-3">
                        <p className="text-xs text-slate-500">
                          You don&apos;t have any license keys yet.
                        </p>
                        <div className="flex flex-wrap justify-center gap-2">
                          {!portal?.hasClaimedTrial && (
                            <button
                              type="button"
                              onClick={handleClaimTrial}
                              className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                            >
                              Start 24-Hour Trial
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPortalTab('shop')}
                            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                          >
                            Purchase License
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                              <th className="py-3 px-6">License Key</th>
                              <th className="py-3 px-4">Type</th>
                              <th className="py-3 px-4">Status</th>
                              <th className="py-3 px-4">Expiry / Updates Until</th>
                              <th className="py-3 px-6">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-xs">
                            {portal?.licenses.map((lic) => (
                              <tr key={lic.id}>
                                <td className="py-3 px-6 font-mono text-slate-900 whitespace-nowrap">
                                  {lic.licenseKey}
                                </td>
                                <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                                  {lic.planCode === 'single_trial'
                                    ? '24h Trial'
                                    : lic.edition === 'reseller_key'
                                      ? 'Reseller Key'
                                      : 'Single-User'}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap font-medium capitalize">
                                  <span
                                    className={
                                      lic.status === 'active'
                                        ? 'text-emerald-700'
                                        : lic.status === 'trial'
                                          ? 'text-amber-700'
                                          : 'text-red-700'
                                    }
                                  >
                                    {lic.status}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-slate-600 font-mono tabular-nums whitespace-nowrap">
                                  {lic.status === 'trial' && lic.expiresAt
                                    ? formatCountdown(lic.expiresAt, serverOffsetMs, nowTick)
                                    : lic.updatesUntil
                                      ? `Updates: ${lic.updatesUntil.slice(0, 10)}`
                                      : 'Perpetual'}
                                </td>
                                <td className="py-3 px-6 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => copyText(lic.licenseKey, lic.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700"
                                    >
                                      {copiedKey === lic.id ? (
                                        <Check className="h-3 w-3 text-emerald-700" />
                                      ) : (
                                        <Copy className="h-3 w-3" />
                                      )}
                                      <span>{copiedKey === lic.id ? 'Copied' : 'Copy'}</span>
                                    </button>
                                    {lic.machineBound && lic.status === 'active' && (
                                      <button
                                        type="button"
                                        onClick={() => void handleResetMachine(lic.id)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        <span>Reset PC</span>
                                      </button>
                                    )}
                                    {lic.edition === 'single' &&
                                      lic.planCode !== 'single_trial' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleCheckout({
                                              planCode: 'updates_renewal_single',
                                              licenseId: lic.id,
                                            })
                                          }
                                          className="px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-medium"
                                        >
                                          Renew +1y
                                        </button>
                                      )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {/* PORTAL TAB: BUY NEW OR RENEW LICENSES */}
                {portalTab === 'shop' && (
                  <div className="space-y-8">
                    {/* Buy New Licenses */}
                    <section className="space-y-4">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">Purchase New Licenses</h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Keys generate instantly after Razorpay checkout and include 1 year of updates &amp; support.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
                          <div>
                            <h4 className="text-base font-bold text-slate-900">
                              Single-User License
                            </h4>
                            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                              {formatInr(singlePlan?.priceInrPaise ?? 499900)}
                            </p>
                            <p className="mt-2 text-xs text-slate-600">
                              1 perpetual license key for 1 Windows PC + 1 year of updates &amp; support.
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busyAction === 'single_onetime'}
                              onClick={() => handleCheckout({ planCode: 'single_onetime' })}
                              className="flex-1 py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                            >
                              {busyAction === 'single_onetime' ? 'Opening...' : 'Buy Single-User'}
                            </button>
                            {!portal?.hasClaimedTrial && (
                              <button
                                type="button"
                                disabled={busyAction === 'trial'}
                                onClick={handleClaimTrial}
                                className="py-2.5 px-4 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg whitespace-nowrap"
                              >
                                24h Free Trial
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="bg-slate-900 text-white rounded-xl p-6 flex flex-col justify-between gap-5">
                          <div>
                            <h4 className="text-base font-bold">Reseller 25-Key Pack</h4>
                            <p className="mt-1 text-2xl font-bold font-mono tabular-nums">
                              {formatInr(resellerPlan?.priceInrPaise ?? 1499900)}
                            </p>
                            <p className="mt-2 text-xs text-slate-300">
                              25 perpetual license keys + compiled software only + 1 year of updates &amp; support.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busyAction === 'reseller_25_pack'}
                            onClick={() => handleCheckout({ planCode: 'reseller_25_pack' })}
                            className="w-full py-2.5 px-4 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg whitespace-nowrap"
                          >
                            {busyAction === 'reseller_25_pack'
                              ? 'Opening...'
                              : 'Buy Reseller 25-Key Pack'}
                          </button>
                        </div>
                      </div>
                    </section>

                    {/* Renew Updates & Support */}
                    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-6 py-4 border-b border-slate-200">
                        <h3 className="text-sm font-semibold text-slate-900">
                          Renew 1-Year Updates &amp; Support
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Extend software download updates and support by 365 days from your current expiry date (or today if already expired).
                        </p>
                      </div>

                      {paidSingleLicenses.length === 0 && resellerBatches.length === 0 ? (
                        <p className="p-6 text-xs text-slate-500">
                          No paid licenses available to renew yet. Once you own a Single-User key or Reseller 25-key batch, renewal controls will appear here.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {paidSingleLicenses.map((lic) => (
                            <div
                              key={lic.id}
                              className="p-5 sm:px-6 flex flex-wrap items-center justify-between gap-4"
                            >
                              <div>
                                <p className="text-sm font-semibold text-slate-900">
                                  Single-User ·{' '}
                                  <span className="font-mono text-xs">{lic.keyPrefix}...</span>
                                </p>
                                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                                  Updates valid until:{' '}
                                  {lic.updatesUntil ? lic.updatesUntil.slice(0, 10) : 'Not set'}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busyAction === lic.id}
                                onClick={() =>
                                  handleCheckout({
                                    planCode: 'updates_renewal_single',
                                    licenseId: lic.id,
                                  })
                                }
                                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                              >
                                {busyAction === lic.id
                                  ? 'Opening...'
                                  : `Renew +1 Year — ${formatInr(
                                      renewalSinglePlan?.priceInrPaise ?? 149900
                                    )}`}
                              </button>
                            </div>
                          ))}

                          {resellerBatches.map((batch) => (
                            <div
                              key={batch.batchId}
                              className="p-5 sm:px-6 flex flex-wrap items-center justify-between gap-4"
                            >
                              <div>
                                <p className="text-sm font-semibold text-slate-900">
                                  Reseller Batch ({batch.keys.length} keys) ·{' '}
                                  <span className="font-mono text-xs">
                                    {batch.batchId.slice(0, 8)}
                                  </span>
                                </p>
                                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                                  Updates valid until:{' '}
                                  {batch.updatesUntil ? batch.updatesUntil.slice(0, 10) : 'Not set'}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busyAction === batch.batchId}
                                onClick={() =>
                                  handleCheckout({
                                    planCode: 'updates_renewal_reseller',
                                    keyBatchId: batch.batchId,
                                  })
                                }
                                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                              >
                                {busyAction === batch.batchId
                                  ? 'Opening...'
                                  : `Renew Batch +1 Year — ${formatInr(
                                      renewalResellerPlan?.priceInrPaise ?? 399900
                                    )}`}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                )}

                {/* PORTAL TAB: SOFTWARE DOWNLOADS */}
                {portalTab === 'downloads' && (
                  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Software Downloads</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          15-minute signed links unlocked by an active 24-hour trial or active updates window.
                        </p>
                      </div>
                      {!portal?.hasDownloadAccess && !isOwner && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                          <Lock className="h-3.5 w-3.5" />
                          <span>Locked</span>
                        </span>
                      )}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {(portal?.releases.length ?? 0) === 0 ? (
                        <p className="p-6 text-xs text-slate-500">
                          No installers published yet. Publish your Windows ZIP and Android APK download links from the Owner Console.
                        </p>
                      ) : (
                        portal?.releases.map((rel) => (
                          <div
                            key={rel.id}
                            className="p-5 sm:px-6 flex flex-wrap items-center justify-between gap-4"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900">
                                {rel.edition === 'apk'
                                  ? 'DialBridge Agent Android APK'
                                  : 'DialBridge Windows Compiled Package'}{' '}
                                <span className="font-mono text-xs text-slate-500 ml-1">
                                  v{rel.version}
                                </span>
                              </p>
                              {rel.notes && (
                                <p className="mt-0.5 text-xs text-slate-600">{rel.notes}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={
                                (!portal.hasDownloadAccess && !isOwner) ||
                                busyAction === `dl-${rel.id}`
                              }
                              onClick={() => void handleDownloadRelease(rel.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap shrink-0"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>
                                {busyAction === `dl-${rel.id}` ? 'Preparing...' : 'Download'}
                              </span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </section>
                )}

                {/* PORTAL TAB: ORDERS & PROFILE */}
                {portalTab === 'orders' && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-6 py-4 border-b border-slate-200">
                        <h3 className="text-sm font-semibold text-slate-900">
                          Orders &amp; Renewal Receipts ({portal?.orders.length ?? 0})
                        </h3>
                      </div>
                      {(portal?.orders.length ?? 0) === 0 ? (
                        <p className="p-6 text-xs text-slate-500">No payments recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                                <th className="py-3 px-6">Item</th>
                                <th className="py-3 px-4">Type</th>
                                <th className="py-3 px-4">Amount</th>
                                <th className="py-3 px-4">Status</th>
                                <th className="py-3 px-6">Date</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {portal?.orders.map((o) => (
                                <tr key={o.id}>
                                  <td className="py-3 px-6 font-medium text-slate-900">
                                    {formatPlanLabel(o.planCode)}
                                  </td>
                                  <td className="py-3 px-4 capitalize text-slate-600">
                                    {o.orderType || 'purchase'}
                                  </td>
                                  <td className="py-3 px-4 font-mono tabular-nums text-slate-900">
                                    {formatInr(o.amountPaise)}
                                  </td>
                                  <td className="py-3 px-4 capitalize font-medium text-slate-700">
                                    {o.status}
                                  </td>
                                  <td className="py-3 px-6 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                    {(o.paidAt || o.createdAt).slice(0, 10)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit">
                      <h3 className="text-sm font-semibold text-slate-900">Account Details</h3>
                      <form onSubmit={(e) => void handleUpdateProfile(e)} className="space-y-3">
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">Full Name *</label>
                          <input
                            type="text"
                            required
                            value={profileName}
                            onChange={(e) => setProfileName(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">Email</label>
                          <input
                            type="email"
                            disabled
                            value={currentUser.email}
                            className="w-full px-3 py-2 text-xs bg-slate-100 text-slate-500 border border-slate-200 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 mb-1">Phone Number *</label>
                          <input
                            type="tel"
                            required
                            value={profilePhone}
                            onChange={(e) => setProfilePhone(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busyAction === 'profile'}
                          className="w-full py-2 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                        >
                          {busyAction === 'profile' ? 'Saving...' : 'Save Details'}
                        </button>
                      </form>
                    </section>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* OWNER COMMERCIAL ADMIN CONSOLE                                    */}
        {/* ================================================================= */}
        {activeSection === 'admin' && isOwner && adminData && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Owner Commercial Console</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Manage license prices, annual renewal rates, customers, keys, and download releases.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!embedded && (
                  <button
                    type="button"
                    onClick={() => setActiveSection('portal')}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                  >
                    Back to Portal
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction === 'apk-zip'}
                  onClick={() => void handleDownloadApkProject()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-60 rounded-lg"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {busyAction === 'apk-zip'
                      ? 'Preparing APK ZIP...'
                      : 'Download Android APK Project (.zip)'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadSchemaSql()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  <Database className="h-3.5 w-3.5" />
                  <span>Download PostgreSQL schema.sql</span>
                </button>
              </div>
            </div>

            {/* Stats Row */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Customers</p>
                <p className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {adminData.stats.totalCustomers}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Active 24h Trials</p>
                <p className="mt-1 text-2xl font-bold text-amber-700 font-mono tabular-nums">
                  {adminData.stats.activeTrials}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Active Paid Keys</p>
                <p className="mt-1 text-2xl font-bold text-emerald-700 font-mono tabular-nums">
                  {adminData.stats.activePaidKeys}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Razorpay Revenue</p>
                <p className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {formatInr(adminData.stats.paidRevenuePaise)}
                </p>
              </div>
            </div>

            {/* Plan & Renewal Pricing Editor */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Edit License &amp; Renewal Prices (INR)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {adminData.plans.map((p) => (
                  <div
                    key={p.code}
                    className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                  >
                    <p className="text-xs font-semibold text-slate-900">{p.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {p.licenseCount > 0 ? `${p.licenseCount} key(s)` : 'Renewal'} ·{' '}
                      {p.trialHours ? `${p.trialHours}h trial` : `${p.updateDays}d updates`}
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={0}
                        value={priceDrafts[p.code] ?? ''}
                        onChange={(e) =>
                          setPriceDrafts((prev) => ({ ...prev, [p.code]: e.target.value }))
                        }
                        className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSavePlanPrice(p.code)}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Publish Releases */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Published Releases (Auto-Delivered Downloads)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Upload your Windows (.exe / .zip / .msi) and Android (.apk) files directly, or link an external HTTPS URL.
                  </p>
                </div>
                <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setRelMode('upload')}
                    className={`px-3 py-1.5 font-medium rounded-md transition-colors ${
                      relMode === 'upload'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Upload File
                  </button>
                  <button
                    type="button"
                    onClick={() => setRelMode('url')}
                    className={`px-3 py-1.5 font-medium rounded-md transition-colors ${
                      relMode === 'url'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    External URL
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => void handlePublishRelease(e)}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <select
                    value={relEdition}
                    onChange={(e) => {
                      const next = e.target.value as 'windows_bundle' | 'apk';
                      setRelEdition(next);
                      setRelFile(null);
                    }}
                    className="md:col-span-3 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <option value="windows_bundle">Windows (.exe / .zip / .msi)</option>
                    <option value="apk">Android (.apk)</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={relVersion}
                    onChange={(e) => setRelVersion(e.target.value)}
                    placeholder="Version (1.0.0)"
                    className="md:col-span-2 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg font-mono"
                  />
                  {relMode === 'upload' ? (
                    <label className="md:col-span-4 flex items-center gap-2 px-3 py-2 text-xs bg-slate-50 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-100 transition-colors min-w-0">
                      <Upload className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                      <span className="truncate text-slate-700">
                        {relFile
                          ? `${relFile.name} (${(relFile.size / (1024 * 1024)).toFixed(1)} MB)`
                          : relEdition === 'apk'
                            ? 'Choose Android .apk file'
                            : 'Choose Windows .exe / .zip file'}
                      </span>
                      <input
                        type="file"
                        accept={relEdition === 'apk' ? '.apk' : '.exe,.zip,.msi'}
                        className="hidden"
                        onChange={(e) => setRelFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  ) : (
                    <input
                      type="url"
                      required
                      value={relUrl}
                      onChange={(e) => setRelUrl(e.target.value)}
                      placeholder="https://... download URL"
                      className="md:col-span-4 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    />
                  )}
                  <input
                    type="text"
                    value={relNotes}
                    onChange={(e) => setRelNotes(e.target.value)}
                    placeholder="Release notes"
                    className="md:col-span-3 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-[11px] text-slate-500">
                    {relMode === 'upload'
                      ? 'Uploaded files are saved securely outside public folders and served only through 15-minute signed download links. Max 300 MB per file.'
                      : 'External HTTPS links (such as GitHub Releases) survive container redeploys automatically.'}
                  </div>
                  <button
                    type="submit"
                    disabled={uploadingRelease}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg whitespace-nowrap"
                  >
                    {uploadingRelease
                      ? `Uploading ${uploadProgress ?? 0}%...`
                      : relMode === 'upload'
                        ? 'Upload & Publish'
                        : 'Publish URL'}
                  </button>
                </div>

                {uploadProgress !== null && (
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-150"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                )}
              </form>

              <div className="divide-y divide-slate-100">
                {adminData.releases.map((r) => {
                  const isUploaded = Boolean(r.downloadUrl?.startsWith('/api/release-files/'));
                  return (
                    <div
                      key={r.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">
                          {r.edition === 'apk' ? 'Android APK' : 'Windows Package'} v{r.version}
                        </span>
                        <span className="text-slate-400 mx-2">·</span>
                        <span className="text-slate-600">
                          {isUploaded ? 'Direct upload' : r.downloadUrl}
                        </span>
                        {r.sha256 && (
                          <span className="text-slate-400 font-mono ml-2">
                            sha256:{r.sha256.slice(0, 12)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRelease(r.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-red-700 hover:bg-red-50 rounded shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Customers Table */}
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Registered Customers ({adminData.customers.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-3 px-6">Name</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Phone</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-6">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {adminData.customers.map((c) => (
                      <tr key={c.id}>
                        <td className="py-3 px-6 font-medium text-slate-900">{c.name}</td>
                        <td className="py-3 px-4 text-slate-600">{c.email}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                          {c.phone || '—'}
                        </td>
                        <td className="py-3 px-4 capitalize text-slate-600">{c.role}</td>
                        <td className="py-3 px-6 font-mono tabular-nums text-slate-500">
                          {c.createdAt.slice(0, 10)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Issued Licenses Table */}
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Recent Issued Licenses ({adminData.licenses.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-3 px-6">Prefix</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Plan</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Updates Until</th>
                      <th className="py-3 px-6">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {adminData.licenses.map((l) => (
                      <tr key={l.id}>
                        <td className="py-3 px-6 font-mono text-slate-900">{l.keyPrefix}</td>
                        <td className="py-3 px-4 text-slate-600">
                          {l.ownerEmail}
                          {l.ownerPhone ? ` · ${l.ownerPhone}` : ''}
                        </td>
                        <td className="py-3 px-4 text-slate-600">{formatPlanLabel(l.planCode)}</td>
                        <td className="py-3 px-4 capitalize font-medium">{l.status}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                          {l.updatesUntil ? l.updatesUntil.slice(0, 10) : '—'}
                        </td>
                        <td className="py-3 px-6">
                          <div className="flex items-center gap-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                void handleAdminLicenseAction(l.id, {
                                  status: l.status === 'suspended' ? 'active' : 'suspended',
                                })
                              }
                              className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700"
                            >
                              {l.status === 'suspended' ? 'Restore' : 'Suspend'}
                            </button>
                            {l.planCode !== 'single_trial' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleAdminLicenseAction(l.id, { extendUpdateDays: 365 })
                                }
                                className="px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800"
                              >
                                +1y Updates
                              </button>
                            )}
                            {l.machineBound && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleAdminLicenseAction(l.id, { resetMachine: true })
                                }
                                className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700"
                              >
                                Reset PC
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

          </div>
        </div>
      )}
    </div>
  );
}
