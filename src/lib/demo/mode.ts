/** Public demo: every visitor gets a private, prefilled area without a database. Off unless DEMO_MODE=1. */
export function isDemo(): boolean {
  return process.env.DEMO_MODE === '1';
}

export function demoImprint(): string | null {
  return process.env.DEMO_IMPRINT_URL || null;
}
