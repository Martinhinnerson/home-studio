// The description travels with the edit in either direction.
interface Step<T> { text: string; change?: T }

export class History<T = unknown> {
  private undoStack: Step<T>[] = [];
  private redoStack: Step<T>[] = [];
  constructor(private limit = 200) {}

  push(before: string, change?: T): void {
    if (this.undoStack.at(-1)?.text === before) return;
    this.undoStack.push({ text: before, change });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /** The version the next undo goes back to. */
  get top(): string | undefined { return this.undoStack.at(-1)?.text; }
  /** Forget the newest step without keeping it for redo: a gesture that was taken back. */
  drop(): void { this.undoStack.pop(); }

  get changes() { return this.undoStack.map(step => step.change).reverse(); }

  undo(current: string, count = 1): string | null {
    if (!Number.isInteger(count) || count < 1 || count > this.undoStack.length) return null;
    while (count--) {
      const { text, change } = this.undoStack.pop()!;
      this.redoStack.push({ text: current, change });
      current = text;
    }
    return current;
  }

  redo(current: string): string | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push({ text: current, change: next.change });
    return next.text;
  }

  /** Rewrite every kept version: the house's file references moved (#398). */
  map(fn: (text: string) => string): void {
    for (const step of [...this.undoStack, ...this.redoStack]) step.text = fn(step.text);
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
}
