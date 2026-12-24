// A small text input beside the pointer for typed values while drawing (G07, W04). Typing a digit
// opens it with that digit; Enter hands the text to the tool, Escape closes it. While it has focus the
// editor's shortcuts stay quiet (main.ts skips keys typed into inputs).

import { plainRefusal } from './refusals.ts';

export interface FloatInputHandlers {
  /** Every change of the text. */
  input(text: string): void;
  /** Enter. Return true when the value was used: the input stays open, cleared, for the next one.
   *  False keeps the text (the tool shows why with error()). The tool may close() it itself. */
  enter(text: string): boolean;
  /** Escape, or the input lost focus. */
  close(): void;
}

export class FloatInput {
  readonly wrap: HTMLDivElement;
  readonly el: HTMLInputElement;
  private msg: HTMLDivElement;
  private closing = false;

  constructor(private host: HTMLElement, placeholder: string, private on: FloatInputHandlers, name = 'tool-input') {
    this.wrap = document.createElement('div');
    this.wrap.className = 'tool-input';
    this.wrap.style.cssText = 'position:absolute;left:0;top:0;z-index:5;display:none;font-size:12px';
    this.el = document.createElement('input');
    this.el.id = name;
    this.el.type = 'text';
    this.el.autocomplete = 'off';
    this.el.spellcheck = false;
    this.el.placeholder = placeholder;
    this.el.setAttribute('aria-label', placeholder);
    this.el.style.cssText = 'width:150px;font:inherit;padding:2px 5px;border:1px solid #1769e0;border-radius:4px;background:#fff;color:#1d2329;box-shadow:0 1px 4px #0003';
    this.msg = document.createElement('div');
    this.msg.style.cssText = 'margin-top:2px;padding:1px 5px;border-radius:3px;color:#fff;background:#c62828;display:none;max-width:260px;white-space:normal';
    this.wrap.append(this.el, this.msg);
    host.appendChild(this.wrap);
    this.el.addEventListener('input', () => this.on.input(this.el.value));
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        if (this.on.enter(this.el.value) && this.isOpen) { this.el.value = ''; this.error(null); this.on.input(''); }
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        this.close();
      }
    });
    this.el.addEventListener('blur', () => { if (this.isOpen) this.close(); });
  }

  get isOpen(): boolean { return this.wrap.style.display !== 'none'; }
  get value(): string { return this.isOpen ? this.el.value : ''; }

  open(seed: string, at?: { clientX: number; clientY: number } | null): void {
    this.wrap.style.display = 'block';
    if (at) this.moveTo(at);
    this.el.value = seed;
    this.el.focus();
    this.el.setSelectionRange(seed.length, seed.length);
    this.on.input(this.el.value);
  }

  close(): void {
    if (!this.isOpen || this.closing) return;
    this.closing = true;
    this.wrap.style.display = 'none';
    this.el.value = '';
    this.error(null);
    this.el.blur();
    this.closing = false;
    this.on.close();
  }

  /** Follow the pointer (client coordinates). */
  moveTo(at: { clientX: number; clientY: number }): void {
    const r = this.host.getBoundingClientRect();
    const x = Math.min(Math.max(0, at.clientX - r.left + 18), Math.max(0, r.width - 170));
    const y = Math.min(Math.max(0, at.clientY - r.top - 34), Math.max(0, r.height - 50));
    this.wrap.style.transform = `translate(${x}px, ${y}px)`;
  }

  error(text: string | null): void {
    this.msg.textContent = text ? plainRefusal(text) : '';
    this.msg.style.display = text ? 'block' : 'none';
    this.el.style.borderColor = text ? '#c62828' : '#1769e0';
  }

  dispose(): void { this.wrap.remove(); }
}
