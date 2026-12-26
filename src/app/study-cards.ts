// The result cards of three studies (#756) that had none of their own: the sun's hours by window (the same list as in
// Realistic and Render), sound (the figures of the Audio layer and a speaker's Properties) and sections. View only.
import { AUDIO_ASSUMPTIONS } from '../core/audio.ts';
import { showLength } from '../core/display-units.ts';
import type { DayStudy } from '../core/sun-study.ts';
import type { House } from '../core/spec.ts';
import { audioOf } from './audio-overlay.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { planWords } from './panel-audio.ts';
import { pickWindow } from './realistic-sun.ts';
import { sunKey } from './realistic-light.ts';
import { sunPlace, shadeNote, windowList, windowStudy } from './render-sun.ts';
import { openFrontView, openSectionView } from './section-view.ts';
import { inBrackets } from './shortcuts.ts';
import { said } from './study-words.ts';
import { button, el, houseNumber, StudyView, table } from './study-view.ts';

/** Whether the file says where the house is. */
export const located = (house: House | null): boolean => house?.site.latitude != null && house.site.longitude != null;

/** The date the Realistic view shows, so that both speak of the same day. */
export interface SunDate { get: () => string; set: (date: string) => void }

export class SunStudy extends StudyView {
  private last: { key: string; study: DayStudy | null } | null = null;
  constructor(ed: Editor, private date: SunDate, private place: () => void) { super(ed, 'sun', t('Direct sun by window')); }

  private floor(house: House): string { const { vp } = this.ed; return vp.site || vp.roof ? 'all' : house.floors[vp.floor]?.id ?? 'all'; }
  protected key(house: House): string { return `${houseNumber(house)}/${this.date.get()}/${this.floor(house)}`; }
  protected draw(house: House): void {
    if (!located(house)) {
      this.fill([el('p', t('The house has no place on the map, so the way of the sun is not known. Give its latitude and longitude under Place on map in the House tab.')),
        button(t('Place on map'), this.place)], []);
      return;
    }
    const day = this.date.get(), at = sunPlace(house.site), key = sunKey(house, day, at);
    if (this.last?.key !== key) this.last = { key, study: windowStudy(house, day, at) };
    const label = el('label', t('Date') + ' ', 'study-field'), input = el('input');
    input.type = 'date';
    input.value = day;
    input.onchange = () => { if (input.value) { this.date.set(input.value); this.update(); } };
    label.append(input);
    const list = el('div', '', 'sun-windows'), { study } = this.last;
    if (study) list.append(...windowList(house, study, this.floor(house), this.ed.alternative ? undefined : (w) => pickWindow(this.ed, house, w)));
    const day2 = !study ? '' : study.state === 'polar-night' ? t('The sun does not rise.') : study.state === 'midnight-sun' ? t('The sun does not set.')
      : t('Sunrise {n} · Sunset {n2}', { n: study.sunrise ?? '–', n2: study.sunset ?? '–' });
    this.fill([label, el('p', day2, 'muted'), list], [shadeNote(), t('Times in {timeZone}.', { timeZone: at.timeZone })]);
  }
}

/** Sound: its marks are the plan's Audio layer; `layer` is that switch. */
export class SoundStudy extends StudyView {
  constructor(ed: Editor, private layer: { on: () => boolean; set: (on: boolean) => void }) { super(ed, 'sound', t('Sound')); this.on = layer.on(); }
  override set(on: boolean): void { if (this.layer.on() !== on) this.layer.set(on); super.set(on); }
  /** The Layers list may have switched it. */
  protected override watching(): boolean { return true; }
  override update(): void { this.on = this.layer.on(); super.update(); }
  protected key(house: House): string {
    const { vp } = this.ed;
    return vp.mode === 'plan' && vp.drafting && !vp.site && !vp.roof && house.floors[vp.floor] ? `${houseNumber(house)}/${vp.floor}` : '';
  }
  protected draw(house: House): void {
    const floor = house.floors[this.ed.vp.floor]!, a = audioOf(floor), { name } = planWords(floor), out: Node[] = [];
    const missing = !a.speakers.length && !a.listening.length ? t('No speakers or listening places on this floor. Place them with the Devices tool{key}: Device, then Speaker or Listening place.', { key: inBrackets('tool:devices') })
      : !a.listening.length ? t('No listening place on this floor. Place one with the Devices tool{key}: Device, then Listening place.', { key: inBrackets('tool:devices') })
      : !a.speakers.length ? t('No speakers on this floor. Place one with the Devices tool{key}: Device, then Speaker.', { key: inBrackets('tool:devices') }) : '';
    if (missing) out.push(el('p', missing));
    else for (const seat of a.listening) {
      out.push(el('h5', name(seat.id)));
      if (!seat.speakers.length) { out.push(el('p', t('No speaker in the same room.'))); continue; }
      out.push(table([t('Speaker'), t('Distance'), t('Angle')], seat.speakers.map((s) => ({ data: { speaker: s.speaker },
        cells: [name(s.speaker) + (s.blocked ? ` (${t('blocked')})` : ''), showLength(s.distance), `${Math.round(Math.abs(s.angle))}°`] }))));
      for (const p of seat.pairs) out.push(el('p', t('Distances differ by {length}: {ms} ms, {db} dB', { length: showLength(p.distanceDiff), ms: p.timeOffsetMs.toFixed(1), db: p.levelDiffDb.toFixed(1) }), 'muted'));
    }
    this.fill(out, missing ? [] : AUDIO_ASSUMPTIONS.map(said));
  }
}

/** Sections and wall front views: what there is to open, and how to get more. */
export class SectionStudy extends StudyView {
  constructor(ed: Editor, private setTool: (name: string) => void) { super(ed, 'sections', t('Sections and wall front views')); }
  private wall() { const s = this.ed.selected; return s.length === 1 && s[0]!.kind === 'wall' ? s[0]! : null; }
  protected key(house: House): string {
    const { vp } = this.ed;
    if (this.ed.alternative || vp.site || vp.roof || vp.mode !== 'plan') return '';      // they open from the file's own lines and walls
    return `${houseNumber(house)}/${JSON.stringify(house.sections ?? [])}/${this.wall()?.src ?? ''}`;
  }
  protected draw(house: House): void {
    const wall = this.wall(), lines = house.sections ?? [], list = el('div', '', 'study-buttons');
    for (const s of lines) { const b = button(t('Section {name}', { name: s.name }), () => openSectionView(this.ed, s.id)); b.dataset.section = s.id; list.append(b); }
    const draw = button(t('Draw a section line'), () => this.setTool('section'));
    draw.dataset.draw = '';
    const front = wall ? button(t('Front view of the selected wall'), () => openFrontView(this.ed, wall)) : el('p', t('Select a wall on the plan to see it from the front.'));
    front.dataset.front = '';
    this.fill([el('h5', t('Sections|drawing')), ...(lines.length ? [list] : [el('p', t('No section lines yet. A section shows the house cut open along a line you draw on the plan.'))]), draw,
      el('h5', t('Wall front views')), front], []);
  }
}
