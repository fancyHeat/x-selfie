// The recorder popup. compose.js loads this page in an iframe over the X tab.
// When the user picks a clip, the File is posted to the X page, which closes
// the popup and puts the clip in the composer.
//
// Each take is recorded twice at once: the full camera frame (plus the mic),
// uncropped, so the aspect ratio can still be changed after recording; and a
// live crop at the aspect ratio chosen when recording started. Add to post
// sends the live crop straight away if that aspect ratio is still chosen.
// Otherwise it re-encodes the full frame at the new crop, unless the camera
// frame is already that shape. Webcams are landscape, so square and vertical
// are center crops.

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
// (A 16:9 camera with 16:9 chosen is sent as recorded, at the camera's size.)
const SIZES = { landscape: [1280, 720], square: [1080, 1080], vertical: [720, 1280] };

const $ = (id) => document.getElementById(id);
const el = {
  stage: document.querySelector(".stage"), source: $("source"), preview: $("preview"), playback: $("playback"), timer: $("timer"),
  aspects: [...document.querySelectorAll("[data-aspect]")], camera: $("camera"), mic: $("mic"),
  level: $("level"), record: $("record"), stop: $("stop"), restart: $("restart"), retake: $("retake"),
  use: $("use"), close: $("close"), status: $("status"),
};
const ctx = el.preview.getContext("2d");

const theme = new URLSearchParams(location.search).get("theme");
if (theme) document.documentElement.dataset.theme = theme;

// Remembered between recordings.
const settings = { aspect: "landscape", cameraId: "", micId: "" };

let stream, recorder, chunks = [], clip, tick, limit, audioContext, meterSource, mimeType;
// The take in progress: { full, crop }, where crop is the live crop's
// { aspect, canvas, c, recorder, parts, usable }, or null if none is recorded.
let take = null;
// The finished take's live crop, { aspect, blob }, or null if there isn't a
// usable one.
let liveClip = null;
// The last clip prepared by Add to post, so a second click doesn't crop again.
let prepared = null;
// Seconds recorded, for export progress if the clip doesn't report a duration.
let clipSeconds = 0;
// An AbortController while Add to post is preparing the clip.
let exporting = null;
// Bumped on every device switch, so a slow getUserMedia that a newer switch
// overtook can be discarded instead of leaving its camera running.
let deviceRequest = 0;

const send = (message) => parent.postMessage({ source: "x-selfie", ...message }, PARENT_ORIGIN);

function setStatus(msg, { error = false } = {}) {
  el.status.classList.toggle("error", error);
  el.status.textContent = msg;
}

const busy = () => (recorder && recorder.state !== "inactive") || exporting;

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

// Draws video v onto a w×h context as a center crop.
function drawCover(c, v, w, h) {
  if (!v.videoWidth) return;
  const scale = Math.max(w / v.videoWidth, h / v.videoHeight);
  const sw = w / scale, sh = h / scale;
  c.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, w, h);
}

function draw() {
  const [w, h] = SIZES[settings.aspect];
  if (el.preview.width !== w || el.preview.height !== h) {
    el.preview.width = w;
    el.preview.height = h;
  }
  drawCover(ctx, el.source, w, h);
  // The live crop has its own canvas, fixed at the take's aspect ratio, so
  // changing the aspect ratio mid-take only changes the preview.
  const crop = take?.crop;
  if (crop?.recorder.state === "recording") drawCover(crop.c, el.source, crop.canvas.width, crop.canvas.height);
  requestAnimationFrame(draw);
}

// Animation frames stop while the X tab is in the background, so a live crop
// would freeze. Mark it unusable; Add to post then crops the full frame.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && take?.crop?.recorder.state === "recording") take.crop.usable = false;
});

// Can be changed at any time, even after recording: the playback is cropped
// to match with CSS, and Add to post crops the clip for real.
function setAspect(aspect) {
  if (!SIZES[aspect]) aspect = "landscape";
  settings.aspect = aspect;
  for (const button of el.aspects) button.setAttribute("aria-pressed", button.dataset.aspect === aspect);
  const [w, h] = SIZES[aspect];
  el.stage.style.setProperty("--ratio", w / h);
  saveSettings();
}

// --- Recording ---

function setDevicePickersDisabled(disabled) {
  for (const control of [el.camera, el.mic]) control.disabled = disabled;
}

