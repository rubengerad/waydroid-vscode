# Waydroid Tools for VS Code

Run, control and inspect Android apps on [Waydroid](https://waydro.id) without leaving VS Code.

> **Unofficial.** This extension is a community project. It is not made or endorsed by the Waydroid project.

## Features

- **Session control.** Start, stop, restart, freeze and unfreeze Waydroid. The state is always in the status bar; click it for the actions that fit.
- **adb that just works.** adb connects automatically once Android has booted, and reconnects after restarts. Flutter, React Native and Android tooling then see Waydroid as an ordinary device.
- **Apps view.** Launch, force stop, clear data, uninstall and follow the logcat of any installed app.
- **APK files.** `.apk` files get the Waydroid logo as their icon. Opening one shows its package, version and SDK levels with **Install and Launch**, **Install**, **Launch** and **Uninstall** buttons. Right-click an `.apk` in the Explorer for **Install and Launch on Waydroid**. The package name is read from the APK itself, so no Android SDK is needed.
- **Logcat.** A colored log panel filtered by level, or by app. The app filter follows the app across restarts.
- **Device controls.** Home, Back, Recents, volume, typing text, opening URLs and deep links, dark mode, font scale, rotation, battery simulation, screenshots and multi-window mode.
- **Run with F5.** A `waydroid` launch type that installs your APK, launches the app and streams its logcat to the Debug Console. The session ends when the app exits.

## Installation

1. Download the `.vsix` for your machine from the [latest release](https://github.com/rubengerad/waydroid-vscode/releases/latest):
   `linux-x64` for most PCs, `linux-arm64` for 64-bit ARM, `linux-armhf` for 32-bit ARM.
2. Install it with **Extensions: Install from VSIX…** in the Command Palette, or from a terminal:

   ```sh
   code --install-extension waydroid-tools-linux-x64.vsix
   ```

Updates are not installed automatically: install a newer release the same way.

## Requirements

- Linux with [Waydroid installed](https://docs.waydro.id/usage/install-on-desktops) and initialized (`sudo waydroid init`).
- The container service running: `sudo systemctl enable --now waydroid-container`.
- `adb` from Android platform-tools.
- A Wayland session, or a nested Wayland compositor on X11 (see below).

Run **Waydroid: Check Setup** to check all of these. It explains how to fix anything that is missing.

The extension does not need root. It reads Waydroid's state over D-Bus and uses adb for everything inside Android.

### Using X11

Waydroid can only draw through Wayland. On an X11 desktop, install weston once:

```sh
sudo apt install weston
```

When no Wayland compositor is running, **Start Session** then opens weston in a window on your X11 desktop (socket `wayland-waydroid`) and runs Waydroid inside it. The window size comes from `waydroid.session.nestedWindowSize`. To manage the compositor yourself, set `waydroid.session.nestedCompositor` to `off` and point `waydroid.session.waylandDisplay` at your socket.

## Running your app with F5

Add a launch configuration (**Run → Add Configuration… → Waydroid**):

```jsonc
{
  "type": "waydroid",
  "request": "launch",
  "name": "Run on Waydroid",
  "preLaunchTask": "build",
  "package": "com.example.app",
}
```

| Attribute    | Default                      | Description                                                   |
| ------------ | ---------------------------- | ------------------------------------------------------------- |
| `package`    | from `build.gradle`          | Application id of the app. Asked for when it cannot be found. |
| `apk`        | newest `**/outputs/**/*.apk` | APK to install. Relative paths start at the workspace folder. |
| `activity`   | launcher activity            | Activity to start, such as `.MainActivity`.                   |
| `install`    | `true`                       | Install the APK before launching.                             |
| `clearData`  | `false`                      | Clear the app's data first.                                   |
| `stopOnExit` | `true`                       | Force-stop the app when the session ends.                     |
| `logcat`     | `true`                       | Stream the app's logcat to the Debug Console.                 |
| `logLevel`   | setting                      | Lowest logcat level to show (`V`, `D`, `I`, `W`, `E`, `F`).   |

A `build` task for a Gradle project could look like this:

```jsonc
// .vscode/tasks.json
{
  "version": "2.0.0",
  "tasks": [{ "label": "build", "type": "shell", "command": "./gradlew assembleDebug", "group": "build" }],
}
```

The run configuration does not attach a debugger, so breakpoints are not hit. To debug Java or Kotlin code, attach Android Studio or another JDWP debugger to the same adb device.

## Settings

| Setting                             | Default    | Description                                                                          |
| ----------------------------------- | ---------- | ------------------------------------------------------------------------------------ |
| `waydroid.waydroidPath`             | `waydroid` | Path to the `waydroid` program.                                                      |
| `waydroid.adbPath`                  | `adb`      | Path to `adb`.                                                                       |
| `waydroid.adbPort`                  | `5555`     | adb port of the container.                                                           |
| `waydroid.autoConnectAdb`           | `true`     | Connect adb whenever a session is running.                                           |
| `waydroid.pollInterval`             | `3000`     | How often to check the state, in milliseconds, while VS Code is focused.             |
| `waydroid.statusBar.enabled`        | `true`     | Show the status bar item.                                                            |
| `waydroid.session.waylandDisplay`   | empty      | Wayland display for new sessions. Empty means `WAYLAND_DISPLAY`.                     |
| `waydroid.session.nestedCompositor` | `weston`   | On X11 with no Wayland socket, start weston nested in a window. `off` disables this. |
| `waydroid.session.nestedWindowSize` | `1280x800` | Size of the nested weston window.                                                    |
| `waydroid.logcat.minLevel`          | `V`        | Lowest logcat level to show.                                                         |
| `waydroid.screenshot.folder`        | empty      | Where screenshots go; supports `${workspaceFolder}`. Empty means ask.                |

## Remote development

The extension runs where Waydroid runs. With Remote - SSH, install it on the remote Linux host.

## Known limitations

- The `.apk` icon shows only when your file icon theme has no icon of its own for `.apk` files.

- Linux only, because Waydroid is.
- Waydroid has no GPS, camera, telephony or sensor simulation, so those controls are not offered.
- `input text` can only type printable ASCII.
- Rotation depends on Waydroid's window mode and on the app.

## Privacy

The extension collects no telemetry and makes no network requests. It runs `waydroid`, `busctl` and `adb` on your machine.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and pull requests are welcome.

## License

[MIT](LICENSE), except the Waydroid logo used as the `.apk` file icon, which comes from the Waydroid project under GPL-3.0. See [media/CREDITS.md](media/CREDITS.md).

Made by [On2Ai Systems](https://on2ai.org).
