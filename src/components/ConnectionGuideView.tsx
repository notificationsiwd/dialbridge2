import { useState } from 'react';
import {
  Laptop,
  Cable,
  ListOrdered,
  Sparkles,
  Download,
  Copy,
  Check,
  ArrowRight,
  ShieldAlert,
  Volume2,
  Mic,
  KeyRound,
  Smartphone,
  Info,
} from 'lucide-react';
import type { NavTab } from './Sidebar';
import windowsFlowImg from '../assets/images/guide_windows_bluetooth_flow_1797872308944.jpg';
import macWiringImg from '../assets/images/mac_android_wiring_diagram_1797775708238.jpg';
import bulkDtmfImg from '../assets/images/guide_bulk_dtmf_flow_1797872309766.jpg';
import bulkAiImg from '../assets/images/guide_bulk_ai_flow_1797872309740.jpg';

type GuidePage = 'windows' | 'mac' | 'bulk-dtmf' | 'live-ai';

interface ConnectionGuideViewProps {
  onNavigate?: (tab: NavTab) => void;
}

const GUIDE_PAGES: Array<{
  id: GuidePage;
  label: string;
  shortLabel: string;
  icon: typeof Laptop;
  description: string;
}> = [
  {
    id: 'windows',
    label: 'Windows Setup',
    shortLabel: 'Windows',
    icon: Laptop,
    description: 'Wireless Bluetooth + VB-Cable',
  },
  {
    id: 'mac',
    label: 'Mac mini Setup',
    shortLabel: 'Mac mini',
    icon: Cable,
    description: 'Wired TRRS Splitters & AUX',
  },
  {
    id: 'bulk-dtmf',
    label: 'Bulk Call + Press 1/2/3',
    shortLabel: 'Bulk DTMF',
    icon: ListOrdered,
    description: 'Keypad response campaigns',
  },
  {
    id: 'live-ai',
    label: 'Live AI Voice Call',
    shortLabel: 'AI Voice',
    icon: Sparkles,
    description: 'OpenRouter + Fish Audio',
  },
];

const ADB_UNLOCK_CMD =
  'adb shell appops set com.dialbridge.agent ACCESS_RESTRICTED_SETTINGS allow';

const ENV_SAMPLE = 'OPENROUTER_API_KEY=sk-or-v1-your-key-here';

function CopySnippet({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="mt-2.5 flex items-center justify-between gap-2 bg-slate-900 text-slate-100 rounded-lg px-3 py-2 text-xs font-mono">
      <div className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap">
        {label ? <span className="text-slate-400 mr-2">{label}</span> : null}
        <span>{code}</span>
      </div>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy command"
        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors shrink-0 font-sans text-[11px] font-medium"
      >
        {copied ? (
          <>
            <Check className="h-3 w-3 text-emerald-400" />
            <span>Copied</span>
          </>
        ) : (
          <>
            <Copy className="h-3 w-3" />
            <span>Copy</span>
          </>
        )}
      </button>
    </div>
  );
}

function StepCard({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-4">
      <div className="h-7 w-7 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
        {number}
      </div>
      <div className="min-w-0 flex-1">
        <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
        <div className="mt-1.5 text-xs text-slate-600 leading-relaxed space-y-2">
          {children}
        </div>
      </div>
    </div>
  );
}

function DiagramCard({
  title,
  subtitle,
  src,
  alt,
  filename,
}: {
  title: string;
  subtitle: string;
  src: string;
  alt: string;
  filename: string;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
        </div>
        <a
          href={src}
          download={filename}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Download image</span>
        </a>
      </div>
      <div className="p-4 sm:p-6 bg-slate-50 flex justify-center">
        <img
          src={src}
          alt={alt}
          className="w-full max-w-4xl rounded-lg border border-slate-200 bg-white"
        />
      </div>
    </section>
  );
}

