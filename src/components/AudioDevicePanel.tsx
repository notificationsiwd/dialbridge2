import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, RefreshCw, Square, Volume2 } from 'lucide-react';
import {
  fetchWindowsSystemAudioDevices,
  findPreferredVbCable,
  playTestToneOnOutput,
  saveAudioPrefs,
  scanAudioDevices,
  supportsOutputSinkSelection,
  type WindowsSystemAudioDevices,
} from '../lib/audioDevices';

interface AudioDevicePanelProps {
  selectedInputId: string;
  selectedOutputId: string;
  onChangeInput: (id: string) => void;
  onChangeOutput: (id: string) => void;
  compact?: boolean;
  onDevicesLoaded?: (inputs: MediaDeviceInfo[], outputs: MediaDeviceInfo[]) => void;
}

export function AudioDevicePanel({
  selectedInputId,
  selectedOutputId,
  onChangeInput,
  onChangeOutput,
  compact = false,
  onDevicesLoaded,
}: AudioDevicePanelProps) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [sysDevices, setSysDevices] = useState<WindowsSystemAudioDevices | null>(null);
  const [labelsUnlocked, setLabelsUnlocked] = useState(false);
  const [vbFound, setVbFound] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [sinkSupported] = useState(() => supportsOutputSinkSelection());

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopMicTest = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
    setTestingMic(false);
    setMicLevel(0);
  }, []);

  useEffect(() => () => stopMicTest(), [stopMicTest]);

  const runScan = useCallback(
    async (requestPermission: boolean) => {
      setScanning(true);
      setErrorMsg('');
      try {
        const result = await scanAudioDevices({ requestPermission });
        setInputs(result.inputs);
        setOutputs(result.outputs);
        setLabelsUnlocked(result.labelsUnlocked);
        setVbFound(result.vbCableFound);
        onDevicesLoaded?.(result.inputs, result.outputs);

        if (result.error) {
          setErrorMsg(result.error);
        }

        const nextInput =
          selectedInputId && result.inputs.some((d) => d.deviceId === selectedInputId)
            ? selectedInputId
            : result.preferredInputId;
        const nextOutput =
          selectedOutputId && result.outputs.some((d) => d.deviceId === selectedOutputId)
            ? selectedOutputId
            : result.preferredOutputId;

        if (nextInput && nextInput !== selectedInputId) {
          onChangeInput(nextInput);
          saveAudioPrefs({ inputDeviceId: nextInput });
        }
        if (nextOutput && nextOutput !== selectedOutputId) {
          onChangeOutput(nextOutput);
          saveAudioPrefs({ outputDeviceId: nextOutput });
        }

        if (requestPermission && !result.error) {
          if (result.vbCableFound) {
            setStatusMsg(
              'Detected VB-Cable! Selected CABLE Output (mic) and CABLE Input (output).'
            );
          } else if (result.labelsUnlocked) {
            setStatusMsg(
              `Found ${result.inputs.length} input(s) and ${result.outputs.length} output(s).`
            );
          } else {
            setStatusMsg('Allow microphone permission in your browser to reveal device names.');
          }
        }
      } finally {
        setScanning(false);
      }
    },
    [onChangeInput, onChangeOutput, onDevicesLoaded, selectedInputId, selectedOutputId]
  );

  useEffect(() => {
    void fetchWindowsSystemAudioDevices().then((res) => {
      if (res) setSysDevices(res);
    });
  }, []);

  useEffect(() => {
    void runScan(false);
    const handler = () => {
      void runScan(false);
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', handler);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handler);
    };
  }, [runScan]);

  const handleSelectVbCable = () => {
    const vb = findPreferredVbCable(inputs, outputs);
    if (!vb.inputId && !vb.outputId) {
      setErrorMsg(
        'VB-Cable not detected yet. Click Detect Devices (allow mic permission) and make sure VB-Audio Virtual Cable is installed.'
      );
      return;
    }
    setErrorMsg('');
    if (vb.inputId) {
      onChangeInput(vb.inputId);
      saveAudioPrefs({ inputDeviceId: vb.inputId });
    }
    if (vb.outputId) {
      onChangeOutput(vb.outputId);
      saveAudioPrefs({ outputDeviceId: vb.outputId });
    }
    setStatusMsg('Auto-selected VB-Cable: CABLE Output (Input) & CABLE Input (Output).');
  };

  const handleTestOutput = async () => {
    setErrorMsg('');
    setStatusMsg('');
    const result = await playTestToneOnOutput(selectedOutputId);
    if (result.ok) setStatusMsg(result.message);
    else setErrorMsg(result.message);
  };

  const handleToggleMicTest = async () => {
    if (testingMic) {
      stopMicTest();
      return;
    }
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: selectedInputId ? { exact: selectedInputId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      setTestingMic(true);

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i += 1) {
          const val = Math.abs(data[i] - 128) / 128;
          if (val > peak) peak = val;
        }
        setMicLevel(Math.min(100, Math.round(peak * 180)));
        rafRef.current = window.requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setErrorMsg('Could not open the selected input device. Click Detect Devices and allow mic access.');
      stopMicTest();
    }
  };

  const showWindowsEndpointHint =
    sysDevices?.isWindows && !labelsUnlocked && sysDevices.endpoints.length > 0;

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3 p-4 bg-slate-50 border border-slate-200 rounded-lg'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">
          Step 5 · Input &amp; Output Audio Devices (VB-Cable)
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void runScan(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md whitespace-nowrap"
          >
            <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? 'Detecting...' : 'Detect Input & Output'}</span>
          </button>
          {vbFound && (
            <button
              type="button"
              onClick={handleSelectVbCable}
              className="px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap"
            >
              Auto-Select VB-Cable
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Input (Microphone / Caller Audio) */}
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-slate-600">
            Input / Microphone (pick CABLE Output)
          </span>
          <select
            value={selectedInputId}
            onChange={(e) => {
              onChangeInput(e.target.value);
              saveAudioPrefs({ inputDeviceId: e.target.value });
            }}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="">System default input</option>
            {inputs.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Audio Input ${i + 1} (click Detect to reveal name)`}
              </option>
            ))}
          </select>
        </label>

        {/* Output (Speaker / Outgoing Voice) */}
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-slate-600">
            Output / Speaker (pick CABLE Input)
          </span>
          <select
            value={selectedOutputId}
            disabled={!sinkSupported}
            onChange={(e) => {
              onChangeOutput(e.target.value);
              saveAudioPrefs({ outputDeviceId: e.target.value });
            }}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="">
              {sinkSupported
                ? 'System default output'
                : 'Output selector requires Chrome or Edge'}
            </option>
            {outputs.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Audio Output ${i + 1} (click Detect to reveal name)`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Test controls */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleTestOutput()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
        >
          <Volume2 className="h-3 w-3" />
          <span>Test Output Tone</span>
        </button>
        <button
          type="button"
          onClick={() => void handleToggleMicTest()}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border ${
            testingMic
              ? 'text-white bg-red-600 border-red-600 hover:bg-red-700'
              : 'text-slate-700 bg-white border-slate-200 hover:bg-slate-100'
          }`}
        >
          {testingMic ? <Square className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
          <span>{testingMic ? 'Stop Mic Test' : 'Test Mic Input'}</span>
        </button>
        {testingMic && (
          <div className="flex items-center gap-2 flex-1 min-w-[120px]">
            <div className="h-2 flex-1 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-75"
                style={{ width: `${micLevel}%` }}
              />
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-600 w-8 text-right">
              {micLevel}%
            </span>
          </div>
        )}
      </div>

      {!labelsUnlocked && !errorMsg && (
        <p className="text-[11px] text-slate-600">
          Chrome and Edge hide Windows device names until you click <strong>Detect Input &amp; Output</strong> and allow Microphone access.
        </p>
      )}

      {showWindowsEndpointHint && (
        <p className="text-[11px] text-slate-600">
          Detected on Windows: {sysDevices.endpoints.slice(0, 6).join(' · ')}
        </p>
      )}

      {statusMsg && <p className="text-[11px] font-medium text-emerald-700">{statusMsg}</p>}
      {errorMsg && (
        <p role="alert" className="text-[11px] font-medium text-red-700">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
