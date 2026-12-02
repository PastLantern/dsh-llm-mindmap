import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { find, message, MindMapError, now } from './changes.js';
import { buildMockReply } from './mock-reply.js';
import { id } from './schema.js';

const inputSchema = z.object({
  text: z.string().trim().min(1).max(20000),
  requestId: id.optional(), background: z.boolean().optional(),
});
const userRequest = (thread, requestId) => thread.messages.find(m => m.role === 'user' && m.requestId === requestId);

export class ThreadMessages {
  #tails = new Map();
  #requests = new Map();

  async send(context) {
    let { store, vaultId, revision, body, params: [threadId], sessions, sessionId } = context;
    const input = inputSchema.parse(body);
    const requestId = input.requestId ?? randomUUID();
    const initial = await store.read(vaultId);
    const key = JSON.stringify([store.directory, initial.vaultId, threadId]);
    const requestKey = JSON.stringify([key, requestId]);
    const current = find(initial.anchoredThreads, threadId, '线程');
    if (current.archived) throw new MindMapError(409, '该线程已归档');
    if (sessions && !current.harnessSessionId) {
      const anchor = { ...current, quoteId: current.quote?.id };
      const binding = await store.openThread(initial.vaultId, revision, anchor, thread => sessions.create(sessionId, thread));
      if (binding.result.id !== threadId) throw new MindMapError(409, '该线程已归档');
      revision = binding.revision;
    }
    let replayed = false;
    const reserved = await store.transact(initial.vaultId, revision, doc => {
      const thread = find(doc.anchoredThreads, threadId, '线程');
      if (thread.archived) throw new MindMapError(409, '该线程已归档');
      thread.messages.push({
        ...message('user', input.text), requestId, delivery: 'pending', ...(sessions ? { harness: true } : {}),
      });
      thread.updatedAt = now();
      return thread;
    }, { replay: doc => {
      const thread = find(doc.anchoredThreads, threadId, '线程');
      const previous = userRequest(thread, requestId);
      if (!previous) return undefined;
      if (previous.text !== input.text) throw new MindMapError(409, '重试内容与原请求不同');
      replayed = true;
      return thread;
    } });
    if (userRequest(reserved.result, requestId).delivery === 'sent') return reserved;
    let entry = this.#requests.get(requestKey);
    if (entry?.failed && userRequest(reserved.result, requestId).delivery === 'failed') {
      await entry.promise.catch(() => {});
      if (this.#requests.get(requestKey) === entry) this.#requests.delete(requestKey);
      return this.send({ ...context, body: { ...body, requestId } });
    }
    if (!entry) {
      entry = { failed: false };
      const publish = async (reply, error) => store.transact(initial.vaultId, undefined, doc => {
        const thread = find(doc.anchoredThreads, threadId, '线程');
        const user = userRequest(thread, requestId);
        user.delivery = error ? 'failed' : 'sent';
        if (!error) {
          const assistant = { ...message('assistant', reply), requestId, ...(sessions ? { harness: true } : { mock: true }) };
          thread.messages.splice(thread.messages.indexOf(user) + 1, 0, assistant);
        }
        thread.updatedAt = now();
        return thread;
      });
      const work = async () => {
        let reply;
        try {
          reply = sessions ? await sessions.reply(reserved.result, input.text, undefined, { requestId, retry: replayed })
            : await buildMockReply(initial, reserved.result, input.text);
        } catch (error) {
          entry.failed = true;
          await publish(null, error);
          throw error;
        }
        return publish(reply, null);
      };
      entry.promise = (this.#tails.get(key) ?? Promise.resolve()).then(work);
      this.#requests.set(requestKey, entry);
      const tail = entry.promise.then(() => {}, () => {});
      this.#tails.set(key, tail);
      void tail.then(() => {
        if (this.#requests.get(requestKey) === entry) this.#requests.delete(requestKey);
        if (this.#tails.get(key) === tail) this.#tails.delete(key);
      });
    }
    return input.background ? reserved : entry.promise;
  }

  async status({ store, vaultId, params: [threadId, requestId] }) {
    const doc = await store.read(vaultId);
    const thread = find(doc.anchoredThreads, threadId, '线程');
    const user = userRequest(thread, requestId);
    if (!user) throw new MindMapError(404, '追问请求不存在');
    const key = JSON.stringify([store.directory, doc.vaultId, threadId]);
    return { thread, revision: doc.revision, delivery: user.delivery, running: this.#requests.has(JSON.stringify([key, requestId])) };
  }
}
