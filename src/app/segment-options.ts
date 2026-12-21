/** Keep each tool's existing change handler and native mobile control. */
export function segmentOptions(opts: HTMLElement) {
  const input = opts.querySelector<HTMLInputElement | HTMLSelectElement>('#wall-outer,#op-kind,#room-mode');
  if (!input) return;
  const native = input.closest('label') ?? input;
  const choices = input instanceof HTMLInputElement ? [['inner','Inner'],['outer','Outer']] :
    Array.from(input.options, o => [o.value, o.value === 'detect' ? 'Enclosure' : o.value === 'open' ? 'Opening' : o.value[0].toUpperCase()+o.value.slice(1)]);
  const group = document.createElement('div');
  group.className = 'seg';
  group.setAttribute('role','group');
  group.setAttribute('aria-label', input.id === 'wall-outer' ? 'Wall type' : input.id === 'op-kind' ? 'Opening type' : 'Room tool');
  const buttons = choices.map(([value,label]) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.value = value;
    if (value === 'detect') b.title = 'Click inside walls or drag a rectangle';
    b.onclick = () => {
      if (input instanceof HTMLInputElement) input.checked = value === 'outer';
      else input.value = value;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    group.append(b);
    return b;
  });
  const sync = () => {
    const active = input instanceof HTMLInputElement ? (input.checked ? 'outer' : 'inner') : input.value;
    for (const b of buttons) {
      b.setAttribute('aria-pressed',String(b.value === active));
      b.classList.toggle('on',b.value === active);
    }
  };
  sync();
  input.addEventListener('change',sync);
  native.classList.add('native-option');
  native.before(group);
}
