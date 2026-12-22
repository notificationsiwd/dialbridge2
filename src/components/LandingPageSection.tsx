import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Minus,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import hero3dModelImg from '../assets/images/dialbridge_hero_3d_model_1797918834813.jpg';
import workflow3dModelImg from '../assets/images/dialbridge_workflow_3d_model_1797918835494.jpg';

export interface LandingPlanRow {
  code: string;
  name: string;
  description: string;
  priceInrPaise: number;
  licenseCount: number;
  trialHours: number | null;
  updateDays: number;
  isActive: boolean;
}

interface LandingPageSectionProps {
  embedded?: boolean;
  isSignedIn: boolean;
  busyAction: string;
  razorpayConfigured: boolean;
  publicReleasesCount: number;
  singlePlan?: LandingPlanRow;
  resellerPlan?: LandingPlanRow;
  renewalSinglePlan?: LandingPlanRow;
  renewalResellerPlan?: LandingPlanRow;
  onClaimTrial: () => void;
  onBuyPlan: (planCode: 'single_onetime' | 'reseller_25_pack') => void;
  onOpenPortal: (mode?: 'login' | 'register') => void;
  onNavigateAnchor: (anchorId: string) => void;
}

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: 'Does DialBridge ever receive my SMS, bank OTPs, or call recordings?',
    a: 'No. Every call, voice OTP, SMS message, transcript, and recording stays strictly on your own Windows PC and paired Android phone. Our license server only checks key status and your update support window.',
  },
  {
    q: 'How does the 24-hour free trial work?',
    a: 'Register with your name, email, and phone number to claim a 24-hour Single-User trial key. Expiry is enforced against server UTC time, so changing the Windows PC clock cannot extend it. It locks automatically at exactly 24 hours.',
  },
  {
    q: 'What is included in Single-User vs. the Reseller 25-Key Pack?',
    a: 'The ₹4,999 Single-User license includes 1 perpetual key for 1 Windows PC plus 1 year of software updates and support. The ₹14,999 Reseller 25-Key Pack includes 25 individual perpetual license keys plus the compiled software only — nothing else — with 1 year of updates and support.',
  },
  {
    q: 'What happens after the first year of updates and support ends?',
    a: 'Your paid license keys are perpetual and continue working on their paired PCs. To keep downloading newer software releases and receiving support after year one, simply renew updates for another year right inside your Customer Portal.',
  },
  {
    q: 'Do I need to edit any .env configuration files on Windows?',
    a: 'No. On first startup, the compiled Windows launcher prompts you for your license key, OpenRouter API key, and local login credentials, then saves them securely inside your Windows app data directory.',
  },
  {
    q: 'Which AI voice services are required?',
    a: 'Live AI calling runs through a single OpenRouter API key for Fish Audio speech-to-text, Fish Audio voices, and automatic language model failover. No separate provider accounts are needed.',
  },
  {
    q: 'Can I transfer a license key to another Windows computer?',
    a: 'Yes. Open My Licenses in your Customer Portal and click Reset PC (available once every 30 days). You can then activate that same key on your new Windows PC.',
  },
  {
    q: 'How quickly do keys and downloads unlock after checkout?',
    a: 'Immediately. Once Razorpay confirms your UPI, card, or netbanking payment, your license keys and 15-minute signed download links unlock automatically inside your Customer Portal.',
  },
];