function AndroidRestrictedFixCard() {
  return (
    <section className="bg-amber-50 border border-amber-200 rounded-xl p-5">
      <div className="flex items-start gap-3">
        <ShieldAlert className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-2">
          <h4 className="text-sm font-semibold text-amber-900">
            Seeing &ldquo;App was denied access&rdquo; on Android 13–15?
          </h4>
          <p className="text-xs text-amber-800 leading-relaxed">
            Android blocks Default Phone App and SMS permissions for sideloaded APKs until you unlock Restricted Settings on the <strong>App info</strong> page (one screen back from App permissions):
          </p>
          <ol className="list-decimal list-inside text-xs text-amber-900 space-y-1">
            <li>
              If you are on <strong>App permissions</strong>, tap the back arrow (<strong>←</strong>) once to open <strong>App info</strong> for DialBridge Agent.
            </li>
            <li>
              Tap the three dots (<strong>⋮</strong>) in the top-right corner and choose <strong>Allow restricted settings</strong>.
            </li>
            <li>
              Confirm your screen lock, then go back and enable <strong>SMS</strong> and <strong>Default Phone app</strong>.
            </li>
          </ol>
          <p className="text-xs text-amber-800 pt-1">
            If the ⋮ menu does not show up, connect via USB and run this once from your computer:
          </p>
          <CopySnippet code={ADB_UNLOCK_CMD} />
        </div>
      </div>
    </section>
  );
}

