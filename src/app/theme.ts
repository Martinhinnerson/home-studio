// Light or dark (#207): follows the system, or the choice in the Settings menu, kept in this browser.
// theme.css holds the colours; the plan drawing and the 3D view stay light in both, unless the dark drawing area
// is chosen (canvas-theme.ts, #582).

export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_KEY = 'home-studio:theme';

export const themeChoice = (stored: unknown): ThemeChoice => (stored === 'light' || stored === 'dark' ? stored : 'system');
export const resolveTheme = (choice: ThemeChoice, systemDark: boolean): 'light' | 'dark' =>
  choice === 'system' ? (systemDark ? 'dark' : 'light') : choice;

function init(): void {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let choice: ThemeChoice = 'system';
  try { choice = themeChoice(localStorage.getItem(THEME_KEY)); } catch { /* storage unavailable */ }
  const apply = () => {
    const theme = document.documentElement.dataset.theme = resolveTheme(choice, system.matches);
    // what a phone paints behind its status bar (the published site's metas, tools/site.ts): the top bar's colour (#991)
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')) meta.content = theme === 'dark' ? '#1b201d' : '#fdfcf9';
  };
  apply();
  system.addEventListener('change', apply);
  const select = document.querySelector<HTMLSelectElement>('#theme-choice');
  if (!select) return;
  select.value = choice;
  select.onchange = () => {
    choice = themeChoice(select.value);
    try {
      if (choice === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, choice);
    } catch { /* storage unavailable */ }
    apply();
  };
}

if (typeof document !== 'undefined') init();
