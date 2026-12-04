// Adds a camera button to every X composer toolbar (home timeline, reply,
// quote and the /compose/post modal). Clicking it opens the recorder as a
// popup over the page (recorder.html in an iframe, on a blurred backdrop).
// When a clip comes back, it is put in the composer's own file input, so X
// uploads it exactly as if the user had picked it. The user writes the
// caption and clicks Post; this script never posts.
//
// X's toolbar is a horizontal list ([data-testid="ScrollSnap-List"]) with one
// wrapper div per icon button. We clone X's own GIF button wrapper so the new
// button gets X's exact size, spacing, colors and theme, then swap the icon.
// A cloned node has no React props, so X's click handler never fires on it.
// X re-renders composers constantly, so a MutationObserver re-adds the button.

const LIST = '[data-testid="toolBar"] [data-testid="ScrollSnap-List"]';
const FILE_INPUT = 'input[type="file"][data-testid="fileInput"]';
const EDITOR = '[data-testid="tweetTextarea_0"]';
const MARK = "xselfie-camera";
const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL("")).origin;

// The file input of the composer whose camera button was clicked last.
let targetInput = null;

// The composer that holds this element: the nearest ancestor with a file input.
function fileInputFor(element) {
  for (let node = element; node; node = node.parentElement) {
    const input = node.querySelector(FILE_INPUT);
    if (input) return input;
  }
  return null;
}

// Video camera, outline style, 24x24 like X's other toolbar icons.
const ICON = `
  <g fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round">
    <rect x="2" y="6" width="14" height="12" rx="2.5"></rect>
    <path d="M16 10.5l5-3v9l-5-3z"></path>
  </g>`;

function addButton(list) {
  if (list.querySelector(`.${MARK}`)) return;

  const template =
    list.querySelector('[data-testid="gifSearchButton"]') || list.querySelector("button");
  if (!template) return;
  const wrapper = [...list.children].find((child) => child.contains(template));
  if (!wrapper) return;

  const item = wrapper.cloneNode(true);
  item.classList.add(MARK);
  const button = item.querySelector("button");
  const svg = button?.querySelector("svg");
  if (!button || !svg) return;

  button.removeAttribute("data-testid");
  button.removeAttribute("disabled");
  button.removeAttribute("aria-disabled");
  button.setAttribute("aria-label", "Record a selfie video");
  button.title = "Record a selfie video";
  button.classList.add(`${MARK}-button`);
  svg.innerHTML = ICON;
  // Drop any tooltip/label spans X put next to the icon.
  button.querySelectorAll("span").forEach((span) => span.remove());

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openRecorder(fileInputFor(item));
  });

  list.prepend(item);
}

let queued = false;
function scan() {
  queued = false;
  document.querySelectorAll(LIST).forEach(addButton);
}

new MutationObserver(() => {
  if (!queued) {
    queued = true;
    requestAnimationFrame(scan);
  }
}).observe(document.documentElement, { childList: true, subtree: true });

scan();

// --- Recorder popup ---

let popup = null;

// True while the recorder is recording, so Escape on X's page doesn't
// throw away a take.
let recorderBusy = false;

// X's theme (light, dim or lights out), read from the page background.
// A transparent background says nothing, so try the next element; default light.
function isDark() {
  for (const node of [document.body, document.documentElement]) {
    const [r, g, b, a = 1] = (getComputedStyle(node).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    if (a > 0 && r != null) return 0.299 * r + 0.587 * g + 0.114 * b < 128;
  }
  return false;
}

// input: the composer's file input when opened from its camera button; null
// when opened from the toolbar icon. A popup that is already open keeps the
// composer it was opened for.
function openRecorder(input = null) {
  if (popup) return;
  // After the extension is reloaded or updated, Chrome leaves this copy of
  // the script running in tabs that were already open, cut off from the
  // extension: chrome.runtime.id is gone and getURL throws "Extension
  // context invalidated". Only a page refresh loads the new copy.
  if (!chrome.runtime?.id) {
    alert("X Selfie was updated. Refresh this page to record a video.");
    return;
  }
  targetInput = input;
  recorderBusy = false;

  const frame = document.createElement("iframe");
  frame.className = "xselfie-frame";
  frame.title = "Record a video";
  // The frame is the extension's origin, so it needs the camera and mic
  // delegated. X sends no Permissions-Policy header, so this is allowed.
  frame.allow = "camera; microphone; autoplay";
  frame.src = chrome.runtime.getURL(`recorder.html?theme=${isDark() ? "dark" : "light"}`);
  frame.addEventListener("load", () => frame.focus());

  popup = document.createElement("div");
  popup.className = "xselfie-overlay";
  popup.append(frame);
  document.documentElement.append(popup);
  document.documentElement.classList.add("xselfie-open");
}

function closeRecorder() {
  // Removing the frame ends its document, which releases the camera and mic.
  popup?.remove();
  popup = null;
  recorderBusy = false;
  targetInput = null;
  document.documentElement.classList.remove("xselfie-open");
}

window.addEventListener("message", (event) => {
  const frame = popup?.querySelector("iframe");
  if (!frame || event.source !== frame.contentWindow || event.origin !== EXTENSION_ORIGIN) return;
  const { source, type, file, recording } = event.data || {};
  if (source !== "x-selfie") return;
  if (type === "state") recorderBusy = Boolean(recording);
  if (type === "close") closeRecorder();
  // The popup stays open until the clip is attached, so a failure doesn't
  // lose the recording.
  if (type === "clip" && file) {
    attachClip(file).then(closeRecorder, (err) => alert(`X Selfie: ${err.message}`));
  }
});

// Escape while focus is on X's page (the frame handles its own). Capture it
// so X's compose dialog underneath doesn't close too.
window.addEventListener(
  "keydown",
  (event) => {
    if (popup && event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      if (!recorderBusy) closeRecorder();
    }
  },
  true,
);

// --- Attaching a recorded clip ---

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The composer to use. Opened from a camera button: that composer, or, if X
// re-rendered it, the only composer on the page; never a guess between
// several. Opened from the toolbar icon: an open compose dialog, else the
// first composer. Waits for X to render.
async function findFileInput() {
  const wanted = targetInput;
  for (let i = 0; i < 60; i++) {
    if (wanted?.isConnected) return wanted;
    const all = document.querySelectorAll(FILE_INPUT);
    if (wanted) {
      if (all.length === 1) return all[0];
      if (all.length > 1) {
        throw new Error("The post you recorded for was closed or changed. Open it again, then click Add to post.");
      }
    } else {
      const input = document.querySelector(`[role="dialog"] ${FILE_INPUT}`) || all[0];
      if (input) return input;
    }
    await sleep(250);
  }
  throw new Error("Couldn't find X's post composer on this page. Open one, then click Add to post.");
}

async function attachClip(file) {
  const input = await findFileInput();
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));

  // Put the cursor in the caption box so the user can start typing.
  for (let node = input; node; node = node.parentElement) {
    const editor = node.querySelector(EDITOR);
    if (editor) return editor.focus();
  }
}

// --- Toolbar icon ---

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "open-recorder") openRecorder();
});

// The toolbar icon was clicked outside X, so the background opened this tab
// and asked for the recorder here.
// (Fails harmlessly in tabs left open after the extension is reloaded.)
chrome.runtime
  .sendMessage({ type: "claim-open" })
  .then((res) => res?.open && openRecorder())
  .catch(() => {});
