import * as http from 'http';

export type HookEvent =
  | { hook_event_name: 'UserPromptSubmit'; session_id: string; cwd: string }
  | { hook_event_name: 'Stop'; session_id: string; stop_hook_active: boolean; transcript_path: string; cwd: string }
  | { hook_event_name: 'PreToolUse'; session_id: string; tool_name: string; cwd: string }
  | { hook_event_name: 'TaskCompleted'; session_id: string; cwd: string };

export class HookServer {
  private _server: http.Server;
  private _port: number = 0;

  public get port(): number { return this._port; }

  constructor(onEvent: (event: HookEvent) => void) {
    this._server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer | string) => { body += chunk; });
      req.on('end', () => {
        try {
          const event = JSON.parse(body) as HookEvent;
          console.log(`[BW] HookServer: ${event.hook_event_name} cwd=${event.cwd}`);
          onEvent(event);
        } catch {
          console.log(`[BW] HookServer: malformed body: ${body.slice(0, 200)}`);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });
  }

  public start(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      this._server.on('error', reject);
      this._server.listen(port, '127.0.0.1', () => {
        const addr = this._server.address() as { port: number };
        this._port = addr.port;
        console.log(`[BW] HookServer listening on 127.0.0.1:${this._port}`);
        resolve(this._port);
      });
    });
  }

  public dispose(): void {
    this._server.close();
  }
}
