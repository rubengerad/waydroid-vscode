import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

const EXTENSION_ID = 'on2ai.waydroid-tools';

describe('extension', () => {
  it('activates and registers its commands', async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `${EXTENSION_ID} is not installed in the test host`);
    await extension.activate();

    const commands = await vscode.commands.getCommands(true);
    const contributed = (extension.packageJSON as { contributes: { commands: { command: string }[] } })
      .contributes.commands;
    // On Linux every contributed command is registered; elsewhere only the setup check.
    const expected =
      process.platform === 'linux' ? contributed.map((entry) => entry.command) : ['waydroid.checkSetup'];
    for (const command of expected) {
      assert.ok(commands.includes(command), `${command} is not registered`);
    }
  });
});
