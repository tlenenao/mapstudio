// The automatic checks of PDF/UA-1 and PDF/A-2u, by veraPDF in a container without network:
//   node scripts/pdf-checks/verapdf.mjs a4.pdf a3.pdf --refused raw.pdf
// The files given after --refused must fail: without them, nothing shows that the checks see anything.
// They do not see a wrong reading order, words that mean nothing, or a table without headers: see tags.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const IMAGE = 'verapdf/cli:v1.30.4@sha256:63368707c56282f201d51c04b6697e0f25ba80fae48a855955cecb31512f2d88';

/** For each file, the rules that it breaks. Throws if a file was not checked to the end. */
export function validate(files, flavour) {
  assert.ok(files.length > 0, 'no file to check');
  // Docker would make a folder of a file that is not there.
  for (const file of files)
    assert.ok(statSync(file, { throwIfNoEntry: false })?.isFile(), `${file} is not a file`);
  assert.equal(new Set(files.map((file) => realpathSync(file))).size, files.length, 'a file is there twice');
  // Without a name for its own machine, Java waits for the network.
  const container = 'run --rm --network none --hostname h --add-host h:127.0.0.1 --read-only --tmpfs /tmp';
  const inside = files.map((_file, i) => `/files/${i}.pdf`);
  const { status, stdout, stderr, error } = spawnSync(
    'docker',
    [
      ...container.split(' '),
      ...files.flatMap((file, i) => ['--volume', `${resolve(file)}:${inside[i]}:ro`]),
      ...[IMAGE, '--flavour', flavour, '--format', 'json', ...inside],
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (error) throw error;
  // 1: a file is not compliant. The others: a file that could not be read, a wrong option, a crash.
  assert.ok(status === 0 || status === 1, `veraPDF stopped with the code ${status}: ${stderr}`);
  const { jobs } = JSON.parse(stdout).report;
  assert.equal(jobs.length, files.length, 'some files were not checked');
  const results = inside.map((name, i) => {
    const result = jobs.find(({ itemDetails }) => itemDetails.name === name)?.validationResult?.[0];
    assert.equal(typeof result?.compliant, 'boolean', `${files[i]} was not checked`);
    const broken = result.details.ruleSummaries.map(({ clause, description }) => `${clause} ${description}`);
    return { file: files[i], compliant: result.compliant, broken };
  });
  const all = results.every(({ compliant }) => compliant);
  assert.equal(status === 0, all, 'the code and the report of veraPDF differ');
  return results;
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { refused: { type: 'string', multiple: true, default: [] } },
  });
  assert.ok(positionals.length > 0, 'give at least one file to accept');
  assert.ok(values.refused.length > 0, 'give at least one file to refuse, after --refused');
  const files = [...positionals, ...values.refused];
  for (const flavour of ['ua1', '2u'])
    validate(files, flavour).forEach(({ file, compliant, broken }, i) => {
      const ok = compliant === i < positionals.length;
      if (!ok) process.exitCode = 1;
      console.log(`${ok ? 'ok' : 'not ok'} - ${flavour} ${file}: ${compliant ? 'passed' : 'refused'}`);
      for (const rule of broken) console.log(`  ${rule}`);
    });
}
