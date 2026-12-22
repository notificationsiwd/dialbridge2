import { useState } from 'react';
import { Check, AlertTriangle, Smartphone, Laptop, Server, Radio, Download } from 'lucide-react';
import deskSetupImg from '../assets/images/dialbridge_desk_setup_1797759394096.jpg';
import wiringDiagramImg from '../assets/images/mac_android_wiring_diagram_1797775708238.jpg';

const CAPABILITY_ROWS = [
  {
    feature: 'Place outgoing SIM calls from browser',
    status: 'Yes',
    supported: true,
    detail: 'TelecomManager.placeCall() starts a regular carrier call directly from your SIM slot.',
  },
  {
    feature: 'Answer & reject incoming calls remotely',
    status: 'Yes',
    supported: true,
    detail: 'Uses InCallService (Default Dialer role) or TelecomManager.acceptRingingCall() on Android 9+.',
  },
  {
    feature: 'Real-time caller ID & call state sync',
    status: 'Yes',
    supported: true,
    detail: 'Instant WebSocket updates push ringing, dialing, connected, held, and ended states.',
  },
  {
    feature: 'Mute, speakerphone, hold & DTMF tones',
    status: 'Yes (Default Dialer)',
    supported: true,
    detail: 'Available when the APK holds Android ROLE_DIALER permission (Android 10–15).',
  },
  {
    feature: 'Stream live cellular voice audio over web',
    status: 'Hardware needed',
    supported: false,
    detail: 'Android blocks apps from capturing or injecting SIM call audio for privacy. Use the phone handset, speaker, Bluetooth headset, or pair your PC as a Bluetooth HFP hands-free device.',
  },
  {
    feature: 'Zero cloud telephony (no Twilio / SIP)',
    status: 'Yes',
    supported: true,
    detail: 'Calls go purely over your mobile carrier SIM plan. Only tiny JSON control messages travel over WebSockets.',
  },
];

export function ArchitectureView() {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="space-y-6">
      {/* Feasibility Hero Split */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 p-7 flex flex-col justify-center">
          <p className="text-xs font-medium text-emerald-700">
            Feasibility answer · Yes, possible without cloud telephony
          </p>
          <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
            Your browser controls the phone; your SIM carries the call.
          </h2>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-xl">
            You do not need Twilio, VoIP trunks, or monthly SIP fees. A lightweight sideloaded Android APK connects to this web server over WebSockets to dial numbers, answer incoming calls, hang up, mute, and sync logs using your normal mobile carrier line.
          </p>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed max-w-xl">
            The one important Android limit is <strong>voice audio</strong>: normal apps cannot stream two-way SIM voice directly to a web tab. You speak using the phone, speakerphone, a Bluetooth headset, or your PC paired over Bluetooth Hands-Free Profile (HFP).
          </p>
        </div>
        <div className="lg:col-span-6 bg-slate-100 min-h-[240px] relative">
          {!imgFailed ? (
            <img
              src={deskSetupImg}
              alt="Android smartphone beside laptop on a minimalist architectural desk"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover lg:absolute lg:inset-0"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-500 p-8">
              <div className="flex items-center gap-6">
                <Smartphone className="h-10 w-10 text-slate-700" />
                <Radio className="h-6 w-6 text-emerald-700" />
                <Laptop className="h-10 w-10 text-slate-700" />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Two-Way Audio Wiring Diagram */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Two-Way Audio Wiring Diagram (Mac mini + Android)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Connect each side&apos;s Headphone Out to the other side&apos;s Mic In using two TRRS splitters and two 3.5mm AUX cables.
            </p>
          </div>
          <a
            href={wiringDiagramImg}
            download="mac-mini-android-wiring-diagram.jpg"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download image</span>
          </a>
        </div>
        <div className="p-4 sm:p-6 bg-slate-50 flex justify-center">
          <img
            src={wiringDiagramImg}
            alt="Two-way audio wiring diagram showing a Mac mini M1/M2/M4 and Android phone each with a black U-shaped TRRS splitter connected via two 3.5mm AUX cables"
            className="w-full max-w-4xl rounded-lg border border-slate-200 bg-white"
          />
        </div>
      </section>

      {/* Signal Flow */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-5">
          How commands flow in real time
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <Laptop className="h-5 w-5 text-slate-800" />
            <p className="mt-3 text-sm font-semibold text-slate-900">1. Web Browser</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Click Call, Answer, Mute, or Hang Up from any computer on Wi-Fi or the internet.
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <Server className="h-5 w-5 text-slate-800" />
            <p className="mt-3 text-sm font-semibold text-slate-900">2. DialBridge Relay</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Forwards authenticated JSON commands over WebSocket in milliseconds. No audio passes through it.
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <Smartphone className="h-5 w-5 text-slate-800" />
            <p className="mt-3 text-sm font-semibold text-slate-900">3. Android APK</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Foreground service invokes <span className="font-mono">TelecomManager</span> / <span className="font-mono">InCallService</span> natively.
            </p>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <Radio className="h-5 w-5 text-emerald-700" />
            <p className="mt-3 text-sm font-semibold text-slate-900">4. Carrier SIM</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Standard cellular voice call placed or answered directly on your regular mobile number.
            </p>
          </div>
        </div>
      </section>

      {/* Capability Matrix */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            What works natively vs. Android platform limits
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-6">Capability</th>
                <th className="py-3 px-4">Support</th>
                <th className="py-3 px-6">Technical note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {CAPABILITY_ROWS.map((row) => (
                <tr key={row.feature} className="align-top">
                  <td className="py-3.5 px-6 font-medium text-slate-900 whitespace-nowrap">
                    {row.feature}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                        row.supported ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {row.supported ? (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      {row.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-6 text-xs text-slate-600 leading-relaxed">
                    {row.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Practical Audio Options & Sideload Note */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900">
            How to handle call audio at your desk
          </h3>
          <ul className="mt-3 space-y-2.5 text-xs text-slate-600 leading-relaxed">
            <li>
              <strong className="text-slate-900">Option A — Phone on speaker or headset:</strong> Easiest setup. Click Answer from your browser and talk into your phone or wireless earbuds.
            </li>
            <li>
              <strong className="text-slate-900">Option B — PC as Bluetooth headset (HFP):</strong> Pair your Android phone with Windows 11 Phone Link or a Linux/macOS Bluetooth HFP bridge so audio plays through your computer mic and speakers.
            </li>
            <li>
              <strong className="text-slate-900">Option C — USB / 3.5mm audio adapter:</strong> For call centers or dedicated desk phones, route the phone&apos;s headset jack directly into your PC audio interface.
            </li>
          </ul>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900">
            Why sideloading beats Google Play here
          </h3>
          <p className="mt-3 text-xs text-slate-600 leading-relaxed">
            Google Play restricts apps requesting <span className="font-mono">CALL_PHONE</span>, <span className="font-mono">ANSWER_PHONE_CALLS</span>, and <span className="font-mono">READ_CALL_LOG</span> unless approved as a Default Phone Handler. Installing your own compiled APK directly on your Android device bypasses store review completely and keeps the system private to your own phone and server.
          </p>
        </div>
      </section>
    </div>
  );
}
