// The description travels with the edit in either direction.
export interface Step<T> { text: string; change?: T; /** when the edit was made (ms) */ at: number }

export class History<T = unknown> {
  private undoStack: Step<T>[] = [];
  private redoStack: Step<T>[] = [];
  constructor(readonly limit = 200) {}

  push(before: string, change?: T): void {
    if (this.undoStack.at(-1)?.text === before) return;
    this.undoStack.push({ text: before, change, at: Date.now() });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /** The version the next undo goes back to. */
  get top(): string | undefined { return this.undoStack.at(-1)?.text; }
  /** Forget the newest step without keeping it for redo: a gesture that was taken back. */
  drop(): void { this.undoStack.pop(); }

  get changes() { return this.undoStack.map(step => step.change).reverse(); }

  /** The steps for the history list (#583), read only: `done` oldest first, each holding the text before its edit;
   *  `undone` the next to be redone first, each holding the text after its edit. */
  get steps(): { done: readonly Readonly<Step<T>>[]; undone: readonly Readonly<Step<T>>[] } {
    return { done: this.undoStack, undone: [...this.redoStack].reverse() };
  }

  undo(current: string, count = 1): string | null {
    if (!Number.isInteger(count) || count < 1 || count > this.undoStack.length) return null;
    while (count--) {
      const { text, change, at } = this.undoStack.pop()!;
      this.redoStack.push({ text: current, change, at });
      current = text;
    }
    return current;
  }

  redo(current: string, count = 1): string | null {
    if (!Number.isInteger(count) || count < 1 || count > this.redoStack.length) return null;
    while (count--) {
      const { text, change, at } = this.redoStack.pop()!;
      this.undoStack.push({ text: current, change, at });
      current = text;
    }
    return current;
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
