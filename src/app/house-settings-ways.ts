// The ways in and out of the House settings window (#868), for the code that is in it, leads to it or needs the drawing
// under it. Apart from the window itself (house-settings.ts), which imports the sections that use these.

export interface Ways {
  /** Open the window, at one of its sections (an id of SECTIONS, command-panels.ts), or at one field in it
   *  (a selector). False: the house has nothing to show there. */
  open(section?: string, field?: string): boolean;
  /** Close it for something in the drawing, which takes the keyboard. */
  leave(): void;
  /** Close it while a point is picked; what is returned opens it again as it was. */
  hold(): () => void;
  /** Close it and go to the whole plot, then run. */
  plot(run: () => void): void;
}

let ways: Ways | null = null;
export const setHouseSettingsWays = (w: Ways): void => { ways = w; };

export const openHouseSettings = (section?: string, field?: string): boolean => ways?.open(section, field) ?? false;
export const leaveHouseSettings = (): void => ways?.leave();
export const holdHouseSettings = (): (() => void) => ways?.hold() ?? (() => {});
export const onThePlot = (run: () => void): void => (ways ? ways.plot(run) : run());
