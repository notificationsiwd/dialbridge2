const LOW_FREQS = [697, 770, 852, 941];
const HIGH_FREQS = [1209, 1336, 1477, 1633];
const DTMF_MAP: string[][] = [
  ['1', '2', '3', 'A'],
  ['4', '5', '6', 'B'],
  ['7', '8', '9', 'C'],
  ['*', '0', '#', 'D'],
];

function goertzelPower(samples: Float32Array, sampleRate: number, targetFreq: number): number {
  const n = samples.length;
  const k = Math.round((n * targetFreq) / sampleRate);
  const omega = (2 * Math.PI * k) / n;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < n; i += 1) {
    q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  return q1 * q1 + q2 * q2 - q1 * q2 * coeff;
}

export interface DtmfListenerHandle {
  stop: () => void;
}

export interface DtmfListenerOptions {
  deviceId?: string;
  onDigit: (digit: string) => void;
  onLevel?: (rms: number) => void;
  onError?: (message: string) => void;
}

export async function startDtmfListener(
  options: DtmfListenerOptions
): Promise<DtmfListenerHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone / audio input API is not available in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: options.deviceId ? { exact: options.deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);
  let stopped = false;
  let candidateDigit: string | null = null;
  let candidateFrames = 0;
  let lastEmittedDigit: string | null = null;
  let lastEmitAt = 0;
  let silentFrames = 0;

  const timer = window.setInterval(() => {
    if (stopped) return;
    analyser.getFloatTimeDomainData(buffer);

    let sumSq = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      sumSq += buffer[i] * buffer[i];
    }
    const rms = Math.sqrt(sumSq / buffer.length);
    options.onLevel?.(rms);

    if (rms < 0.015) {
      candidateDigit = null;
      candidateFrames = 0;
      silentFrames += 1;
      if (silentFrames >= 4) {
        lastEmittedDigit = null;
      }
      return;
    }

    silentFrames = 0;
    const sr = ctx.sampleRate;
    const lowPowers = LOW_FREQS.map((f) => goertzelPower(buffer, sr, f));
    const highPowers = HIGH_FREQS.map((f) => goertzelPower(buffer, sr, f));

    let lowIdx = 0;
    let lowMax = lowPowers[0];
    let lowSecond = 0;
    for (let i = 1; i < lowPowers.length; i += 1) {
      if (lowPowers[i] > lowMax) {
        lowSecond = lowMax;
        lowMax = lowPowers[i];
        lowIdx = i;
      } else if (lowPowers[i] > lowSecond) {
        lowSecond = lowPowers[i];
      }
    }

    let highIdx = 0;
    let highMax = highPowers[0];
    let highSecond = 0;
    for (let i = 1; i < highPowers.length; i += 1) {
      if (highPowers[i] > highMax) {
        highSecond = highMax;
        highMax = highPowers[i];
        highIdx = i;
      } else if (highPowers[i] > highSecond) {
        highSecond = highPowers[i];
      }
    }

    const energy = buffer.length * buffer.length * rms * rms * 0.025;
    const twistOk = lowMax < highMax * 8 && highMax < lowMax * 8;
    const dominantLow = lowMax > Math.max(energy, lowSecond * 4.5);
    const dominantHigh = highMax > Math.max(energy, highSecond * 4.5);

    if (!twistOk || !dominantLow || !dominantHigh) {
      candidateDigit = null;
      candidateFrames = 0;
      return;
    }

    const digit = DTMF_MAP[lowIdx][highIdx];
    if (digit === candidateDigit) {
      candidateFrames += 1;
    } else {
      candidateDigit = digit;
      candidateFrames = 1;
    }

    const now = Date.now();
    if (
      candidateFrames >= 2 &&
      (digit !== lastEmittedDigit || now - lastEmitAt > 900)
    ) {
      lastEmittedDigit = digit;
      lastEmitAt = now;
      options.onDigit(digit);
    }
  }, 45);

  return {
    stop: () => {
      stopped = true;
      window.clearInterval(timer);
      try {
        source.disconnect();
        analyser.disconnect();
      } catch {
        // Ignore
      }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
    },
  };
}
