# Changelog

All notable changes to this extension are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-16

### Added

- On X11, starting a session opens weston nested in a window when no Wayland compositor is running (`waydroid.session.nestedCompositor`, `waydroid.session.nestedWindowSize`).
- `.apk` files get the Waydroid logo as their file icon (when your file icon theme has none of its own).
- Opening an `.apk` shows its package, version, SDK levels and launcher activity, with
  **Install and Launch**, **Install**, **Launch** and **Uninstall** buttons and the version installed on Waydroid.
- **Install and Launch on Waydroid** in the Explorer context menu for `.apk` files.
- A clear error when an APK needs a newer Android version than Waydroid runs.

## [0.1.0] - Not published

### Added

- Session control: start, stop, restart, freeze and unfreeze, with the state in the status bar.
- Automatic adb connection once Android has booted.
- Apps view: launch, force stop, clear data, uninstall and per-app logcat.
- Install APKs from the Apps view or by right-clicking an `.apk` in the Explorer.
- Logcat panel with level filtering and per-app filtering that follows app restarts.
- Controls view: Home, Back, Recents, volume, text input, deep links, dark mode, font scale,
  rotation, battery simulation, screenshots and multi-window mode.
- `waydroid` launch type: F5 installs and launches the app and streams its logcat to the Debug Console.
- Setup check and a getting-started walkthrough.