function startRecording() {
  mimeType = MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mimeType) {
    setStatus("This browser can't record MP4. Update Chrome (126+).", { error: true });
    return;
  }
  // The camera itself, uncropped. A higher bitrate than the final clip, since
  // a crop re-encodes it. Nothing is changed until it has started, so a
  // failure leaves any take already in progress running.
  const parts = [];
  const started = Date.now();
  const next = { full: null, crop: null };
  try {
    next.full = createRecorder(new MediaStream(stream.getTracks()), 8_000_000, parts);
    next.full.onerror = (e) => setStatus(`Recording failed: ${e.error?.message ?? "unknown error"}`, { error: true });
    // The crop is a convenience: if it can't start, record without it.
    try {
      next.crop = startLiveCrop();
    } catch {}
    next.full.start(1000);
  } catch (err) {
    stopTake(next);
    setStatus(`Couldn't start recording: ${err.message}`, { error: true });
    return false;
  }
  // The full frame ending ends the take, even if it stopped on its own after
  // an error, so the live crop never carries on alone.
  let seconds = 0;
  next.full.stopped.then(() => {
    seconds = (Date.now() - started) / 1000;
    if (take !== next) return;
    clearInterval(tick);
    clearTimeout(limit);
    stopTake(next);
  });
  Promise.all([next.full.stopped, next.crop?.recorder.stopped]).then(() => {
    if (take !== next) return; // Thrown away by Restart.
    clipSeconds = seconds;
    const crop = next.crop;
    liveClip = crop?.usable ? { aspect: crop.aspect, blob: new Blob(crop.parts, { type: "video/mp4" }) } : null;
    send({ type: "state", recording: false });
    showClip();
  });
  chunks = parts;
  recorder = next.full;
  take = next;
  send({ type: "state", recording: true });

  clearInterval(tick);
  clearTimeout(limit);
  clipSeconds = 0;
  el.timer.hidden = false;
  el.timer.textContent = "0:00";
  tick = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    el.timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }, 250);
  // A one-off timeout, which Chrome throttles far less than a repeating
  // interval in a background tab. Stops just short so X never sees > 140 s.
  limit = setTimeout(stopRecording, MAX_SECONDS * 1000 - 500);

  setDevicePickersDisabled(true);
  el.record.hidden = true;
  el.stop.hidden = false;
  el.restart.hidden = false;
  setStatus("");
  return true;
}

function createRecorder(mediaStream, videoBitsPerSecond, parts) {
  const rec = new MediaRecorder(mediaStream, { mimeType, videoBitsPerSecond });
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  rec.stopped = new Promise((resolve) => rec.addEventListener("stop", resolve, { once: true }));
  return rec;
}

// Starts recording the chosen crop live from its own canvas, with the mic.
// Returns null when there's nothing to crop (the camera is already that
// shape, so the full frame is sent as is).
function startLiveCrop() {
  const [w, h] = SIZES[settings.aspect];
  const v = el.source;
  if (v.videoWidth && Math.abs(v.videoWidth / v.videoHeight - w / h) < 0.01) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const c = canvas.getContext("2d");
  drawCover(c, v, w, h);
  const output = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...stream.getAudioTracks()]);
  const parts = [];
  const rec = createRecorder(output, 5_000_000, parts);
  // If it fails mid-take, Add to post crops the full frame instead.
  const crop = { aspect: settings.aspect, canvas, c, recorder: rec, parts, usable: !document.hidden };
  rec.onerror = () => (crop.usable = false);
  // Stop only the canvas track; the mic belongs to the camera stream.
  rec.stopped.then(() => output.getVideoTracks().forEach((track) => track.stop()));
  rec.start(1000);
  return crop;
}

function stopTake(t) {
  for (const rec of [t?.full, t?.crop?.recorder]) if (rec && rec.state !== "inactive") rec.stop();
}

function stopRecording() {
  clearInterval(tick);
  clearTimeout(limit);
  stopTake(take);
}

// Throws the take away and starts a new one at once. The new recorders start
// before the old ones stop, so there's no gap, and if they can't start the
// old take keeps going.
function restartRecording() {
  const old = take;
  if (!old || old.full.state === "inactive") return;
  if (!startRecording()) return;
  old.full.onerror = null;
  stopTake(old);
}

function showClip() {
  clip = new Blob(chunks, { type: "video/mp4" });
  el.timer.hidden = true;
  el.stop.hidden = true;
  el.restart.hidden = true;
  el.preview.hidden = true;
  el.playback.hidden = false;
  el.playback.src = URL.createObjectURL(clip);
  el.retake.hidden = false;
  el.use.hidden = false;
}

function retake() {
  URL.revokeObjectURL(el.playback.src);
  clip = null;
  liveClip = null;
  prepared = null;
  el.playback.hidden = true;
  el.playback.removeAttribute("src");
  el.preview.hidden = false;
  el.retake.hidden = true;
  el.use.hidden = true;
  el.record.hidden = false;
  setDevicePickersDisabled(false);
  setStatus("");
}

// --- Cropping the clip to the chosen aspect ratio ---

