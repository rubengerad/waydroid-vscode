# Check your setup

**Waydroid: Check Setup** looks at:

- whether `waydroid` is installed, and its version
- whether the container service answers on D-Bus
- whether a Wayland compositor is available
- whether `adb` is installed
- whether adb can reach a running session

Each failed check comes with a fix. The results are also written to **Waydroid: Show Extension Log**.

## Using X11?

Waydroid draws through Wayland. On an X11 desktop, run a nested Wayland compositor in a window and point the extension at it:

```sh
weston --socket=wayland-waydroid &
```

Then set `"waydroid.session.waylandDisplay": "wayland-waydroid"` in your settings.
