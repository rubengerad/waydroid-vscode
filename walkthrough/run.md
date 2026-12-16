# Run your app

Add this to `.vscode/launch.json`:

```jsonc
{
  "type": "waydroid",
  "request": "launch",
  "name": "Run on Waydroid",
  "preLaunchTask": "build", // your task that builds the APK
  "package": "com.example.app", // optional: read from build.gradle
}
```

Press **F5**. The extension starts Waydroid if needed, installs the newest APK under a build `outputs` folder, launches the app and streams its logcat to the Debug Console. Stopping the session force-stops the app.

For Flutter or React Native, keep using their own run commands: Waydroid shows up as a normal adb device once it is connected.
