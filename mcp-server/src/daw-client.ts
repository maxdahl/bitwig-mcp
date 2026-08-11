import * as net from 'net';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string;
  result?: unknown;
  error?: {
    code: number;
    message: string;
  };
}

/**
 * Client for communicating with the Bitwig extension via TCP (port 8181).
 */
export class DAWClient {
  private socket: net.Socket | null = null;
  private host: string;
  private _port: number;
  private timeout: number;
  private requestId = 0;
  private pendingRequests: Map<string, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
  }> = new Map();
  private buffer = '';

  constructor(host = 'localhost', port = 8181, timeout = 10000) {
    this.host = host;
    this._port = port;
    this.timeout = timeout;
  }

  get port(): number {
    return this._port;
  }

  /**
   * Connect to the Bitwig extension.
   */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket = new net.Socket();

      this.socket.on('connect', () => {
        console.error(`[DAWClient] Connected on port ${this._port}`);
        resolve();
      });

      this.socket.on('data', (data) => {
        this.handleData(data.toString());
      });

      this.socket.on('error', (err) => {
        console.error('[DAWClient] Socket error:', err.message);
        reject(err);
      });

      this.socket.on('close', () => {
        console.error('[DAWClient] Connection closed');
        this.socket = null;
      });

      this.socket.connect(this._port, this.host);
    });
  }

  /**
   * Disconnect from Bitwig.
   */
  disconnect(): void {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
  }

  /**
   * Check if connected.
   */
  isConnected(): boolean {
    return this.socket !== null && !this.socket.destroyed;
  }

  /**
   * Send a command to Bitwig and wait for response.
   */
  async send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.isConnected()) {
      await this.connect();
    }

    const id = String(++this.requestId);
    const request: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      params
    };

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });

      const message = JSON.stringify(request) + '\n';
      this.socket!.write(message, (err) => {
        if (err) {
          this.pendingRequests.delete(id);
          reject(err);
        }
      });

      // Timeout after configured duration
      setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error('Request timeout'));
        }
      }, this.timeout);
    });
  }

  private handleData(data: string): void {
    this.buffer += data;

    // Try to parse complete JSON messages (newline-delimited)
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';  // Keep incomplete line in buffer

    for (const line of lines) {
      if (line.trim()) {
        try {
          const response: JsonRpcResponse = JSON.parse(line);
          this.handleResponse(response);
        } catch (err) {
          console.error('[DAWClient] Failed to parse response:', line);
        }
      }
    }
  }

  private handleResponse(response: JsonRpcResponse): void {
    const pending = this.pendingRequests.get(response.id);
    if (pending) {
      this.pendingRequests.delete(response.id);
      if (response.error) {
        pending.reject(new Error(response.error.message));
      } else {
        pending.resolve(response.result);
      }
    }
  }
}
