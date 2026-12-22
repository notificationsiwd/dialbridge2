import { useMemo, useState } from 'react';
import { Copy, Check, Download, FileCode2 } from 'lucide-react';
import { buildAndroidProjectFiles, downloadAndroidProjectZip } from '../lib/androidProject';

interface AndroidApkViewProps {
  serverUrl: string;
}

export function AndroidApkView({ serverUrl }: AndroidApkViewProps) {
  const files = useMemo(() => buildAndroidProjectFiles(serverUrl), [serverUrl]);
  const [selectedPath, setSelectedPath] = useState(files[4]?.path || files[0].path);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const selectedFile = files.find((file) => file.path === selectedPath) || files[0];

  const handleCopy = () => {
    navigator.clipboard.writeText(selectedFile.content).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    try {
      await downloadAndroidProjectZip(serverUrl);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
            Companion Android Studio Project (Kotlin APK)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Download the complete source folder, open it in Android Studio, and build your own sideloadable APK. Tokens are entered at runtime and stored with <span className="font-mono text-xs text-slate-800">EncryptedSharedPreferences</span>—nothing sensitive is hardcoded.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={downloading}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="h-4 w-4" />
          <span>{downloading ? 'Preparing ZIP...' : 'Download APK Project (.zip)'}</span>
        </button>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* File List */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <p className="text-xs font-semibold text-slate-700">Project files</p>
          </div>
          <ul className="divide-y divide-slate-100">
            {files.map((file) => {
              const active = file.path === selectedFile.path;
              return (
                <li key={file.path}>
                  <button
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    className={`w-full text-left px-4 py-3 flex items-start gap-2.5 transition-colors ${
                      active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <FileCode2
                      className={`h-4 w-4 mt-0.5 shrink-0 ${
                        active ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-medium truncate">{file.label}</p>
                      <p
                        className={`mt-0.5 text-[11px] line-clamp-1 ${
                          active ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {file.description}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Source Viewer */}
        <section className="lg:col-span-8 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-800 bg-slate-900">
            <div className="min-w-0">
              <p className="font-mono text-xs font-medium text-slate-100 truncate">
                {selectedFile.path}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {selectedFile.description}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 rounded-md hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <pre className="p-5 overflow-x-auto max-h-[540px] text-xs font-mono leading-relaxed text-slate-100">
            <code>{selectedFile.content}</code>
          </pre>
        </section>
      </div>

      {/* Build Steps */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-4">
          Four steps from ZIP to working APK
        </h3>
        <ol className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 text-sm">
          <li>
            <p className="font-mono text-xs text-slate-400">01</p>
            <p className="mt-1 font-semibold text-slate-900">Open in Android Studio</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Unzip the downloaded folder and open it in Android Studio Ladybug or newer. Gradle downloads OkHttp and Security Crypto automatically.
            </p>
          </li>
          <li>
            <p className="font-mono text-xs text-slate-400">02</p>
            <p className="mt-1 font-semibold text-slate-900">Build &amp; sideload APK</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Choose Build &gt; Build APK(s), transfer <span className="font-mono">app-debug.apk</span> to your phone, and allow Install unknown apps.
            </p>
          </li>
          <li>
            <p className="font-mono text-xs text-slate-400">03</p>
            <p className="mt-1 font-semibold text-slate-900">Grant dialer role</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Setting DialBridge Agent as the Default Phone App unlocks full Answer, Reject, Hold, Mute, Speaker, and DTMF control on Android 10+.
            </p>
          </li>
          <li>
            <p className="font-mono text-xs text-slate-400">04</p>
            <p className="mt-1 font-semibold text-slate-900">Pair with this browser</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Enter the Room ID and 6-digit pairing code shown in the Pair dialog, then disable battery optimization for uninterrupted standby.
            </p>
          </li>
        </ol>
      </section>
    </div>
  );
}
