/**
 * Counts the rows of every table in a data dump made with `supabase db dump --use-copy`, so a
 * restore can be checked table by table against the file it came from (task 1.20).
 *
 *   node tools/backup/copy-counts.ts data.sql   → one "table<TAB>rows" line per table
 */
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const COPY_START = /^COPY (\S+) \(.*\) FROM stdin;$/;

/** Rows per table, in the order of the file. A block that never ends is an error. */
export async function countCopyRows(
  lines: Iterable<string> | AsyncIterable<string>,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  let table: string | null = null;
  for await (const line of lines) {
    if (table === null) {
      const start = COPY_START.exec(line);
      if (start) {
        table = start[1]!;
        counts.set(table, 0);
      }
    } else if (line === '\\.') {
      table = null;
    } else {
      counts.set(table, counts.get(table)! + 1);
    }
  }
  if (table !== null) throw new Error(`The data of ${table} is cut short`);
  return counts;
}

async function main(file: string) {
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for (const [table, rows] of await countCopyRows(lines))
    process.stdout.write(`${table}\t${rows}\n`);
}

if (process.argv[1]?.endsWith('copy-counts.ts')) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node tools/backup/copy-counts.ts data.sql');
    process.exitCode = 2;
  } else {
    await main(file);
  }
}
