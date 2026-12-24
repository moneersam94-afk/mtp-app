# How CI runs, and how to re-run it cheaply

CI is `.github/workflows/ci.yml`. It runs on every push (never on `pull_request`). `staging` and `production` are not built.

## Jobs

| Job                                    | Typical time | Notes                                                                                                  |
| -------------------------------------- | -----------: | ------------------------------------------------------------------------------------------------------ |
| What changed                           |       ~0.3 m | Sets `docs_only` when the whole branch changes only documents (see below).                             |
| Format, lint, types, unit tests, build |        2–3 m | Always runs.                                                                                           |
| Database tests                         |        3–4 m | Skipped for a documents-only branch.                                                                   |
| Leaked secrets                         |       ~0.1 m | Always runs.                                                                                           |
| End-to-end tests (1/4 … 4/4, audit)    |       9–19 m | Start only after quality and database pass. Skipped for a documents-only branch.                       |
| End-to-end tests                       |       ~0.1 m | One check for the five parts above. Green when they are green, or skipped for a documents-only branch. |
| Deploy staging                         |       ~0.3 m | Only on `main`.                                                                                        |

A branch is documents-only when every file it changes against its merge base with `main` is a root `.md` file or a `.md` file under `docs/` (not `docs/design/`). The whole branch is judged, not the last push, so a `HANDOFF.md` push after a failed code push cannot turn the checks green. The cost: a `HANDOFF.md`-only push on a branch that has code runs the full CI.

`main` is never treated as documents-only: it always runs everything, so `staging` only ever moves after a full green run. Any doubt (no merge base, a failed git command, an empty list) also runs everything.

## When one part fails

A run that failed only while preparing a runner re-runs its failed jobs once, by itself (`.github/workflows/ci-rerun.yml`, decided by `tools/ci/rerun.ts` from the failed step names). The setup steps are: Set up job, Check out, Install pnpm, Install Node, Install dependencies, Install the browsers, Start the local Supabase, Start the local database. Nothing is re-run if any failed job failed anywhere else, on a second attempt, or when the branch has moved on. The run summary of "Re-run CI after a setup failure" says what was re-run or why not; a setup failure that keeps appearing there is still worth fixing. Renaming one of these steps fails `tools/ci/rerun.test.ts`.

1. Read the failure first. The `github` reporter writes the failing test names and errors as annotations on the job, and the annotations are readable without signing in: `GET /repos/moneersam94-afk/mtp-app/check-runs/{job_id}/annotations`. The job ids come from `GET /repos/moneersam94-afk/mtp-app/actions/runs/{run_id}/jobs`.
2. A failure that is not a code bug (a runner lost, an image that did not pull) can be re-run on its own: open the run in the owner's signed-in Chrome and press **Re-run failed jobs**. Passed jobs are kept, so only the failed shard (about 13 minutes) runs again, not all five.
3. A test that fails once and passes on a re-run is a bug to fix, not to hide. `retries` stays `0`. Write down the test name and the error, and fix the wait or the shared data.

## Notes

- The Supabase images come from `public.ecr.aws/supabase`, not Docker Hub. That registry has its own anonymous limit (`toomanyrequests: Rate exceeded`), which refused the `postgres-meta` pull on 2026-12-23. `supabase start` and `db start` are tried a second time, and `gen types` up to four times with growing waits; a broken migration or a real type difference fails every time. If it keeps happening, the lasting fix is an authenticated pull (an AWS account with a token stored as a GitHub secret) and is the owner's decision.
- `.next/cache` is cached per lockfile and source hash. Next keys its cache by content, so a stale cache cannot change what is built.
- The shared sign-in in the `setup` project wakes every Edge function with a request the function itself refuses (`warmUpEdgeFunctions` in `e2e/auth-support.ts`), and prints how long each took as a `edge warm-up:` notice. The first version (#55) sent `OPTIONS`, which started nothing and did not fix the 502. A failed e2e part also prints the start-up and error lines of the function runtime.
- The five e2e parts start `supabase start` 12 seconds apart (by matrix index), and a second try waits 45 seconds, so the jobs do not pull images from the registry in the same second.
- The browser install (`playwright install --with-deps`, which runs `apt-get`) is stopped after 4 minutes and tried once more; the step also has a 12-minute limit. A run once stalled for 30 minutes between two packages from Ubuntu's mirror. The deps list was not trimmed: it is what Playwright needs for Chromium and WebKit, and trimming it risks missing libraries.
