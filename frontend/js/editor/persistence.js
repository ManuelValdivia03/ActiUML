import { api, diagramPath } from '../client.js';
import { deleteDraft, saveDraft } from '../drafts.js';

function sameContent(a, b) {
  function ordered(value) {
    if (Array.isArray(value)) return value.map(ordered);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
    }
    return value;
  }
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
}

export class Persistence {
  revision = 0;
  savedRevision = 0;
  blocked = false;
  backupTask = Promise.resolve();
  writerId = crypto.randomUUID();

  constructor({ user, diagram, getContent, showState }) {
    this.user = user;
    this.diagram = diagram;
    this.getContent = getContent;
    this.showState = showState;
    this.path = diagramPath(diagram.id);
    this.identity = { userId: user.id, diagramId: diagram.id, writerId: this.writerId };
  }

  get dirty() { return this.revision !== this.savedRevision; }

  async restore(drafts) {
    let chosen;
    for (const draft of drafts.sort((a, b) => b.savedAt - a.savedAt)) {
      if (sameContent(draft.content, this.diagram.content)) {
        await deleteDraft(draft).catch(() => {});
        continue;
      }
      chosen ??= draft;
    }
    if (!chosen) return null;
    this.revision++;
    this.recovered = chosen;
    this.version = chosen.version;
    if (chosen.version !== this.diagram.version) {
      this.blocked = true;
      this.showState('conflict', 'Se recuperó un borrador local de una versión anterior.');
    } else {
      this.showState('pending', 'Se recuperaron los cambios del borrador local.');
      this.schedule();
    }
    return chosen.content;
  }

  get version() { return this.baseVersion ?? this.diagram.version; }
  set version(value) { this.baseVersion = value; }

  backup(action) {
    const task = this.backupTask.then(action);
    this.backupTask = task.catch(() => {});
    return task.catch(() => {
      this.showState('backup', 'IndexedDB no está disponible. Conserva el editor abierto hasta guardar.');
    });
  }

  persistDraft(content = this.getContent()) {
    const draft = { ...this.identity, version: this.version, content: structuredClone(content), savedAt: Date.now() };
    return this.backup(() => saveDraft(draft));
  }

  change() {
    this.revision++;
    this.persistDraft();
    if (!this.blocked) this.showState(navigator.onLine ? 'pending' : 'offline');
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    if (!this.blocked) this.timer = setTimeout(() => this.flush(), 2000);
  }

  async flush() {
    clearTimeout(this.timer);
    if (this.inFlight) {
      this.queued = true;
      return this.inFlight;
    }
    if (!this.dirty || this.blocked) return;
    if (!navigator.onLine) {
      this.showState('offline');
      return;
    }
    const revision = this.revision;
    const content = structuredClone(this.getContent());
    this.showState('saving');
    this.inFlight = this.sync(revision, content);
    try {
      await this.inFlight;
    } finally {
      this.inFlight = null;
      if (this.queued) {
        this.queued = false;
        if (this.dirty && !this.blocked) this.schedule();
      }
    }
  }

  async synced(revision, version) {
    this.version = version;
    this.savedRevision = revision;
    await this.clearRecovered();
    if (this.dirty) {
      await this.persistDraft();
      this.showState('pending');
      this.schedule();
    } else {
      await this.clearCurrent();
      if (!this.dirty) this.showState('saved');
    }
  }

  async sync(revision, content) {
    try {
      const { version } = await api(this.path, {
        method: 'PATCH', body: { version: this.version, content }, userId: this.user.id
      });
      await this.synced(revision, version);
    } catch (error) {
      if (error.status === 409) {
        const remote = await api(this.path, { userId: this.user.id }).catch(() => null);
        if (remote && sameContent(remote.content, content)) {
          await this.synced(revision, remote.version);
          return;
        }
        this.blocked = true;
        this.showState('conflict', error.message);
      } else if (error.status === 0) {
        this.showState('offline');
      } else {
        this.showState('error', error.message);
      }
    }
  }

  async reconnect() {
    if (!this.dirty || this.blocked) return;
    try {
      const { user } = await api('/auth/me');
      if (String(user.id) !== String(this.user.id)) {
        this.showState('error', 'La cuenta activa cambió. El borrador sigue asociado a tu cuenta original.');
        return;
      }
      await this.flush();
    } catch (error) {
      this.showState(error.status === 0 ? 'offline' : 'error', error.message);
    }
  }

  async clearRecovered() {
    if (!this.recovered) return;
    const recovered = this.recovered;
    this.recovered = null;
    await this.backup(() => deleteDraft(recovered));
  }

  clearCurrent() {
    return this.backup(() => deleteDraft(this.identity));
  }

  async clear() {
    clearTimeout(this.timer);
    this.savedRevision = this.revision;
    await this.clearRecovered();
    await this.clearCurrent();
  }
}
