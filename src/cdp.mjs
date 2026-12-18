export async function discoverCodexTarget(port, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/json/list`, { signal: controller.signal });
    if (!response.ok) throw new Error(`CDP discovery returned HTTP ${response.status}`);
    const targets = await response.json();
    return targets.find((item) => item.type === 'page' && item.url === 'app://-/index.html')
      || targets.find((item) => item.type === 'page' && item.url?.startsWith('app://-')) || null;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Codex debugging endpoint is not reachable');
    throw error;
  } finally { clearTimeout(timer); }
}

export class CdpConnection {
  constructor(url, WebSocketImpl = globalThis.WebSocket) {
    this.url = url;
    this.WebSocketImpl = WebSocketImpl;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.ws = null;
  }

  async connect(timeoutMs = 5000) {
    if (!this.WebSocketImpl) throw new Error('Node.js 22 or newer is required (global WebSocket is unavailable)');
    this.ws = new this.WebSocketImpl(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out connecting to Codex renderer')), timeoutMs);
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Codex renderer WebSocket failed')); }, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result);
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Codex renderer connection closed')); }
      this.pending.clear();
    });
    return this;
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (this.closed || !this.ws) return Promise.reject(new Error('CDP connection is closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, timeoutMs = 15000 } = {}) {
    const response = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue }, timeoutMs);
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'Renderer evaluation failed';
      throw new Error(detail);
    }
    return response.result?.value;
  }

  close() {
    this.closed = true;
    try { this.ws?.close(); } catch {}
  }
}
