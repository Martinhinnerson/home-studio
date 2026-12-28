// The parts of auto-save.ts about changes made outside the editor, as a suite of their own so that both run side by side.
process.argv[2] = 'outside';
await import('./auto-save.ts');
export {};
