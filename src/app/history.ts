// Undo and redo: snapshots of the house file's text, one per edit.

export class History {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  constructor(private limit = 200) {}

  /** Call before an edit with the text as it was. */
  push(before: string): void {
    if (this.undoStack[this.undoStack.length - 1] === before) return;
    this.undoStack.push(before);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(current: string): string | null {
    const prev = this.undoStack.pop();
    if (prev === undefined) return null;
    this.redoStack.push(current);
    return prev;
  }

  redo(current: string): string | null {
    const next = this.redoStack.pop();
    if (next === undefined) return null;
    this.undoStack.push(current);
    return next;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
}