export function ConnectionGuideView({ onNavigate }: ConnectionGuideViewProps) {
  const [activePage, setActivePage] = useState<GuidePage>('windows');

  return (
    <div className="space-y-6">
      {/* Sub-page Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 grid grid-cols-2 lg:grid-cols-4 gap-2">
        {GUIDE_PAGES.map((page) => {
          const Icon = page.icon;
          const active = activePage === page.id;
          return (
            <button
              key={page.id}
              type="button"
              onClick={() => setActivePage(page.id)}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-left transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  active ? 'text-emerald-400' : 'text-slate-500'
                }`}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{page.label}</p>
                <p
                  className={`text-[11px] truncate ${
                    active ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {page.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* PAGE 1: WINDOWS (WIRELESS BLUETOOTH + VB-CABLE) */}
      {activePage === 'windows' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-emerald-700">
                Windows 10 / 11 · No audio cables required
              </p>
              <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-900">
                Wireless Bluetooth Audio Setup on Windows
              </h2>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Windows natively supports Bluetooth Hands-Free Profile (HFP) via <strong>Phone Link</strong>, so your PC acts like a wireless headset for your Android SIM phone. Pair with one free virtual cable app (<strong>VB-Cable</strong>) to route two-way voice cleanly between Phone Link and DialBridge in your browser.
              </p>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('apk')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Get Android APK</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </section>

          <DiagramCard
            title="Windows Wireless Connection Diagram"
            subtitle="Two-way Bluetooth HFP audio bridged to DialBridge using VB-Cable and Audio Repeater — zero wires."
            src={windowsFlowImg}
            alt="Windows 10 and 11 wireless setup showing Android phone connected over Bluetooth HFP to Phone Link, bridged via VB-Cable and Audio Repeater to the DialBridge browser tab"
            filename="dialbridge-windows-bluetooth-guide.jpg"
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <StepCard number={1} title="Install & pair DialBridge Agent on Android">
              <p>
                Install the compiled <strong>DialBridge Agent</strong> APK on your Android phone, open it, enter your server URL, Room ID, and 6-digit pairing code from <strong>Pair APK</strong>.
              </p>
              <p>
                Wait until the status turns green: <strong>Bridge Successful — Connected</strong>.
              </p>
            </StepCard>

            <StepCard number={2} title="Connect phone via Windows Phone Link (Bluetooth)">
              <p>
                Open <strong>Phone Link</strong> on Windows 10/11 and pair your Android phone over Bluetooth. Confirm the <strong>Calls</strong> feature is enabled so Windows acts as a Bluetooth HFP hands-free device.
              </p>
              <p>
                Keep Bluetooth turned on and the phone within 5–8 meters of your PC.
              </p>
            </StepCard>

            <StepCard number={3} title="Install VB-Cable (free virtual audio device)">
              <p>
                Download and extract <strong>VB-CABLE Virtual Audio Device</strong> from VB-Audio. Right-click <span className="font-mono">VBCABLE_Setup_x64.exe</span> → <strong>Run as administrator</strong> → Install Driver, then reboot Windows.
              </p>
              <p>
                This creates two clean virtual endpoints: <strong>CABLE Input</strong> and <strong>CABLE Output</strong>.
              </p>
            </StepCard>

            <StepCard number={4} title="Route audio between Phone Link & VB-Cable">
              <p>
                In <strong>Windows Sound Settings</strong> (or <strong>Audio Repeater MME</strong> if Phone Link locks to your default mic/speaker):
              </p>
              <ul className="list-disc list-inside space-y-1">
                <li>
                  <strong>Outgoing voice (Browser → Caller):</strong> Browser speaker = <strong>CABLE Input</strong> → feeds Phone Link / Hands-Free mic.
                </li>
                <li>
                  <strong>Incoming voice (Caller → Browser):</strong> Phone Link speaker → routed to <strong>CABLE Output</strong> → selected as Browser microphone.
                </li>
              </ul>
            </StepCard>

            <StepCard number={5} title="Select VB-Cable inside your browser">
              <p>
                Open DialBridge in Chrome or Edge. When prompted for microphone permission, allow it, then select <strong>CABLE Output (VB-Audio Virtual Cable)</strong> as the browser mic and <strong>CABLE Input</strong> as the output device.
              </p>
              <p>
                Inside <strong>Call Queue</strong> or <strong>AI Voice Agent</strong>, keep your room open while running calls.
              </p>
            </StepCard>

            <StepCard number={6} title="Verify with a quick test call">
              <p>
                Place a call to a second phone from the <strong>Dialer</strong> tab. Confirm:
              </p>
              <ul className="list-disc list-inside space-y-1">
                <li>Played audio is heard clearly on the receiving phone without echo.</li>
                <li>Pressing <strong>1 / 2 / 3</strong> on the receiver registers in DialBridge.</li>
                <li>Phone volume is around 60–75% to avoid clipping Bluetooth HFP.</li>
              </ul>
            </StepCard>
          </div>

          <AndroidRestrictedFixCard />
        </div>
      )}

      {/* PAGE 2: MAC MINI (WIRED TRRS SPLITTERS) */}
      {activePage === 'mac' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-emerald-700">
                macOS / Mac mini (M1, M2, M4) · Zero-latency wired audio
              </p>
              <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-900">
                Wired Two-Way Audio Setup on Mac mini
              </h2>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                macOS does not expose Bluetooth HFP cleanly as a virtual headset for incoming SIM calls. Instead, use two inexpensive black <strong>U-shaped TRRS splitters</strong> and two <strong>3.5mm AUX cables</strong> to cross-connect Headphone Out → Mic In on both sides with rock-solid clarity.
              </p>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('architecture')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>View Architecture</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </section>

          <DiagramCard
            title="Two-Way Audio Wiring Diagram (Mac mini + Android)"
            subtitle="Each device's Headphone Out connects to the other device's Mic In using 2× TRRS splitters and 2× 3.5mm AUX cables."
            src={macWiringImg}
            alt="Mac mini M1 M2 M4 connected to Android phone using two black U-shaped TRRS splitters and two 3.5mm AUX cables crossing Headphone Out to Mic In"
            filename="mac-mini-android-wiring-diagram.jpg"
          />

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-start gap-3 text-xs text-slate-700">
            <Info className="h-4 w-4 text-slate-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="text-slate-900">Intel Mac mini note:</strong> Older Intel Mac minis have a headphone-only jack without mic input. Replace <strong>Splitter #1</strong> on the Mac side with a USB-to-3.5mm adapter that has separate Headphone + Mic ports, then wire the two AUX cables identically.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <StepCard number={1} title="Gather the exact hardware">
              <ul className="list-disc list-inside space-y-1">
                <li><strong>2× black U-shaped TRRS splitters</strong> (one Headphone port + one Mic port each).</li>
                <li><strong>2× 3.5mm TRS stereo AUX cables</strong> (male-to-male).</li>
                <li>If your Android phone lacks a 3.5mm jack, add a <strong>USB-C to 3.5mm DAC adapter</strong> with mic support.</li>
              </ul>
            </StepCard>

            <StepCard number={2} title="Plug in the two crossed AUX cables">
              <ul className="list-disc list-inside space-y-1">
                <li>
                  <strong>Cable A (DialBridge → Caller):</strong> Mac mini <strong>Headphone Out</strong> → Android <strong>Mic In</strong>.
                </li>
                <li>
                  <strong>Cable B (Caller → DialBridge):</strong> Android <strong>Headphone Out</strong> → Mac mini <strong>Mic In</strong>.
                </li>
              </ul>
              <p>Keep the Android phone <strong>unplugged from its wall charger</strong> during calls to eliminate ground-loop hum.</p>
            </StepCard>

            <StepCard number={3} title="Set macOS Sound Input & Output levels">
              <p>
                Open <strong>System Settings → Sound</strong> on your Mac mini:
              </p>
              <ul className="list-disc list-inside space-y-1">
                <li><strong>Output:</strong> External Headphones — set volume to <strong>25%–35%</strong> (too loud distorts the Android mic input).</li>
                <li><strong>Input:</strong> External Microphone — watch the input meter bounce when the caller speaks.</li>
              </ul>
            </StepCard>

            <StepCard number={4} title="Install APK & pair over Wi-Fi">
              <p>
                Install <strong>DialBridge Agent</strong> on your Android phone and pair it using the Room ID and 6-digit code in <strong>Pair APK</strong>.
              </p>
              <p>
                In Chrome on your Mac mini, grant Microphone permission to DialBridge and select <strong>External Microphone</strong> for DTMF keypad detection and Live AI listening.
              </p>
            </StepCard>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-600">
            <div className="flex items-start gap-2.5">
              <Volume2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
              <p>
                <strong className="text-slate-900">Best outgoing volume:</strong> Start Mac output at 30% and run a test call. Raise slowly only if the caller says the voice is quiet.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <Mic className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
              <p>
                <strong className="text-slate-900">Clean incoming signal:</strong> Set Android media/call volume around 65–75% so both keypad tones (1/2/3) and speech stay crisp for STT.
              </p>
            </div>
          </div>

          <AndroidRestrictedFixCard />
        </div>
      )}

      {/* PAGE 3: BULK VOICE CALL + KEYPAD RESPONSE (PRESS 1 / 2 / 3) */}
      {activePage === 'bulk-dtmf' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-emerald-700">
                Automated outbound campaigns · Real-time DTMF capture
              </p>
              <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-900">
                Bulk Voice Call with Number Response (Press 1 / 2 / 3)
              </h2>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Upload a contact list and a short voice prompt (e.g., &ldquo;Press 1 for Interested, 2 for Callback, 3 to Opt Out&rdquo;). DialBridge dials each number sequentially through your SIM card, plays the audio over your Windows/Mac audio bridge, detects the caller&apos;s keypad press in the browser using Goertzel tone detection, and saves every response to CSV &amp; API.
              </p>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('queue')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ListOrdered className="h-3.5 w-3.5" />
                <span>Open Call Queue</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </section>

          <DiagramCard
            title="4-Step Bulk Voice Call + Keypad Response Flow"
            subtitle="From uploading contacts and audio to automatically logging every Press 1 / 2 / 3 result."
            src={bulkDtmfImg}
            alt="Four step flowchart showing Bulk Voice Call with Keypad Response: upload contacts and audio, auto-dial via Android SIM, detect Press 1 2 3 tones in browser, and export CSV or webhook results"
            filename="dialbridge-bulk-dtmf-flow.jpg"
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <StepCard number={1} title="Verify two-way audio bridge first">
              <p>
                Finish either the <strong>Windows Wireless</strong> tab or <strong>Mac mini Wired</strong> tab first so audio plays into the call and caller keypad tones return into your browser microphone.
              </p>
              <p>
                Keep the <strong>DialBridge Agent</strong> phone connected and unlocked (or screen pinned) with notifications enabled.
              </p>
            </StepCard>

            <StepCard number={2} title="Upload contacts &amp; your voice clip">
              <p>
                Go to <strong>Call Queue</strong>. Paste phone numbers (one per line or <span className="font-mono">Name,Number</span>) or upload a CSV file.
              </p>
              <p>
                Upload an MP3/WAV voice recording clearly instructing callers which button to press (e.g., <strong>1</strong> Interested, <strong>2</strong> Call later, <strong>3</strong> Do not call).
              </p>
            </StepCard>

            <StepCard number={3} title="Map keypad labels &amp; enable tone detection">
              <p>
                Set your labels for keys <strong>1</strong>, <strong>2</strong>, and <strong>3</strong> (plus any other digits) and turn on <strong>DTMF Listener</strong> so the browser listens to your audio bridge input.
              </p>
              <p>
                Set a comfortable pacing delay between calls (e.g., 5–10 seconds) so your SIM line settles cleanly between dials.
              </p>
            </StepCard>

            <StepCard number={4} title="Start campaign, monitor live &amp; export">
              <p>
                Click <strong>Start Queue</strong>. DialBridge dials one contact at a time, plays the clip when answered, records the detected digit immediately, and advances to the next number.
              </p>
              <p>
                When finished, click <strong>Export CSV</strong> or fetch saved results via <span className="font-mono">GET /api/v1/calls/records</span>.
              </p>
            </StepCard>
          </div>

          <section className="bg-slate-50 border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 leading-relaxed max-w-2xl">
              <strong className="text-slate-900">Trigger from your own CRM or software:</strong> External tools can launch a bulk keypad campaign programmatically via <span className="font-mono">POST /api/v1/campaigns/bulk</span> using your account API key.
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('api')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>Open API &amp; Webhooks</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </section>
        </div>
      )}

      {/* PAGE 4: LIVE AI VOICE CALL (OPENROUTER + FISH AUDIO) */}
      {activePage === 'live-ai' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-emerald-700">
                Single API key · 100% OpenRouter (Fish Audio STT/TTS + LLM Failover)
              </p>
              <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-900">
                Live AI Voice Calling (Two-Way Conversation)
              </h2>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Run natural two-way spoken AI calls directly over your Android SIM card or test immediately with your computer microphone. Everything — <strong>Fish Audio STT</strong>, <strong>Fish Audio TTS</strong>, and your <strong>4-slot LLM failover chain</strong> — routes strictly through <strong>OpenRouter</strong> using one single <span className="font-mono">OPENROUTER_API_KEY</span>.
              </p>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('ai')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Open AI Voice Agent</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </section>

          <DiagramCard
            title="Live AI Voice Call Loop (OpenRouter + Fish Audio)"
            subtitle="Two-way loop: caller speaks → Fish Audio STT → OpenRouter LLM failover → Fish Audio TTS → played into call."
            src={bulkAiImg}
            alt="Four step flowchart showing Live AI Voice Call loop using OpenRouter Fish Audio STT, OpenRouter LLM failover chain, Fish Audio TTS voice reply, and full transcript logging"
            filename="dialbridge-live-ai-voice-flow.jpg"
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <StepCard number={1} title="Add your single OpenRouter API key">
              <p>
                Set <span className="font-mono">OPENROUTER_API_KEY</span> in your server environment (AI Studio Secrets / <span className="font-mono">.env</span>). No separate NVIDIA, Groq, Cerebras, or HuggingFace keys are needed.
              </p>
              <CopySnippet code={ENV_SAMPLE} />
            </StepCard>

            <StepCard number={2} title="Choose voice, models &amp; system prompt">
              <p>
                Open <strong>AI Voice Agent</strong>. Select a Fish Audio voice (supports English, Hindi, and mixed Hinglish), pick your <strong>Primary → Fallback 1 → 2 → 3</strong> OpenRouter models, and write the agent&apos;s call script/persona.
              </p>
              <p>
                Optional: add team/client names to the vocabulary list for automatic phonetic STT name correction.
              </p>
            </StepCard>

            <StepCard number={3} title="Test on your mic before dialing real leads">
              <p>
                Click <strong>Test on Mic</strong> to verify speech recognition, LLM speed, and voice tone right in your browser before connecting a live SIM call.
              </p>
              <p>
                The built-in <strong>3-word barge-in gate</strong> prevents clicks, coughs, or background noise from interrupting the AI mid-sentence.
              </p>
            </StepCard>

            <StepCard number={4} title="Place live SIM calls or trigger via API">
              <p>
                With your Windows or Mac audio bridge connected, enter a phone number and click <strong>Start AI Call</strong>. Every turn plays Fish Audio speech directly into the call and records the full transcript automatically.
              </p>
              <p>
                External apps can start AI calls with <span className="font-mono">POST /api/v1/calls/ai</span> and pull saved transcripts from <span className="font-mono">GET /api/v1/calls/records</span>.
              </p>
            </StepCard>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3">
            <KeyRound className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-600 leading-relaxed space-y-1">
              <p className="font-semibold text-slate-900">
                Hosting &amp; API key safety reminder
              </p>
              <p>
                Your <span className="font-mono">OPENROUTER_API_KEY</span> stays strictly on the DialBridge backend server — it is never embedded inside the Android APK or exposed to callers.
              </p>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