const WORKFLOW_PREVIEWS = [
  {
    id: 'ai',
    label: 'AI Voice Call',
    title: 'Real-time conversational calls with automatic model failover',
    summary:
      'Connect your single OpenRouter API key once. DialBridge transcribes speech, selects your Fish Audio voice, and swaps to a backup model automatically if a primary endpoint slows down.',
    steps: [
      { stage: '01 · Listen', detail: 'Caller speech is transcribed locally via Fish Audio STT.' },
      { stage: '02 · Reason', detail: 'Your configured LLM replies using your custom call script.' },
      { stage: '03 · Speak', detail: 'Natural audio plays back straight into the live SIM call.' },
      { stage: '04 · Archive', detail: 'Full transcript and outcome remain stored on your PC.' },
    ],
  },
  {
    id: 'ivr',
    label: 'Inbound IVR',
    title: 'Auto-answer calls with keypad routing and 3-way merge',
    summary:
      'Handle incoming SIM calls hands-free. Greet callers with a recorded menu, route extensions or merge a live agent into the call, and save recordings for review.',
    steps: [
      { stage: '01 · Answer', detail: 'Incoming carrier call is answered automatically on your phone.' },
      { stage: '02 · Prompt', detail: 'Play your recorded welcome message and menu instructions.' },
      { stage: '03 · Route', detail: 'Branch on Press 1 / 2 / 3, start AI mode, or merge 3-way.' },
      { stage: '04 · Record', detail: 'Replay and export recordings directly from your workspace.' },
    ],
  },
  {
    id: 'dtmf',
    label: 'Bulk DTMF',
    title: 'Automated outbound queues that capture keypad responses',
    summary:
      'Load contacts in batches, pace calls through your Android SIM, broadcast a recorded message, and collect structured Press 1 / 2 / 3 confirmations in seconds.',
    steps: [
      { stage: '01 · Queue', detail: 'Paste or import numbers with custom pacing between calls.' },
      { stage: '02 · Broadcast', detail: 'Play pre-recorded announcements over Bluetooth or TRRS.' },
      { stage: '03 · Capture', detail: 'Log caller keypad presses automatically as they happen.' },
      { stage: '04 · Export', detail: 'Download clean CSV campaign reports with timestamps.' },
    ],
  },
] as const;

function formatInr(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
}

