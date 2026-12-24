// Re-runs the failed jobs of a CI run once, when every one of them failed while preparing the
// runner. A failed check of any kind re-runs nothing. Run by .github/workflows/ci-rerun.yml.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Step names in ci.yml that only prepare the runner. rerun.test.ts keeps them in step with it. */
export const SETUP_STEPS = [
  'Set up job',
  'Check out',
  'Install pnpm',
  'Install Node',
  'Install dependencies',
  'Install the browsers',
  'Start the local Supabase',
  'Start the local database',
];

/** Only mirrors the e2e parts, so it says nothing of its own. */
export const MIRROR_JOB = 'End-to-end tests';

const BROKEN = ['failure', 'cancelled', 'timed_out'];

export type Run = {
  id: number;
  conclusion: string | null;
  run_attempt: number;
  event: string;
  head_branch: string;
  head_sha: string;
  head_repository: { full_name: string };
};

export type Job = {
  name: string;
  conclusion: string | null;
  steps?: { name: string; conclusion: string | null }[];
};

export function decide(run: Run, jobs: Job[], repository: string, branchHead: string | null) {
  const no = (reason: string) => ({ rerun: false, reason });
  if (run.conclusion !== 'failure') return no(`the run ended as ${run.conclusion}`);
  if (run.run_attempt !== 1) return no('it already ran a second time');
  if (run.event !== 'push' || run.head_repository.full_name !== repository) {
    return no('not a push of this repository');
  }
  // Running an older commit again would cancel the newer run of a branch, and on main it could
  // replace a queued one.
  if (branchHead !== run.head_sha) return no('the branch has moved on');

  const failed = jobs.filter(
    (job) => job.name !== MIRROR_JOB && BROKEN.includes(job.conclusion ?? ''),
  );
  if (failed.length === 0) return no('no failed job to judge');
  const why: string[] = [];
  for (const job of failed) {
    const steps = (job.steps ?? []).filter((step) => BROKEN.includes(step.conclusion ?? ''));
    if (steps.length === 0) return no(`${job.name}: no failed step to judge`);
    const check = steps.find((step) => !SETUP_STEPS.includes(step.name));
    if (check) return no(`${job.name} failed in "${check.name}", which is not setup`);
    why.push(`${job.name}: ${steps.map((step) => step.name).join(', ')}`);
  }
  return { rerun: true, reason: why.join('; ') };
}

async function main() {
  const env = (name: string) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is missing`);
    return value;
  };
  // Read from the event file: nothing from the triggering run ever reaches a shell.
  const { workflow_run: run } = JSON.parse(readFileSync(env('GITHUB_EVENT_PATH'), 'utf8')) as {
    workflow_run: Run;
  };
  const repository = env('GITHUB_REPOSITORY');
  const api = (path: string, method = 'GET') =>
    fetch(`${env('GITHUB_API_URL')}/repos/${repository}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${env('GH_TOKEN')}`,
        accept: 'application/vnd.github+json',
      },
    });
  const read = async <T>(path: string) => {
    const answer = await api(path);
    if (!answer.ok) throw new Error(`GET ${path}: ${answer.status}`);
    return (await answer.json()) as T;
  };

  const list = await read<{ total_count: number; jobs: Job[] }>(
    `actions/runs/${run.id}/jobs?per_page=100`,
  );
  if (list.total_count > list.jobs.length) throw new Error('Too many jobs to judge them all');
  const branch = run.head_branch.split('/').map(encodeURIComponent).join('/');
  // A deleted branch answers 404, which throws: nothing is re-run.
  const head = await read<{ object: { sha: string } }>(`git/ref/heads/${branch}`);
  const { rerun, reason } = decide(run, list.jobs, repository, head.object.sha);

  if (rerun) {
    const answer = await api(`actions/runs/${run.id}/rerun-failed-jobs`, 'POST');
    if (!answer.ok) throw new Error(`Re-run refused: ${answer.status} ${await answer.text()}`);
  }
  const line = `${rerun ? 'Re-running the failed jobs of' : 'Nothing re-run for'} run ${run.id}: ${reason}.`;
  process.stdout.write(`${line}\n`);
  appendFileSync(env('GITHUB_STEP_SUMMARY'), `${line}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
