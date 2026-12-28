// The Lens row of the Show list (#832): the slider, its words and the way back to normal. The same row stands in Live's
// panel, and in the bar while walking, where it is the walk's lens (show-list.ts lends it out).
import { t } from './i18n.ts';
import { LENS_KEY, lensChoice, LENSES, lensesFrom, lensWord, type LensKind } from './lens-logic.ts';
import type { LensChoice } from '../viewer/contract.ts';
import type { Viewport } from './viewport.ts';

export class Lens {
  private own = lensesFrom(null);
  private readonly slider = document.querySelector<HTMLInputElement>('#lens')!;
  private readonly normal = document.querySelector<HTMLButtonElement>('#lens-normal')!;
  private readonly says = document.querySelector<HTMLElement>('#lens-says')!;

  /** `where`: what the view is now. `live`: Live's viewer takes the change. */
  constructor(private readonly vp: Viewport, private readonly where: () => 'edit' | 'live' | 'walk', private readonly live: (l: LensChoice) => void) {
    try { this.own = lensesFrom(localStorage.getItem(LENS_KEY)); } catch { /* storage unavailable */ }
    vp.lens = this.own.orbit;
    this.slider.oninput = () => this.set(Number(this.slider.value));
    // while walking the arrow keys walk again once the pointer lets go of the slider
    for (const e of ['pointerup', 'pointercancel']) this.slider.addEventListener(e, () => { if (this.where() === 'walk') this.slider.blur(); });
    this.normal.onclick = () => {
      this.set(LENSES[this.kind].normal);
      if (this.where() === 'walk') this.normal.blur(); else this.slider.focus({ preventScroll: true });
    };
    this.draw();
  }

  private get kind(): LensKind { return this.where() === 'walk' ? 'walk' : 'orbit'; }
  /** What the picture has now: in 3D a saved view may have brought its own. */
  private get now(): number {
    return this.where() === 'edit' && this.vp.mode !== 'plan' ? this.vp.persp.fov : this.own[this.kind];
  }
  choice(): LensChoice { return lensChoice(this.own); }

  set(deg: number): void {
    const kind = this.kind;
    this.own[kind] = lensesFrom(JSON.stringify({ [kind]: deg }))[kind];
    try { localStorage.setItem(LENS_KEY, JSON.stringify(this.own)); } catch { /* storage unavailable */ }
    if (kind === 'orbit') this.vp.setLens(this.own.orbit);
    this.live(this.choice());
    this.draw();
  }

  draw(): void {
    const kind = this.kind, { min, normal, max } = LENSES[kind], deg = Math.round(this.now), word = t(lensWord(kind, deg));
    this.slider.min = String(min);
    this.slider.max = String(max);
    this.slider.value = String(deg);
    this.says.textContent = `${word} · ${deg}°`;
    this.slider.setAttribute('aria-valuetext', `${word}, ${deg}°`);
    this.normal.hidden = deg === normal;
  }
}
