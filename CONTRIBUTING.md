# Contributing

Thanks for helping out. Bug reports, fixes and small features are all welcome.

## Running it locally

There is no build step.

1. Clone the repo.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder.
3. Open [x.com](https://x.com) and click the camera button in a post composer.

After changing code, click the reload icon on the extension's card in `chrome://extensions`, then refresh your X tabs.

## Where things are

| File | What it does |
| --- | --- |
| `extension/compose.js` | Content script on x.com: the camera button, the popup, and putting the video into X's composer. |
| `extension/recorder.html`, `recorder.js`, `recorder.css` | The recorder that runs inside the popup. |
| `extension/background.js` | The toolbar icon. |

## When X changes its page

X Selfie relies on a few parts of X's page, listed in the [README](README.md#x-page-hooks). X changes its page now and then, and that's the most likely reason the extension breaks. If the camera button disappears or videos stop attaching, check those selectors first. A fix is usually a one-line change at the top of `compose.js`.

## Pull requests

- Keep changes focused, one fix or feature per pull request.
- Match the existing style: plain JavaScript and no dependencies.
- Say what you changed, and how you tested it on x.com.
- Never make the extension post on its own. Posting stays a click by the user.
