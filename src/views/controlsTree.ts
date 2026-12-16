import * as vscode from 'vscode';

interface Control {
  label: string;
  icon: string;
  command: string;
}

interface ControlGroup {
  label: string;
  icon: string;
  controls: Control[];
}

const GROUPS: ControlGroup[] = [
  {
    label: 'Session',
    icon: 'vm',
    controls: [
      { label: 'Start Session', icon: 'play', command: 'waydroid.startSession' },
      { label: 'Stop Session', icon: 'debug-stop', command: 'waydroid.stopSession' },
      { label: 'Restart Session', icon: 'debug-restart', command: 'waydroid.restartSession' },
      { label: 'Show Full UI', icon: 'device-mobile', command: 'waydroid.showFullUi' },
      { label: 'Connect adb', icon: 'plug', command: 'waydroid.connectAdb' },
      { label: 'Toggle Multi-Window Mode', icon: 'multiple-windows', command: 'waydroid.toggleMultiWindow' },
    ],
  },
  {
    label: 'Navigation',
    icon: 'compass',
    controls: [
      { label: 'Home', icon: 'home', command: 'waydroid.key.home' },
      { label: 'Back', icon: 'arrow-left', command: 'waydroid.key.back' },
      { label: 'Recent Apps', icon: 'layers', command: 'waydroid.key.recents' },
      { label: 'Type Text…', icon: 'keyboard', command: 'waydroid.inputText' },
      { label: 'Open URL or Deep Link…', icon: 'link-external', command: 'waydroid.openUrl' },
    ],
  },
  {
    label: 'Display',
    icon: 'symbol-color',
    controls: [
      { label: 'Toggle Dark Mode', icon: 'color-mode', command: 'waydroid.toggleDarkMode' },
      { label: 'Set Font Scale…', icon: 'text-size', command: 'waydroid.setFontScale' },
      { label: 'Set Rotation…', icon: 'sync', command: 'waydroid.setRotation' },
      { label: 'Take Screenshot', icon: 'device-camera', command: 'waydroid.screenshot' },
    ],
  },
  {
    label: 'System',
    icon: 'settings-gear',
    controls: [
      { label: 'Volume Up', icon: 'unmute', command: 'waydroid.key.volumeUp' },
      { label: 'Volume Down', icon: 'mute', command: 'waydroid.key.volumeDown' },
      { label: 'Simulate Battery…', icon: 'zap', command: 'waydroid.battery' },
      { label: 'Show Logcat', icon: 'output', command: 'waydroid.logcat.show' },
      { label: 'Install APK…', icon: 'cloud-download', command: 'waydroid.installApk' },
    ],
  },
];

type Node = ControlGroup | Control;

function isGroup(node: Node): node is ControlGroup {
  return 'controls' in node;
}

/** A fixed tree of device controls; each leaf runs a command. */
export class ControlsTreeProvider implements vscode.TreeDataProvider<Node> {
  getTreeItem(node: Node): vscode.TreeItem {
    if (isGroup(node)) {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon(node.icon);
    item.command = { command: node.command, title: node.label };
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return GROUPS;
    }
    return isGroup(node) ? node.controls : [];
  }
}
