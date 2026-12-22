export interface AudioDevicePrefs {
  inputDeviceId: string;
  outputDeviceId: string;
}

export interface AudioDeviceScanResult {
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
  labelsUnlocked: boolean;
  preferredInputId: string;
  preferredOutputId: string;
  vbCableFound: boolean;
  error: string;
}

export interface WindowsSystemAudioDevices {
  isWindows: boolean;
  platform: string;
  inputs: string[];
  outputs: string[];
  endpoints: string[];
}

const PREFS_KEY = 'dialbridge_audio_device_prefs_v1';

export function loadSavedAudioPrefs(): AudioDevicePrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { inputDeviceId: '', outputDeviceId: '' };
    const parsed = JSON.parse(raw) as Partial<AudioDevicePrefs>;
    return {
      inputDeviceId: typeof parsed.inputDeviceId === 'string' ? parsed.inputDeviceId : '',
      outputDeviceId: typeof parsed.outputDeviceId === 'string' ? parsed.outputDeviceId : '',
    };
  } catch {
    return { inputDeviceId: '', outputDeviceId: '' };
  }
}

export function saveAudioPrefs(patch: Partial<AudioDevicePrefs>): AudioDevicePrefs {
  const next = { ...loadSavedAudioPrefs(), ...patch };
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return next;
}

export function findPreferredVbCable(
  inputs: MediaDeviceInfo[],
  outputs: MediaDeviceInfo[]
): { inputId: string; outputId: string; vbCableFound: boolean } {
  // Prefer "CABLE Output" (not default alias) for incoming caller audio / mic
  const vbInput =
    inputs.find((d) => /cable output/i.test(d.label) && !/^default\b/i.test(d.label)) ||
    inputs.find((d) => /cable output/i.test(d.label)) ||
    inputs.find((d) => /vb-audio/i.test(d.label));

  // Prefer "CABLE Input" (avoid "CABLE In 16ch") for outgoing audio / speaker
  const vbOutput =
    outputs.find(
      (d) =>
        /cable input/i.test(d.label) &&
        !/16\s*ch/i.test(d.label) &&
        !/^default\b/i.test(d.label)
    ) ||
    outputs.find((d) => /cable input/i.test(d.label) && !/16\s*ch/i.test(d.label)) ||
    outputs.find((d) => /cable input/i.test(d.label)) ||
    outputs.find((d) => /vb-audio/i.test(d.label));

  return {
    inputId: vbInput?.deviceId || '',
    outputId: vbOutput?.deviceId || '',
    vbCableFound: Boolean(vbInput && vbOutput),
  };
}

export function supportsOutputSinkSelection(): boolean {
  if (typeof document === 'undefined') return false;
  const probe = document.createElement('audio') as HTMLAudioElement & {
    setSinkId?: (id: string) => Promise<void>;
  };
  return typeof probe.setSinkId === 'function';
}

export async function scanAudioDevices(options: {
  requestPermission?: boolean;
}): Promise<AudioDeviceScanResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return {
      inputs: [],
      outputs: [],
      labelsUnlocked: false,
      preferredInputId: '',
      preferredOutputId: '',
      vbCableFound: false,
      error:
        'This browser context does not expose audio devices. Open DialBridge in Chrome or Edge at http://localhost:3000.',
    };
  }

  let permissionError = '';
  if (options.requestPermission && navigator.mediaDevices.getUserMedia) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Stop immediately — we only requested permission to unlock real device labels
      stream.getTracks().forEach((track) => track.stop());
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        permissionError =
          'Microphone permission was blocked. Click the lock/tune icon in your browser address bar, set Microphone to Allow, then click Detect Devices again.';
      } else if (name === 'NotFoundError') {
        permissionError =
          'No microphone or virtual audio input was found. Confirm VB-Cable (CABLE Output) is installed and enabled in Windows Sound Settings.';
      } else if (name === 'SecurityError') {
        permissionError =
          'Browser blocked microphone access inside this frame. Open DialBridge directly in Chrome or Edge (or run DialBridge.exe on http://localhost:3000).';
      } else {
        permissionError =
          'Could not unlock audio device names. Open DialBridge directly in Chrome or Edge and allow Microphone access.';
      }
    }
  }

  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const inputs = list.filter((d) => d.kind === 'audioinput');
    const outputs = list.filter((d) => d.kind === 'audiooutput');
    const labelsUnlocked =
      inputs.some((d) => Boolean(d.label)) || outputs.some((d) => Boolean(d.label));

    const vb = findPreferredVbCable(inputs, outputs);
    const saved = loadSavedAudioPrefs();

    const preferredInputId =
      inputs.some((d) => d.deviceId === saved.inputDeviceId) && saved.inputDeviceId
        ? saved.inputDeviceId
        : vb.inputId || inputs[0]?.deviceId || '';

    const preferredOutputId =
      outputs.some((d) => d.deviceId === saved.outputDeviceId) && saved.outputDeviceId
        ? saved.outputDeviceId
        : vb.outputId || outputs[0]?.deviceId || '';

    return {
      inputs,
      outputs,
      labelsUnlocked,
      preferredInputId,
      preferredOutputId,
      vbCableFound: vb.vbCableFound,
      error: permissionError,
    };
  } catch {
    return {
      inputs: [],
      outputs: [],
      labelsUnlocked: false,
      preferredInputId: '',
      preferredOutputId: '',
      vbCableFound: false,
      error:
        permissionError ||
        'Could not list audio devices. Ensure you are using Chrome or Edge on https:// or http://localhost:3000.',
    };
  }
}

export async function fetchWindowsSystemAudioDevices(): Promise<WindowsSystemAudioDevices | null> {
  try {
    const res = await fetch('/api/audio/system-devices');
    if (!res.ok) return null;
    return (await res.json()) as WindowsSystemAudioDevices;
  } catch {
    return null;
  }
}

/** Generate a tiny 0.45s 620Hz sine chime WAV blob for testing any output sinkId */
function createTestToneWavUrl(): string {
  const sampleRate = 22050;
  const durationSec = 0.45;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const envelope = Math.min(1, i / 400) * Math.min(1, (numSamples - i) / 1200);
    const sample = Math.sin(2 * Math.PI * 620 * t) * 0.25 * envelope;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export async function playTestToneOnOutput(outputDeviceId: string): Promise<{ ok: boolean; message: string }> {
  const url = createTestToneWavUrl();
  const audio = new Audio(url) as HTMLAudioElement & {
    setSinkId?: (id: string) => Promise<void>;
  };
  audio.volume = 0.7;
  try {
    if (outputDeviceId && typeof audio.setSinkId === 'function') {
      await audio.setSinkId(outputDeviceId);
    }
    await audio.play();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return {
      ok: true,
      message: 'Test tone played through selected output device.',
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    const msg = err instanceof Error ? err.message : '';
    return {
      ok: false,
      message: msg.includes('sink')
        ? 'Browser could not route audio to that output. Check that it is enabled in Windows Sound Settings.'
        : 'Could not play test tone. Click Detect Devices first and allow audio access.',
    };
  }
}
