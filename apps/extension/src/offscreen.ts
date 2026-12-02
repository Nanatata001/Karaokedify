// Offscreen document: receives a tabCapture stream id, applies a band-limited
// center-cancel (vocal reduction) and ALWAYS plays the result back through the
// AudioContext destination. Routing to `destination` both keeps the captured
// tab audible (Chrome mutes captured tabs otherwise) and avoids the
// `googlevideo.com` CORS zero-fill that a MediaStream-only path would produce.

type OffscreenRequest = {
  target?: string;
  type?: string;
  streamId?: string;
};

interface DspState {
  stream: MediaStream;
  context: AudioContext;
}

let state: DspState | null = null;
let startToken = 0;

function buildDspGraph(context: AudioContext, stream: MediaStream): AudioNode {
  const source = context.createMediaStreamSource(stream);
  const output = context.createGain();
  output.gain.value = 1;
  output.connect(context.destination);

  const track = stream.getAudioTracks()[0];
  const channelCount = track?.getSettings().channelCount ?? 2;

  if (channelCount >= 2) {
    // L - R cancels content panned to the center (lead vocal), then the side
    // signal is band-limited so the karaoke bed keeps body without harsh fizz.
    const splitter = context.createChannelSplitter(2);
    const left = context.createGain();
    const right = context.createGain();
    left.gain.value = 1;
    right.gain.value = -1;

    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 130;

    const lowpass = context.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 12000;

    const mix = context.createGain();
    mix.gain.value = 0.9;

    source.connect(splitter);
    splitter.connect(left, 0);
    splitter.connect(right, 1);
    left.connect(highpass);
    right.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(mix);
    mix.connect(output);
  } else {
    // Mono sources have no center channel to cancel; keep the audio audible.
    source.connect(output);
  }

  return output;
}

async function stop(): Promise<void> {
  const current = state;
  state = null;
  if (!current) return;
  current.stream.getTracks().forEach((track) => track.stop());
  await current.context.close().catch(() => undefined);
}

async function start(streamId: string): Promise<void> {
  const token = ++startToken;
  await stop();

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as unknown as MediaTrackConstraints,
    video: false,
  });

  if (token !== startToken) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }

  const context = new AudioContext({ latencyHint: 'interactive' });
  buildDspGraph(context, stream);

  const [track] = stream.getAudioTracks();
  track?.addEventListener('ended', () => {
    void stop();
  });

  // A suspended context would leave the tab silent; resume is best-effort.
  await context.resume().catch(() => undefined);

  state = { stream, context };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const request = message as OffscreenRequest | undefined;
  if (!request || request.target !== 'offscreen') return;

  if (request.type === 'karaokedify:offscreen-start') {
    if (!request.streamId) {
      sendResponse({ ok: false, error: 'missing-stream-id' });
      return;
    }
    const streamId = request.streamId;
    void start(streamId)
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : 'dsp-start-failed' });
      });
    return true;
  }

  if (request.type === 'karaokedify:offscreen-stop') {
    void stop()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false, error: 'dsp-stop-failed' }));
    return true;
  }
});
