# Install Waydroid and adb

1. Install Waydroid by following the guide for your distribution:
   <https://docs.waydro.id/usage/install-on-desktops>
2. Download the Android images:

   ```sh
   sudo waydroid init
   ```

3. Make sure the container service runs at boot:

   ```sh
   sudo systemctl enable --now waydroid-container
   ```

4. Install adb from Android platform-tools, for example:

   ```sh
   sudo apt install adb        # Debian, Ubuntu
   sudo dnf install android-tools   # Fedora
   sudo pacman -S android-tools     # Arch
   ```
