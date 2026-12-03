import type { MindMapDoc, PendingDraftPayload, VaultRegistry } from '../types';

function detectRoutePath(): string {
  const meta = document.querySelector('meta[name="mindmap-route"]')?.getAttribute('content');
  if (meta && meta !== '__ROUTE_PATH__') return meta.replace(/\/$/, '');
  const path = location.pathname.replace(/\/$/, '');
  if (path && path !== '/') return path;
  return '/llm-mindmap';
}

export const ROUTE_PATH = detectRoutePath();
export const UPDATES_CHANNEL = 'llm-mindmap-updates';
export const LAST_MAIN_KEY = 'llm-mindmap:lastMain';
export const PENDING_DRAFT_KEY = 'llm-mindmap:pendingDraft';

const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/;

export function extractMindMapDoc(data: unknown): MindMapDoc | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Partial<MindMapDoc> & { state?: Partial<MindMapDoc> };
  if (obj.version === 2 && Array.isArray(obj.nodes)) {
    return obj as MindMapDoc;
  }
  if (
    obj.state &&
    typeof obj.state === 'object' &&
    obj.state.version === 2 &&
    Array.isArray(obj.state.nodes)
  ) {
    return obj.state as MindMapDoc;
  }
  return null;
}

export class ApiClient {
  private sessionId: string | null;
  private doc: MindMapDoc | null = null;
  private pending: Promise<unknown> = Promise.resolve();
  readonly channel: BroadcastChannel | null;

  constructor() {
    const params = new URLSearchParams(location.search);
    const sid = params.get('sessionId');
    this.sessionId = sid && SAFE_ID.test(sid) ? sid : null;
    try {
      this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(UPDATES_CHANNEL) : null;
    } catch {
      this.channel = null;
    }
  }

  get currentSessionId(): string | null {
    return this.sessionId;
  }

  setSessionId(next: string | null) {
    this.sessionId = next && SAFE_ID.test(next) ? next : null;
  }

  get currentDoc(): MindMapDoc | null {
    return this.doc;
  }

  getMainHint(): string | null {
    try {
      const raw = localStorage.getItem(LAST_MAIN_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return typeof parsed === 'string' && SAFE_ID.test(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  consumePendingDraft(): PendingDraftPayload | null {
    try {
      const raw = localStorage.getItem(PENDING_DRAFT_KEY);
      if (!raw) return null;
      localStorage.removeItem(PENDING_DRAFT_KEY);
      const parsed = JSON.parse(raw) as PendingDraftPayload;
      if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  openThreadInHarness(targetSessionId: string) {
    if (!SAFE_ID.test(targetSessionId)) return;
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'llm-mindmap/open-thread', sessionId: targetSessionId }, location.origin);
    }
    this.channel?.postMessage({ type: 'llm-mindmap/open-thread', sessionId: targetSessionId });
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    parameters: Record<string, string | number | undefined> = {}
  ): Promise<T> {
    const query = new URLSearchParams();
    if (this.sessionId) query.set('sessionId', this.sessionId);
    for (const [k, v] of Object.entries(parameters)) {
      if (v !== undefined && v !== '') query.set(k, String(v));
    }
    const qs = query.toString();
    const url = `${ROUTE_PATH}/api/${path}${qs ? `?${qs}` : ''}`;
    const init: RequestInit = { method };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { 'Content-Type': 'application/json' };
    }
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (!res.ok) {
      const err = new Error(data.error || `请求失败 (${res.status})`) as Error & {
        status?: number;
        revision?: number;
      };
      err.status = res.status;
      err.revision = data.revision;
      throw err;
    }
    return data as T;
  }

  get<T>(path: string, parameters: Record<string, string | number | undefined> = {}): Promise<T> {
    return this.request<T>('GET', path, undefined, {
      ...(this.doc ? { vaultId: this.doc.vaultId } : {}),
      ...parameters,
    });
  }

  async load(vaultId?: string): Promise<MindMapDoc> {
    const doc = await this.request<MindMapDoc>('GET', 'state', undefined, vaultId ? { vaultId } : {});
    this.doc = doc;
    return doc;
  }

  async refresh(vaultId?: string): Promise<MindMapDoc> {
    const latest = await this.request<MindMapDoc>('GET', 'state', undefined, {
      vaultId: vaultId ?? this.doc?.vaultId,
    });
    if (!this.doc || this.doc.vaultId !== latest.vaultId || latest.revision >= this.doc.revision) {
      this.doc = latest;
    }
    return latest;
  }

  listVaults(): Promise<VaultRegistry> {
    return this.request<VaultRegistry>('GET', 'vaults');
  }

  write<T = MindMapDoc>(
    method: string,
    path: string,
    body: Record<string, unknown> = {},
    options: { checkRevision?: boolean } = {}
  ): Promise<T> {
    const checkRevision = options.checkRevision ?? true;
    const task = this.pending.then(async () => {
      const payload = {
        ...body,
        vaultId: (body.vaultId as string | undefined) ?? this.doc?.vaultId,
        sessionId: this.sessionId || undefined,
        ...(checkRevision && this.doc ? { expectedRevision: this.doc.revision } : {}),
      };
      const data = await this.request<T & Partial<MindMapDoc>>(method, path, payload);
      const docPayload = extractMindMapDoc(data);
      if (docPayload) {
        this.doc = docPayload;
        this.channel?.postMessage({ vaultId: docPayload.vaultId, revision: docPayload.revision });
      }
      if (/^proposals\/[^/]+\/(accept|reject)$/.test(path) && data && typeof data === 'object') {
        const res = (data as { result?: { id?: string }; vaultId?: string }).result;
        if (res?.id) {
          this.channel?.postMessage({ vaultId: (data as { vaultId?: string }).vaultId ?? this.doc?.vaultId, proposalId: res.id });
        }
      }
      return data as T;
    });
    this.pending = task.catch(() => {});
    return task;
  }

  uploadFile<T = unknown>(path: string, file: File, extra: Record<string, string> = {}): Promise<T> {
    const task = this.pending.then(async () => {
      const form = new FormData();
      form.set('file', file);
      if (this.doc) {
        form.set('vaultId', this.doc.vaultId);
        form.set('expectedRevision', String(this.doc.revision));
      }
      for (const [k, v] of Object.entries(extra)) {
        form.set(k, v);
      }
      const data = await this.request<T & Partial<MindMapDoc>>('POST', path, form);
      const docPayload = extractMindMapDoc(data);
      if (docPayload) {
        this.doc = docPayload;
        this.channel?.postMessage({ vaultId: docPayload.vaultId, revision: docPayload.revision });
      }
      return data as T;
    });
    this.pending = task.catch(() => {});
    return task;
  }
}

export const api = new ApiClient();
