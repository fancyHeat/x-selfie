# Privacy

X Selfie collects nothing. It has no server, no analytics and no tracking.

## What it uses

- **Camera and microphone**, only while the recorder popup is open. The preview and the recording stay in your browser. Closing the popup turns them off.
- **Your recording**, kept in memory until you click **Add to post**. It is then handed to X's own post composer on the page, and X uploads it the same way as a file you pick yourself. Nothing is uploaded anywhere else, and nothing is uploaded at all if you close the popup.
- **`chrome.storage.local`** remembers your last aspect ratio, camera and microphone, so the recorder opens the way you left it. It stays on your device.
- **`chrome.storage.session`** briefly holds the ID of a tab the toolbar icon opened, so the recorder opens in that tab. It is cleared when used or when the browser closes.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Remember your aspect ratio, camera and microphone. |
| Access to `https://x.com/*` | Add the camera button to X's composer and put your video into it. |

The extension never reads your posts, messages, timeline or account details, and never posts for you. You write the caption and click Post yourself.

Once a video is attached to a post, X's own [privacy policy](https://x.com/en/privacy) applies to it.
