// Answers the editor's own question dialogs (src/app/ask-dialog.ts, #549 #592) the way a page.on('dialog') handler
// answered the browser's confirm(): `ask.answer` is true to press the main button, false to press Cancel; `ask.asked`
// collects each question (its title, then its text after a blank line, as the old message read). `ask.text` is what
// a question with a field gets typed into it (null: Cancel). Works across page loads.
import type { Page } from 'playwright-core';

export type Ask = { answer: boolean; text: string | null; /** what is clicked in the question first: a choice in it */ pick?: string; asked: string[]; last: () => string;
  /** Waits until `n` questions have been asked and answered (the dialog is gone). */ until: (n: number) => Promise<void> };

export async function answerAsks(page: Page, answer = true): Promise<Ask> {
  const ask: Ask = { answer, text: null, asked: [], last: () => ask.asked.at(-1) ?? '',
    until: async (n) => {
      for (let i = 0; i < 300 && ask.asked.length < n; i++) await new Promise((r) => setTimeout(r, 20));
      await page.waitForFunction(() => !document.querySelector('dialog[data-ask-dialog]'));
    } };
  await page.exposeFunction('__askAnswer', () => ({ answer: ask.answer, text: ask.text, pick: ask.pick }));
  await page.exposeFunction('__askLog', (m: string) => { ask.asked.push(m); });
  const install = () => {
    const w = window as any;
    if (w.__askWatching) return;
    w.__askWatching = true;
    const handle = async (d: HTMLElement) => {
      if (d.matches('[data-file-problem]')) return;       // a notice asks nothing: the test reads it and closes it (#703)
      const input = d.querySelector<HTMLInputElement>('[data-ask-input]');
      const message = [d.querySelector('h3')?.textContent, d.querySelector('p')?.textContent].filter(Boolean).join('\n\n');
      const a = await w.__askAnswer();
      w.__askLog(message);
      if (input && a.text !== null) input.value = a.text;
      if (a.pick) d.querySelector<HTMLElement>(a.pick)?.click();
      d.querySelector<HTMLButtonElement>(`[data-ask=${a.answer && (!input || a.text !== null || input.value) ? 'ok' : 'cancel'}]`)!.click();
    };
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.matches('dialog[data-ask-dialog]')) void handle(n);
    }).observe(document, { childList: true, subtree: true });
  };
  await page.addInitScript(install);
  await page.evaluate(install).catch(() => {});
  return ask;
}