export function LandingPageSection({
  embedded = false,
  isSignedIn,
  busyAction,
  razorpayConfigured,
  publicReleasesCount,
  singlePlan,
  resellerPlan,
  renewalSinglePlan,
  renewalResellerPlan,
  onClaimTrial,
  onBuyPlan,
  onOpenPortal,
  onNavigateAnchor,
}: LandingPageSectionProps) {
  const [heroFailed, setHeroFailed] = useState(false);
  const [hwFailed, setHwFailed] = useState(false);
  const [activePreview, setActivePreview] = useState<'ai' | 'ivr' | 'dtmf'>('ai');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const preview = WORKFLOW_PREVIEWS.find((p) => p.id === activePreview) || WORKFLOW_PREVIEWS[0];
  const singlePrice = singlePlan?.priceInrPaise ?? 499900;
  const resellerPrice = resellerPlan?.priceInrPaise ?? 1499900;
  const renewalSinglePrice = renewalSinglePlan?.priceInrPaise ?? 149900;
  const renewalResellerPrice = renewalResellerPlan?.priceInrPaise ?? 399900;

  return (
    <div id="top" className={embedded ? 'space-y-12' : 'w-full'}>
      {/* ================================================================= */}
      {/* HERO SECTION (Full-bleed crisp white transitioning into studio shot) */}
      {/* ================================================================= */}
      {!embedded && (
        <section className="relative bg-white pt-14 sm:pt-20 pb-14 sm:pb-20 overflow-hidden">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            <p className="text-xs sm:text-sm font-medium text-emerald-700 tracking-wide">
              Self-hosted Windows software · Android SIM control
            </p>
            <h1 className="mt-5 text-[clamp(2.4rem,5.2vw,4.35rem)] font-bold tracking-[-0.035em] leading-[1.04] text-slate-950 [text-wrap:balance] max-w-4xl mx-auto">
              Voice calls, keypad IVR, and AI agents on your own SIM.
            </h1>
            <p className="mt-6 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl mx-auto">
              Run bulk outbound campaigns, automated inbound routing, live AI calls, and SIM SMS directly from your Windows PC. Every call, voice OTP, and recording stays strictly on your machine.
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-4 sm:gap-6">
              <button
                type="button"
                disabled={busyAction === 'trial'}
                onClick={onClaimTrial}
                className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>
                  {busyAction === 'trial' ? 'Starting trial...' : 'Start 24-Hour Free Trial'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onOpenPortal('login')}
                className="text-sm font-medium text-slate-700 hover:text-slate-950 transition-colors whitespace-nowrap shrink-0 underline underline-offset-4 decoration-slate-300 hover:decoration-slate-950"
              >
                {isSignedIn ? 'Open Customer Portal' : 'Register or Log In'}
              </button>
            </div>
          </div>

          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 mt-12 sm:mt-16">
            <figure className="space-y-3">
              <div className="rounded-2xl overflow-hidden bg-slate-100 ring-1 ring-slate-900/10 shadow-[0_32px_70px_-28px_rgba(15,23,42,0.2)] aspect-[16/9]">
                {!heroFailed ? (
                  <img
                    src={hero3dModelImg}
                    alt="3D illustration showing a Windows PC connected wirelessly to an Android smartphone radiating live cellular SIM voice signals"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-sm text-slate-500">
                    DialBridge 3D Architecture: Windows PC → Wireless Audio → Android SIM Calls
                  </div>
                )}
              </div>
              <figcaption className="text-center text-xs text-slate-500">
                Windows PC &amp; local data storage · Wireless Bluetooth audio bridge · Android SIM calls &amp; SMS
              </figcaption>
            </figure>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* FULL-WIDTH METRICS STRIP                                          */}
      {/* ================================================================= */}
      {!embedded && (
        <section className="bg-slate-50 border-y border-slate-200/80">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 grid grid-cols-2 lg:grid-cols-4 gap-y-8 gap-x-6 lg:divide-x divide-slate-200">
            <div className="lg:pr-6">
              <p className="text-3xl font-bold tracking-tight text-slate-950 font-mono tabular-nums">
                24 hrs
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-600">
                Free Single-User trial, server-locked
              </p>
            </div>
            <div className="lg:px-6">
              <p className="text-3xl font-bold tracking-tight text-slate-950 font-mono tabular-nums">
                {formatInr(singlePrice)}
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-600">
                Single-User perpetual license
              </p>
            </div>
            <div className="lg:px-6">
              <p className="text-3xl font-bold tracking-tight text-slate-950 font-mono tabular-nums">
                25 keys
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-600">
                Reseller pack at {formatInr(resellerPrice)}
              </p>
            </div>
            <div className="lg:pl-6">
              <p className="text-3xl font-bold tracking-tight text-emerald-700 font-mono tabular-nums">
                100%
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-600">
                Local calls, SMS &amp; OTP privacy
              </p>
            </div>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* FEATURES — PART A: EDITORIAL SPLIT (Hardware & Bulk Calls)        */}
      {/* ================================================================= */}
      <section id="features" className="scroll-mt-20 bg-white py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-semibold text-emerald-700">
              01. Direct SIM &amp; Bulk Operations
            </p>
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-950 leading-[1.12] [text-wrap:balance]">
              Replace per-minute dialers with your own phone line.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Pair an Android phone wirelessly over Windows Phone Link Bluetooth with VB-Cable, or plug directly into a Mac mini. Place calls, send SMS, and run bulk keypad campaigns straight through your carrier SIM.
            </p>
            <ul className="pt-2 space-y-3 text-sm text-slate-700 border-t border-slate-200">
              <li className="flex items-start gap-2.5 pt-2">
                <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>Automated outbound queues with Press 1 / 2 / 3 capture</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>Single and paced bulk SIM SMS with CRM HTTP webhooks</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>Illustrated Windows, Mac mini, and Android setup guides included</span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-7">
            <figure className="space-y-3">
              <div className="rounded-2xl overflow-hidden bg-slate-100 ring-1 ring-slate-900/10 aspect-[4/3]">
                {!hwFailed ? (
                  <img
                    src={workflow3dModelImg}
                    alt="3D illustration showing Android SIM audio routed through the DialBridge hub into voice broadcast, DTMF keypad IVR, and live AI voice modules"
                    referrerPolicy="no-referrer"
                    onError={() => setHwFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-sm text-slate-500">
                    DialBridge Audio Routing: Voice Broadcast · Keypad IVR · Live AI
                  </div>
                )}
              </div>
              <figcaption className="text-center text-xs text-slate-500">
                Android SIM line → DialBridge hub → Voice broadcast · Press 1/2/3 keypad IVR · Live AI voice
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* FEATURES — PART B: DARK OBSIDIAN INTERACTIVE SHOWCASE             */}
      {/* ================================================================= */}
      <section className="bg-[#0B1120] text-white py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-start">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-semibold text-emerald-400">
              02. Automated Call Workflows
            </p>
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white leading-[1.12] [text-wrap:balance]">
              One OpenRouter key powers every live AI call.
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Run natural AI conversations with Fish Audio speech-to-text, Fish Audio voices, and automatic LLM failover — or switch seamlessly between recorded inbound IVR menus and bulk DTMF queues.
            </p>

            {/* Interactive workflow selector */}
            <div className="pt-4 flex flex-wrap gap-2" role="tablist" aria-label="Call workflow previews">
              {WORKFLOW_PREVIEWS.map((tab) => {
                const active = tab.id === activePreview;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActivePreview(tab.id)}
                    className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-950'
                        : 'bg-white/10 text-slate-300 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 sm:p-8 space-y-6">
              <div>
                <h3 className="text-lg sm:text-xl font-bold text-white">{preview.title}</h3>
                <p className="mt-2 text-sm text-slate-300 leading-relaxed">{preview.summary}</p>
              </div>
              <div className="divide-y divide-white/10 border-t border-white/10">
                {preview.steps.map((step) => (
                  <div
                    key={step.stage}
                    className="py-4 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-6"
                  >
                    <span className="font-mono text-xs font-medium text-emerald-400 w-28 shrink-0 tabular-nums">
                      {step.stage}
                    </span>
                    <span className="text-sm text-slate-200">{step.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* FEATURES — PART C: 2x2 ARCHITECTURAL CAPABILITIES GRID            */}
      {/* ================================================================= */}
      <section className="bg-white py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-12">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
              Engineered for ownership and privacy
            </h2>
            <p className="mt-2 text-sm sm:text-base text-slate-600">
              Everything you need to deploy DialBridge cleanly on customer Windows PCs.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 border-t border-slate-200">
            <div className="py-8 md:pr-10 border-b border-slate-200 md:border-r">
              <p className="font-mono text-xs font-semibold text-slate-400">03</p>
              <h3 className="mt-2 text-lg font-bold text-slate-950">
                Inbound IVR, 3-Way Merge &amp; Recordings
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Auto-answer incoming SIM calls with a recorded welcome menu, route callers by keypad choice, bridge 3-way calls with your team, and play back local recordings anytime.
              </p>
            </div>
            <div className="py-8 md:pl-10 border-b border-slate-200">
              <p className="font-mono text-xs font-semibold text-slate-400">04</p>
              <h3 className="mt-2 text-lg font-bold text-slate-950">
                Single &amp; Bulk SIM SMS + HTTP API
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Send single messages or paced bulk SMS campaigns through your own SIM card, read replies in a clean desktop inbox, and connect external CRMs using built-in webhooks.
              </p>
            </div>
            <div className="py-8 md:pr-10 border-b md:border-b-0 border-slate-200 md:border-r">
              <p className="font-mono text-xs font-semibold text-slate-400">05</p>
              <h3 className="mt-2 text-lg font-bold text-slate-950">
                Guided First-Run Setup (No .env Files)
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Compiled Windows bundles prompt buyers once for their license key, OpenRouter key, and local login credentials — no coding tools, terminal commands, or source code exposed.
              </p>
            </div>
            <div className="py-8 md:pl-10">
              <p className="font-mono text-xs font-semibold text-slate-400">06</p>
              <h3 className="mt-2 text-lg font-bold text-slate-950">
                Zero OTP &amp; Audio Exposure
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Our license server only verifies key validity and update dates. Voice OTPs, SMS messages, customer numbers, and recordings never leave the buyer&apos;s own computer.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* HOW IT WORKS (Clean 4-column horizontal timeline)                 */}
      {/* ================================================================= */}
      <section
        id="how-it-works"
        className="scroll-mt-20 bg-slate-50 border-y border-slate-200/80 py-16 sm:py-24"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-semibold text-emerald-700">How it works</p>
            <h2 className="mt-2 text-2xl sm:text-4xl font-bold tracking-tight text-slate-950">
              From signup to your first SIM call in four steps
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            <div className="border-t-2 border-slate-950 pt-5">
              <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                Step 01
              </span>
              <h3 className="mt-2 text-base font-bold text-slate-950">
                Register your account
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Sign up with your full name, email address, and phone number to open your Customer Portal.
              </p>
            </div>
            <div className="border-t-2 border-slate-300 pt-5">
              <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                Step 02
              </span>
              <h3 className="mt-2 text-base font-bold text-slate-950">
                Trial or buy a license
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Start your 24-hour free trial, or purchase Single-User or Reseller 25-key packs via Razorpay.
              </p>
            </div>
            <div className="border-t-2 border-slate-300 pt-5">
              <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                Step 03
              </span>
              <h3 className="mt-2 text-base font-bold text-slate-950">
                Download your build
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Grab the compiled Windows package and Android APK via signed 15-minute portal links.
              </p>
            </div>
            <div className="border-t-2 border-slate-300 pt-5">
              <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                Step 04
              </span>
              <h3 className="mt-2 text-base font-bold text-slate-950">
                Activate &amp; pair phone
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Paste your license and OpenRouter keys on first launch, pair your Android phone, and dial.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* PRICING SECTION                                                   */}
      {/* ================================================================= */}
      <section id="pricing" className="scroll-mt-20 bg-white py-16 sm:py-24">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-semibold text-emerald-700">Simple one-time licensing</p>
            <h2 className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-slate-950 [text-wrap:balance]">
              Pay once. Keep your keys permanently.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-600">
              Instant automated delivery via Razorpay (UPI, cards, netbanking). Renew software updates &amp; support yearly anytime from your Customer Portal.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {/* Single-User License */}
            <article className="bg-slate-50 border border-slate-200 rounded-2xl p-8 flex flex-col justify-between gap-8">
              <div>
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="text-xl font-bold text-slate-950">Single-User License</h3>
                  <span className="text-xs text-slate-500 whitespace-nowrap">1 PC · 1 key</span>
                </div>
                <div className="mt-5 flex items-baseline gap-2">
                  <span className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-950 font-mono tabular-nums">
                    {formatInr(singlePrice)}
                  </span>
                  <span className="text-sm text-slate-500">one-time</span>
                </div>
                <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                  Perpetual license for 1 Windows PC and workspace. Includes 1 year of software updates and support.
                </p>

                <ul className="mt-7 pt-6 border-t border-slate-200 space-y-3 text-sm text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>24-hour free trial (strictly auto-locks at 24h UTC)</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>Bulk calls, Press 1/2/3 IVR, Inbound AI &amp; recordings</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>First-run setup for license &amp; OpenRouter API key</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>1 year of updates &amp; support included</span>
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  disabled={busyAction === 'single_onetime'}
                  onClick={() => onBuyPlan('single_onetime')}
                  className="w-full py-3 px-4 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  {busyAction === 'single_onetime'
                    ? 'Opening Razorpay...'
                    : `Buy Single-User — ${formatInr(singlePrice)}`}
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'trial'}
                  onClick={onClaimTrial}
                  className="w-full py-3 px-4 text-sm font-medium text-emerald-800 bg-emerald-100/70 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  {busyAction === 'trial' ? 'Starting trial...' : 'Try Free for 24 Hours'}
                </button>
              </div>
            </article>

            {/* Reseller 25-Key Pack */}
            <article className="bg-[#0B1120] text-white border border-[#0B1120] rounded-2xl p-8 flex flex-col justify-between gap-8 shadow-[0_24px_60px_-24px_rgba(11,17,32,0.45)]">
              <div>
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="text-xl font-bold">Reseller 25-Key Pack</h3>
                  <span className="text-xs text-slate-400 whitespace-nowrap">
                    25 keys · software only
                  </span>
                </div>
                <div className="mt-5 flex items-baseline gap-2">
                  <span className="text-4xl sm:text-5xl font-bold tracking-tight font-mono tabular-nums">
                    {formatInr(resellerPrice)}
                  </span>
                  <span className="text-sm text-slate-400">one-time</span>
                </div>
                <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                  Receive 25 individual perpetual license keys plus the compiled software only — nothing else. Includes 1 year of updates and support.
                </p>

                <ul className="mt-7 pt-6 border-t border-white/10 space-y-3 text-sm text-slate-200">
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>25 unique license keys minted instantly after payment</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Each key activates 1 separate customer Windows PC</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>Copy all keys or export CSV inside your Customer Portal</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>1 year of updates &amp; support included</span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={busyAction === 'reseller_25_pack'}
                onClick={() => onBuyPlan('reseller_25_pack')}
                className="w-full py-3 px-4 text-sm font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
              >
                {busyAction === 'reseller_25_pack'
                  ? 'Opening Razorpay...'
                  : `Buy Reseller Pack — ${formatInr(resellerPrice)}`}
              </button>
            </article>
          </div>

          <div className="text-center space-y-2 text-xs text-slate-500">
            <p>
              Optional annual updates &amp; support renewal inside the Customer Portal:{' '}
              <span className="font-mono tabular-nums text-slate-700">
                {formatInr(renewalSinglePrice)}/yr
              </span>{' '}
              Single-User ·{' '}
              <span className="font-mono tabular-nums text-slate-700">
                {formatInr(renewalResellerPrice)}/yr
              </span>{' '}
              Reseller 25-key batch.
              {publicReleasesCount > 0 ? ` · ${publicReleasesCount} active release(s) ready.` : ''}
            </p>
            {!razorpayConfigured && (
              <p>
                Online checkout activates automatically once Razorpay credentials are set in server environment variables.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* FAQ SECTION (2-Column Editorial Layout)                           */}
      {/* ================================================================= */}
      <section id="faq" className="scroll-mt-20 bg-slate-50 border-t border-slate-200/80 py-16 sm:py-24">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-semibold text-emerald-700">FAQ</p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
              Questions &amp; answers
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Clear answers on licensing, privacy, renewals, and Windows setup.
            </p>
            <button
              type="button"
              onClick={() => onOpenPortal('register')}
              className="inline-flex items-center gap-1.5 pt-2 text-sm font-medium text-slate-900 hover:text-emerald-700 transition-colors"
            >
              <span>Visit Customer Portal</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="lg:col-span-8 divide-y divide-slate-200 border-y border-slate-200">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full py-5 text-left flex items-center justify-between gap-6 group"
                  >
                    <span className="text-sm sm:text-base font-semibold text-slate-950 group-hover:text-emerald-800 transition-colors">
                      {item.q}
                    </span>
                    <span className="text-slate-400 group-hover:text-slate-900 shrink-0">
                      {isOpen ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    </span>
                  </button>
                  {isOpen && (
                    <p className="pb-5 text-sm text-slate-600 leading-relaxed max-w-2xl">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* CLOSING DARK CTA + REFINED FOOTER                                 */}
      {/* ================================================================= */}
      {!embedded && (
        <section className="bg-[#0B1120] text-white">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 flex flex-col md:flex-row md:items-center md:justify-between gap-8">
            <div className="max-w-xl">
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight [text-wrap:balance]">
                Start calling from your own SIM today.
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-300">
                Create your account to activate your 24-hour free trial, purchase keys, or manage renewals in seconds.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 shrink-0">
              <button
                type="button"
                onClick={onClaimTrial}
                className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Start 24-Hour Free Trial</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onOpenPortal('login')}
                className="px-5 py-3.5 text-sm font-medium text-slate-200 border border-white/20 hover:border-white/40 hover:text-white rounded-lg transition-colors whitespace-nowrap"
              >
                Customer Portal
              </button>
            </div>
          </div>

          <footer className="border-t border-white/10">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6 text-xs text-slate-400">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <span>DialBridge</span>
              </div>
              <div className="flex flex-wrap items-center gap-6">
                <button
                  type="button"
                  onClick={() => onNavigateAnchor('features')}
                  className="hover:text-white transition-colors"
                >
                  Features
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateAnchor('how-it-works')}
                  className="hover:text-white transition-colors"
                >
                  How It Works
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateAnchor('pricing')}
                  className="hover:text-white transition-colors"
                >
                  Pricing
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateAnchor('faq')}
                  className="hover:text-white transition-colors"
                >
                  FAQ
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPortal('login')}
                  className="hover:text-white transition-colors"
                >
                  Customer Portal
                </button>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                <span>Calls, SMS &amp; OTPs stay on the buyer&apos;s PC.</span>
              </div>
            </div>
          </footer>
        </section>
      )}
    </div>
  );
}
