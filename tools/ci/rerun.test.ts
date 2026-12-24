import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { decide, MIRROR_JOB, SETUP_STEPS, type Job, type Run } from './rerun.ts';

const run: Run = {
  id: 1,
  conclusion: 'failure',
  run_attempt: 1,
  event: 'push',
  head_branch: 'claude/x',
  head_sha: 'abc',
  head_repository: { full_name: 'owner/repo' },
};

const job = (name: string, ...steps: [string, string][]): Job => ({
  name,
  conclusion: steps.some(([, conclusion]) => conclusion === 'cancelled') ? 'cancelled' : 'failure',
  steps: steps.map(([step, conclusion]) => ({ name: step, conclusion })),
});
const setup = job('End-to-end tests (1/4)', ['Install the browsers', 'failure']);
const test = job('End-to-end tests (2/4)', ['Run pnpm e2e --shard=2/4', 'failure']);
const mirror = job(MIRROR_JOB, ['Run test', 'failure']);

const rerun = (jobs: Job[], change: Partial<Run> = {}, head: string | null = 'abc') =>
  decide({ ...run, ...change }, jobs, 'owner/repo', head).rerun;

describe('decide', () => {
  it('re-runs a setup failure, whatever the mirror job says', () => {
    expect(rerun([setup, mirror])).toBe(true);
  });

  it('counts a job cancelled or timed out inside a setup step', () => {
    expect(rerun([job('Database tests', ['Start the local database', 'cancelled'])])).toBe(true);
    expect(rerun([job('Database tests', ['Start the local database', 'timed_out'])])).toBe(true);
  });

  it.each([
    ['a failed test', [test, mirror]],
    ['a failed test beside a setup failure', [setup, test]],
    ['a job cancelled inside a test step', [job('x', ['Run pnpm check', 'cancelled'])]],
    ['setup and then a check in one job', [job('x', ['Check out', 'failure'], ['y', 'failure'])]],
    ['a job with no failed step', [{ name: 'x', conclusion: 'failure', steps: [] }]],
    ['the mirror job alone', [mirror]],
  ])('re-runs nothing after %s', (_, jobs) => {
    expect(rerun(jobs)).toBe(false);
  });

  it('re-runs nothing a second time, for another repository, or for a moved branch', () => {
    expect(rerun([setup], { run_attempt: 2 })).toBe(false);
    expect(rerun([setup], { conclusion: 'cancelled' })).toBe(false);
    expect(rerun([setup], { event: 'schedule' })).toBe(false);
    expect(rerun([setup], { head_repository: { full_name: 'fork/repo' } })).toBe(false);
    expect(rerun([setup], {}, 'def')).toBe(false);
  });
});

describe('ci.yml', () => {
  const read = (path: string) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const ci = read('.github/workflows/ci.yml');
  const steps = ci.replace(/^\s*#.*\n/gm, '').split(/^ {6}- /m);

  // What each setup step does. A renamed, unnamed or borrowed name fails here instead of
  // silently switching the re-run off, or letting it cover a check.
  const does: Record<string, RegExp> = {
    'Check out': /uses: actions\/checkout@/,
    'Install pnpm': /uses: pnpm\/action-setup@/,
    'Install Node': /uses: actions\/setup-node@/,
    'Install dependencies': /run: pnpm install --frozen-lockfile/,
    'Install the browsers': /playwright install/,
    'Start the local Supabase': /supabase start -x/,
    'Start the local database': /supabase db start/,
  };

  it('has a signature for every setup step it names', () => {
    expect(Object.keys(does)).toEqual(SETUP_STEPS.filter((name) => name !== 'Set up job'));
  });

  it.each(Object.entries(does))('names every "%s" step so, and only those', (name, signature) => {
    const named = steps.filter((step) => step.startsWith(`name: ${name}\n`));
    expect(named.length).toBeGreaterThan(0);
    expect(named).toEqual(steps.filter((step) => signature.test(step)));
  });

  it('keeps the names the re-run depends on', () => {
    expect(ci).toMatch(/^name: CI$/m);
    expect(ci).toContain(`    name: ${MIRROR_JOB}\n`);
    expect(read('.github/workflows/ci-rerun.yml')).toContain('workflows: [CI]');
  });
});
