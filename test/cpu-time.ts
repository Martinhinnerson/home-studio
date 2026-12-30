// The processor time this process has used, in ms: for tests that hold an algorithm to a time. Unlike the clock it does
// not grow while other programs have the processors, so a loaded machine (a landing, other agents) does not fail them;
// code that became slow uses more of it wherever it runs (#943). Like performance.now(): take the difference.
export function cpuNow(): number {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
}
