# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Change the aspect ratio after recording. The full camera frame is recorded, playback shows the chosen crop, and **Add to post** crops the clip to it.
- **Restart** button while recording: throws the take away and starts recording again straight away.
- Each take is also recorded live at the aspect ratio you picked, so **Add to post** is instant unless you change the aspect ratio afterwards. The full camera frame is still recorded alongside for re-cropping.

### Changed

- Recording no longer pauses when you switch away from the tab, so the **Resume** button is gone. Cropping on **Add to post** pauses in the background and carries on by itself.
- A 16:9 camera recorded at 16:9 is sent at the camera's own size (usually 1920×1080) instead of 1280×720.

### Fixed

- In an X tab left open while the extension was updated or reloaded, the camera button threw "Extension context invalidated" and did nothing. It now asks you to refresh the page.

## [0.1.0] - 2026-12-04

First public release.

### Added

- Camera button in every X post composer: the home timeline, replies, quotes and the compose window.
- Recorder popup over the X page, with the page blurred behind it.
- Aspect ratios: landscape 16:9 (1280×720), square 1:1 (1080×1080) and vertical 9:16 (720×1280).
- Camera and microphone pickers, a live microphone level meter, and remembered choices.
- MP4 (H.264 + AAC) recording up to 140 seconds, with retake.
- **Add to post** puts the video into the composer you started from. You write the caption and post it yourself.
- Recording pauses if you switch away from the tab, with a Resume button.
- Toolbar icon opens the recorder on X, or opens X's composer from any other tab.

[0.1.0]: https://github.com/fancyHeat/x-selfie/releases/tag/v0.1.0
