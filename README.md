<p align="center">
  <img src="extension/icons/icon-128.png" width="96" height="96" alt="">
</p>

<h1 align="center">X Selfie</h1>

<p align="center">
  Record a video with your camera, right inside X's post composer.<br>
  A Chrome extension. No account, no API key, no server.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Chrome-126%2B-4285F4" alt="Chrome 126+">
  <img src="https://img.shields.io/badge/manifest-v3-555" alt="Manifest V3">
</p>

---

X Selfie adds a camera button to every post composer on [x.com](https://x.com). Click it, record, and the video is attached to your post. You write the caption and click Post yourself. The extension never posts for you.

## Features

- **Camera button in every composer:** the home timeline, replies, quotes and the compose window. It matches X's own icons and theme.
- **Records in place:** the recorder opens over the X page, with X blurred behind it.
- **Three aspect ratios:** landscape 16:9, square 1:1 or vertical 9:16. You can change it after recording too.
- **Pick your camera and microphone,** with a live level meter so you can check your mic is working.
- **Restart mid-take:** fluffed the start? Click **Restart** while recording to start over without stopping first.
- **Retake as often as you like.** Nothing leaves your browser until you click **Add to post**.
- **Uses your normal X login.** The video goes in through X's own upload, exactly as if you'd picked a file. No developer account or API access needed.
- **Private by design:** no analytics, no tracking, no server. See [PRIVACY.md](PRIVACY.md).

## Install

X Selfie isn't in the Chrome Web Store yet. To install it from source:

1. Download this repository (**Code → Download ZIP**) and unzip it, or clone it:
   ```bash
   git clone https://github.com/fancyHeat/x-selfie.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `extension/` folder.

It works in Chrome 126 or newer, and in other Chromium browsers that support recording MP4 with `MediaRecorder` (Edge, Brave, Arc).

## Use

1. On [x.com](https://x.com), click the **camera** at the start of a post composer's toolbar. You can also click the X Selfie icon in Chrome's toolbar.
2. Allow camera and microphone access the first time Chrome asks.
3. Pick an aspect ratio, camera and microphone, then click **Record**.
4. Fluffed it? Click **Restart** to throw the take away and start again. Otherwise click **Stop** and watch it back. You can still switch the aspect ratio. Then click **Retake** or **Add to post**.
5. Write your caption and click **Post** as usual.

Press **Escape** or **×** to close the recorder without adding anything. Escape does nothing while you're recording.

Clips stop at 140 seconds, X's video limit for most accounts.

If you keep the aspect ratio you recorded at, **Add to post** is instant. If you switch to another one after recording, and it needs cropping (square, vertical, or landscape from a camera that isn't 16:9), **Add to post** takes about as long as the clip itself while it crops. The same happens if you switched away from the tab while recording. Keep the tab open; cropping pauses if you switch away and carries on when you come back.

## How it works

- **Camera button:** [`compose.js`](extension/compose.js) is a content script on `x.com`. It copies X's own GIF toolbar button, so it matches X's size, spacing and theme, then swaps in a camera icon. A `MutationObserver` adds it back whenever X re-renders a composer.
- **Popup:** a full-page overlay holds an iframe of [`recorder.html`](extension/recorder.html), an extension page. The iframe gets `allow="camera; microphone; autoplay"`, which X permits because it sends no `Permissions-Policy` header. The recorder follows X's light or dark theme.
- **Recording:** [`recorder.js`](extension/recorder.js) records each take twice at once with `MediaRecorder` as MP4 (H.264 + AAC), which X accepts: the full camera frame and the mic, so the aspect ratio can still change afterwards, and a live crop at the aspect ratio chosen when recording started, drawn on its own canvas, so **Add to post** can send it without re-encoding. The live preview is a canvas cropped to the chosen aspect ratio, and playback is cropped to match with CSS. Webcams are landscape, so square and vertical are centre crops of a 1080p feed. The preview is mirrored; the recording isn't.
- **Cropping:** on **Add to post**, if the aspect ratio changed since recording (or the live crop froze because the tab was in the background) and the clip isn't already the chosen shape, it plays through a canvas cropped to that shape and records it again, with the clip's own sound routed through Web Audio.
- **Into the composer:** **Add to post** sends the `File` to the X page with `postMessage`, and the page checks it came from the popup. The content script sets the file on X's own media input in the composer you started from and fires `change`. X then uploads it with your normal login.

### X page hooks

X Selfie depends on only these parts of X's page. If X renames one, update the selectors at the top of `compose.js`.

| What | Selector |
| --- | --- |
| Composer toolbar row | `[data-testid="toolBar"] [data-testid="ScrollSnap-List"]` |
| Button copied for styling | `[data-testid="gifSearchButton"]` (falls back to the first toolbar button) |
| Media file input | `input[type="file"][data-testid="fileInput"]` |
| Caption box | `[data-testid="tweetTextarea_0"]` |

## Troubleshooting

- **No camera button:** refresh the X tab after installing or reloading the extension. If it's still missing, X may have changed its page; please [open an issue](../../issues/new?template=bug_report.md).
- **"Camera or microphone access is blocked":** click the camera icon in Chrome's address bar, allow access for the site, and open the recorder again.
- **Your camera or mic isn't in the list:** plug it in. The lists update by themselves. Close other apps that might be using the camera.
- **"This browser can't record MP4":** update Chrome to version 126 or newer.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). There's no build step, so editing a file and reloading the extension is the whole loop.

## License

[MIT](LICENSE)

X Selfie is an independent project. It isn't affiliated with, endorsed by or sponsored by X Corp. "X" is a trademark of X Corp.
