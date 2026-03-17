import * as vscode from 'vscode';
import { WandererPanel } from './panels/WandererPanel';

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
}

export function deactivate() {}
