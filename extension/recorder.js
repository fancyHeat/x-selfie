// The recorder popup. compose.js loads this page in an iframe over the X tab.
// When the user picks a clip, the File is posted to the X page, which closes
// the popup and puts the clip in the composer.
//
// The camera is drawn onto a canvas cropped to the chosen aspect ratio, and
// the canvas (plus the mic) is what gets recorded. Webcams are landscape, so
// square and vertical are center crops.

const PARENT_ORIGIN = "https://x.com";
// X accepts MP4 (H.264 + AAC), up to 140 seconds for most accounts.
const MAX_SECONDS = 140;
const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
];
// Output size for each aspect ratio. Vertical and square are cropped from a
// 1080p camera, so they stay sharp at these sizes.
const SIZES = { landscape: [1280, 720], square: [1080, 1080], vertical: [720, 1280] };

const $ = (id) => document.getElementById(id);
const el = {
  source: $("source"), preview: $("preview"), playback: $("playback"), timer: $("timer"),
  aspects: [...document.querySelectorAll("[data-aspect]")], camera: $("camera"), mic: $("mic"),
  level: $("level"), record: $("record"), stop: $("stop"), retake: $("retake"),
  use: $("use"), resume: $("resume"), close: $("close"), status: $("status"),
};
const ctx = el.preview.getContext("2d");

const theme = new URLSearchParams(location.search).get("theme");
if (theme) document.documentElement.dataset.theme = theme;

// Remembered between recordings.
const settings = { aspect: "landscape", cameraId: "", micId: "" };

let stream, recorder, chunks = [], clip, tick, audioContext, meterSource;
// Bumped on every device switch, so a slow getUserMedia that a newer switch
// overtook can be discarded instead of leaving its camera running.
let deviceRequest = 0;

const send = (message) => parent.postMessage({ source: "x-selfie", ...message }, PARENT_ORIGIN);

function setStatus(msg, { error = false } = {}) {
  el.status.classList.toggle("error", error);
  el.status.textContent = msg;
}

const recording = () => recorder?.state === "recording";

// --- Camera and microphone ---

async function getStream() {
  const exact = (id) => (id ? { exact: id } : undefined);
  return navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: exact(settings.cameraId),
      width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
    },
    audio: { deviceId: exact(settings.micId) },
  });
}

async function startDevices() {
  const request = ++deviceRequest;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  el.record.disabled = true;
  let next;
  try {
    try {
      next = await getStream();
    } catch (err) {
      // A remembered device was unplugged: fall back to the defaults.
      if (!settings.cameraId && !settings.micId) throw err;
      settings.cameraId = settings.micId = "";
      next = await getStream();
    }
  } catch (err) {
    if (request !== deviceRequest) return;
    const denied = err.name === "NotAllowedError";
    setStatus(
      denied
        ? "Camera or microphone access is blocked. Allow it from the camera icon in the address bar, then reopen this."
        : `Camera unavailable: ${err.message}`,
      { error: true },
    );
    return;
  }
  if (request !== deviceRequest) {
    next.getTracks().forEach((track) => track.stop());
    return;
  }
  stream = next;

  el.source.srcObject = stream;
  await el.source.play().catch(() => {});
  settings.cameraId = stream.getVideoTracks()[0]?.getSettings().deviceId || "";
  settings.micId = stream.getAudioTracks()[0]?.getSettings().deviceId || "";
  await listDevices();
  startMeter();
  el.record.disabled = false;
  setStatus("");
}

// Device names are only available once access is granted, so this runs after
// getUserMedia.
async function listDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  fill(el.camera, devices.filter((d) => d.kind === "videoinput"), settings.cameraId, "Camera");
  fill(el.mic, devices.filter((d) => d.kind === "audioinput"), settings.micId, "Microphone");
}

function fill(select, devices, currentId, fallback) {
  select.replaceChildren(
    ...devices.map((d, i) => new Option(d.label || `${fallback} ${i + 1}`, d.deviceId, false, d.deviceId === currentId)),
  );
}

// A live level bar so you can see the chosen mic is picking you up.
function startMeter() {
  audioContext ??= new AudioContext();
  meterSource?.disconnect();
  const track = stream.getAudioTracks()[0];
  if (!track) return;
  meterSource = audioContext.createMediaStreamSource(new MediaStream([track]));
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 512;
  meterSource.connect(analyser);
  const data = new Uint8Array(analyser.fftSize);
  const source = meterSource;
  const update = () => {
    if (source !== meterSource) return;
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
    el.level.style.width = `${Math.min(100, (peak / 128) * 250)}%`;
    requestAnimationFrame(update);
  };
  update();
}
// Audio can't start until the user interacts with this frame.
addEventListener("pointerdown", () => audioContext?.resume());

// --- Preview, cropped to the aspect ratio ---

