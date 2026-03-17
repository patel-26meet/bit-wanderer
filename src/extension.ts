import * as vscode from 'vscode';
import { WandererPanel } from './panels/WandererPanel';
import { CharacterSize } from './messages';

export function activate(context: vscode.ExtensionContext) {
  // Auto-open panel on activation
  WandererPanel.createOrShow(context.extensionUri);

  // Register toggle command
  const toggleCmd = vscode.commands.registerCommand('bitwanderer.toggle', () => {
    if (WandererPanel.currentPanel) {
      WandererPanel.currentPanel.dispose();
    } else {
      WandererPanel.createOrShow(context.extensionUri);
    }
  });
  context.subscriptions.push(toggleCmd);

  // Listen for configuration changes and forward to webview
  const configListener = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('bitwanderer.characterSize')) {
      const config = vscode.workspace.getConfiguration('bitwanderer');
      const size = config.get<CharacterSize>('characterSize', 'medium');
      if (WandererPanel.currentPanel) {
        WandererPanel.currentPanel.postMessage({ type: 'updateSettings', characterSize: size });
      }
    }
  });
  context.subscriptions.push(configListener);
}

export function deactivate() {}
