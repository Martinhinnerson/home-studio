import { lengthInput } from './length-input.ts';
import { r3, type P } from './snap.ts';
import { t } from './i18n.ts';

const MAX_COPIES = 50;

export function openRepeat(
  origin: P,
  preview: (positions: P[]) => void,
  apply: (positions: P[]) => boolean,
): () => void {
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog';
  dialog.style.margin = 'auto 24px 24px auto';
  dialog.setAttribute('aria-labelledby', 'repeat-title');
  dialog.innerHTML = `
    <form novalidate>
      <h3 id="repeat-title">${t('Repeat in row')}</h3>
      <label>${t('Axis')}
        <select name="axis">
          <option value="x+">+X</option><option value="x-">−X</option>
          <option value="y+">+Y</option><option value="y-">−Y</option>
        </select>
      </label>
      <label>${t('Centre spacing')} <input name="spacing" type="text" value="60 cm" autofocus></label>
      <label>${t('Additional copies')} <input name="count" type="number" min="1" max="${MAX_COPIES}" value="3"></label>
      <p class="sub">${t('Copies omit Home Assistant bindings.')}</p>
      <div role="alert"></div>
      <div class="actions">
        <button type="button">${t('Cancel')}</button>
        <button type="submit">${t('Create copies')}</button>
      </div>
    </form>`;

  const form = dialog.querySelector('form')!;
  const spacing = form.querySelector<HTMLInputElement>('[name=spacing]')!;
  const count = form.querySelector<HTMLInputElement>('[name=count]')!;
  const axis = form.querySelector<HTMLSelectElement>('[name=axis]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const alert = form.querySelector<HTMLElement>('[role=alert]')!;
  const close = () => {
    if (!dialog.open) return;
    dialog.close();
    preview([]);
    dialog.remove();
  };

  let positions: P[] = [];
  const update = () => {
    const length = lengthInput(spacing.value, { min: 0.001 });
    const copies = count.valueAsNumber;
    const validCount = Number.isInteger(copies) && copies >= 1 && copies <= MAX_COPIES;
    alert.textContent = !length.ok ? length.message : validCount ? '' : t('Enter 1 to {max} additional copies.', { max: MAX_COPIES });
    positions = [];
    if (length.ok && validCount) {
      const alongX = axis.value.startsWith('x');
      const step = length.metres * (axis.value.endsWith('-') ? -1 : 1);
      positions = Array.from({ length: copies }, (_, i): P => {
        const offset = step * (i + 1);
        return [r3(origin[0] + (alongX ? offset : 0)), r3(origin[1] + (alongX ? 0 : offset))];
      });
    }
    submit.disabled = positions.length === 0;
    preview(positions);
  };
  form.addEventListener('input', update);
  form.onsubmit = (event) => {
    event.preventDefault();
    if (positions.length && apply(positions)) close();
  };
  form.querySelector<HTMLButtonElement>('[type=button]')!.onclick = close;
  dialog.oncancel = (event) => { event.preventDefault(); close(); };
  dialog.onkeydown = (event) => event.stopPropagation();
  document.body.append(dialog);
  dialog.showModal();
  update();
  return close;
}