function draw() {
  const [w, h] = SIZES[settings.aspect];
  if (el.preview.width !== w || el.preview.height !== h) {
    el.preview.width = w;
    el.preview.height = h;
  }
  const v = el.source;
  if (v.videoWidth) {
    const scale = Math.max(w / v.videoWidth, h / v.videoHeight);
    const sw = w / scale, sh = h / scale;
    ctx.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, w, h);
  }
  requestAnimationFrame(draw);
}

function setAspect(aspect) {
  if (!SIZES[aspect]) aspect = "landscape";
  settings.aspect = aspect;
  for (const button of el.aspects) button.setAttribute("aria-pressed", button.dataset.aspect === aspect);
  saveSettings();
}

// --- Recording ---

function setPickersDisabled(disabled) {
  for (const control of [...el.aspects, el.camera, el.mic]) control.disabled = disabled;
}

function startRecording() {
  const mimeType = MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mimeType) {
    setStatus("This browser can't record MP4. Update Chrome (126+).", { error: true });
    return;
  }
  const output = el.preview.captureStream(30);
  stream.getAudioTracks().forEach((track) => output.addTrack(track));

  chunks = [];
  recorder = new MediaRecorder(output, { mimeType, videoBitsPerSecond: 5_000_000 });
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    // Stop the canvas track; the mic track belongs to the live stream.
    output.getVideoTracks().forEach((track) => track.stop());
    send({ type: "state", recording: false });
    showClip();
  };
  recorder.start(1000);
  send({ type: "state", recording: true });

  const started = Date.now();
  el.timer.hidden = false;
  el.timer.textContent = "0:00";
  let pausedMs = 0, pausedAt = 0;
  recorder.onpause = () => (pausedAt = Date.now());
  recorder.onresume = () => (pausedMs += Date.now() - pausedAt);
  tick = setInterval(() => {
    if (recorder.state === "paused") return;
    const s = Math.floor((Date.now() - started - pausedMs) / 1000);
    el.timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (s >= MAX_SECONDS) stopRecording();
  }, 250);

  setPickersDisabled(true);
  el.record.hidden = true;
  el.stop.hidden = false;
  setStatus("");
}

function stopRecording() {
  clearInterval(tick);
  if (recorder && recorder.state !== "inactive") recorder.stop();
}

// The preview canvas is drawn on animation frames, which stop while the X tab
// is in the background. Pause the recording then, rather than record a frozen
// picture with live sound.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && recording()) {
    recorder.pause();
    setStatus("Paused while the tab was in the background. Click Resume to keep going.");
    el.resume.hidden = false;
  }
});
function resumeRecording() {
  if (recorder?.state !== "paused") return;
  recorder.resume();
  el.resume.hidden = true;
  setStatus("");
}

function showClip() {
  clip = new Blob(chunks, { type: "video/mp4" });
  el.timer.hidden = true;
  el.stop.hidden = true;
  el.resume.hidden = true;
  el.preview.hidden = true;
  el.playback.hidden = false;
  el.playback.src = URL.createObjectURL(clip);
  el.retake.hidden = false;
  el.use.hidden = false;
}

function retake() {
  URL.revokeObjectURL(el.playback.src);
  clip = null;
  el.playback.hidden = true;
  el.playback.removeAttribute("src");
  el.preview.hidden = false;
  el.retake.hidden = true;
  el.use.hidden = true;
  el.record.hidden = false;
  setPickersDisabled(false);
  setStatus("");
}

function useClip() {
  if (!clip) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  send({ type: "clip", file: new File([clip], `selfie-${stamp}.mp4`, { type: "video/mp4" }) });
}

function close() {
  stopRecording();
  send({ type: "close" });
}

// --- Settings ---

async function loadSettings() {
  const { recorder: saved } = await chrome.storage.local.get("recorder");
  Object.assign(settings, saved);
}
const saveSettings = () => chrome.storage.local.set({ recorder: settings });

// --- Wiring ---

for (const button of el.aspects) button.onclick = () => setAspect(button.dataset.aspect);
el.camera.onchange = () => {
  settings.cameraId = el.camera.value;
  saveSettings();
  startDevices();
};
el.mic.onchange = () => {
  settings.micId = el.mic.value;
  saveSettings();
  startDevices();
};
el.record.onclick = startRecording;
el.stop.onclick = stopRecording;
el.resume.onclick = resumeRecording;
el.retake.onclick = retake;
el.use.onclick = useClip;
el.close.onclick = close;
// Escape closes, except mid-recording or when it is closing a dropdown.
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || e.target.tagName === "SELECT") return;
  if (recorder && recorder.state !== "inactive") return;
  close();
});
navigator.mediaDevices.addEventListener("devicechange", () => {
  if (stream) listDevices();
});

await loadSettings();
setAspect(settings.aspect);
draw();
startDevices();
