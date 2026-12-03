export class History {
  past = [];
  future = [];

  record(previous, next) {
    this.past.push({ previous, next });
    if (this.past.length > 60) this.past.shift();
    this.future = [];
  }

  undo() {
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push(entry);
    return structuredClone(entry.previous);
  }

  redo() {
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push(entry);
    return structuredClone(entry.next);
  }
}
