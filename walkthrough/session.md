# Start a session

**Waydroid: Start Session** starts Android in the background and waits for it to boot. The session keeps running when you close VS Code; stop it with **Waydroid: Stop Session**.

The status bar shows the state:

- **Phone icon**: running and adb is connected.
- **Pause icon**: frozen. Waydroid pauses Android when it is idle; any action wakes it.
- **Empty circle**: stopped.
- **Warning icon**: Waydroid is not ready. Click it to see why.

The first time adb connects, Android asks **Allow USB debugging?** inside the Waydroid window. Accept it once.