// Plays the clip through a canvas cropped to the aspect ratio and records
// that, with the clip's own sound. Takes as long as the clip. Returns the clip
// unchanged if it is already that shape.
async function cropClip(blob, aspect, onProgress, signal) {
  const [w, h] = SIZES[aspect];
  // Rejects on Close, at any point below.
  const cancelled = new Promise((_, reject) => {
    const cancel = () => reject(new DOMException("Cancelled", "AbortError"));
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  cancelled.catch(() => {});
  const video = document.createElement("video");
  video.src = URL.createObjectURL(blob);
  let source, sound;
  try {
    await Promise.race([cancelled, new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error("couldn't read the recording"));
    })]);
    if (Math.abs(video.videoWidth / video.videoHeight - w / h) < 0.01) return blob;

    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
    const c = canvas.getContext("2d");
    const output = canvas.captureStream(30);
    // Route the clip's sound into the recording only, not the speakers.
    await Promise.race([cancelled, audioContext.resume()]);
    sound = audioContext.createMediaStreamDestination();
    source = audioContext.createMediaElementSource(video);
    source.connect(sound);
    sound.stream.getAudioTracks().forEach((track) => output.addTrack(track));

    const parts = [];
    const rec = new MediaRecorder(output, { mimeType, videoBitsPerSecond: 5_000_000 });
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const stopped = new Promise((resolve) => (rec.onstop = resolve));

    const total = Number.isFinite(video.duration) ? video.duration : Math.max(clipSeconds, 0.001);
    let frame;
    const paint = () => {
      drawCover(c, video, w, h);
      onProgress(Math.min(1, video.currentTime / total));
      frame = requestAnimationFrame(paint);
    };
    // Animation frames stop while the X tab is in the background, so pause
    // rather than record a frozen picture, and carry on when it's back.
    const onVisibility = () => {
      if (document.hidden) {
        video.pause();
        if (rec.state === "recording") rec.pause();
      } else {
        if (rec.state === "paused") rec.resume();
        video.play().catch(() => {});
      }
    };

    drawCover(c, video, w, h);
    rec.start(1000);
    // Already in the background: hold until the tab is back.
    if (document.hidden) rec.pause();
    document.addEventListener("visibilitychange", onVisibility);
    try {
      const ended = new Promise((resolve, reject) => {
        video.onended = resolve;
        video.onerror = () => reject(new Error("couldn't play the recording"));
      });
      // A switch to the background interrupts play() with an AbortError;
      // onVisibility plays it again when the tab is back.
      if (!document.hidden) {
        await video.play().catch((err) => {
          if (err.name !== "AbortError") throw err;
        });
      }
      paint();
      await Promise.race([cancelled, ended]);
    } finally {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
      video.pause();
      rec.stop();
      await stopped;
      output.getTracks().forEach((track) => track.stop());
    }
    return new Blob(parts, { type: "video/mp4" });
  } finally {
    source?.disconnect();
    sound?.disconnect();
    URL.revokeObjectURL(video.src);
  }
}

function setExporting(on) {
  for (const control of [...el.aspects, el.retake, el.use]) control.disabled = on;
  send({ type: "state", recording: on });
}

async function useClip() {
  if (!clip || exporting) return;
  if (prepared?.aspect === settings.aspect) {
    send({ type: "clip", file: prepared.file });
    return;
  }
  const toFile = (blob) => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    return new File([blob], `selfie-${stamp}.mp4`, { type: "video/mp4" });
  };
  // Still the aspect ratio it was recorded at: the live crop is ready.
  if (liveClip?.aspect === settings.aspect) {
    prepared = { aspect: settings.aspect, file: toFile(liveClip.blob) };
    send({ type: "clip", file: prepared.file });
    return;
  }
  const job = (exporting = new AbortController());
  setExporting(true);
  let file;
  try {
    const cropped = await cropClip(
      clip, settings.aspect,
      (p) => setStatus(`Cropping to ${el.aspects.find((b) => b.dataset.aspect === settings.aspect).textContent.trim()}… ${Math.round(p * 100)}%`),
      job.signal,
    );
    file = toFile(cropped);
    prepared = { aspect: settings.aspect, file };
    setStatus("");
  } catch (err) {
    if (!job.signal.aborted) setStatus(`Couldn't prepare the video: ${err.message}`, { error: true });
  } finally {
    exporting = null;
    setExporting(false);
  }
  if (file) send({ type: "clip", file });
}

function close() {
  exporting?.abort();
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
el.restart.onclick = restartRecording;
el.retake.onclick = retake;
el.use.onclick = useClip;
el.close.onclick = close;
// Escape closes, except mid-recording, while preparing the clip, or when it
// is closing a dropdown.
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || e.target.tagName === "SELECT") return;
  if (busy()) return;
  close();
});
navigator.mediaDevices.addEventListener("devicechange", () => {
  if (stream) listDevices();
});

await loadSettings();
setAspect(settings.aspect);
draw();
startDevices();
