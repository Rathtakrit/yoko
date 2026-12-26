import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { buildParityFixture } from './parity';
import { createPipeline } from './pipeline';
import { markdown } from './report';
import { heldOutScenarios, tuningScenarios, type Scenario } from './scenarios';
import { runScenario, type ScenarioScore } from './score';
import { encodeY4m } from './video';

interface Results {
  tuning: ScenarioScore[];
  heldOut?: ScenarioScore[];
}

const allScenarios = [...tuningScenarios(), ...heldOutScenarios()];

/** Spreads scenarios over worker threads. Each one is seeded, so the order does not matter. */
async function scoreAll(list: readonly Scenario[]): Promise<ScenarioScore[]> {
  const queue = list.map((s, i) => ({ i, id: allScenarios.findIndex((a) => a.name === s.name) }));
  const scores = new Array<ScenarioScore>(list.length);
  const threads = Math.min(queue.length, Math.max(1, availableParallelism() - 2));
  await Promise.all(
    Array.from({ length: threads }, async () => {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: 'score' });
      for (let job = queue.shift(); job; job = queue.shift()) {
        worker.postMessage(job.id);
        scores[job.i] = await new Promise<ScenarioScore>((resolve, reject) => {
          worker.once('message', resolve);
          worker.once('error', reject);
        });
      }
      await worker.terminate();
    }),
  );
  return scores;
}

/**
 * `--held-out` adds the held-out set, `--only <text>` filters by name, `--save <file>` writes the
 * scores and `--compare <file>` prints them as before → after. `--video <scenario> <file.y4m>`
 * writes one scenario as a camera feed for a browser test instead of scoring. `--fixture <file>`
 * writes the results that the native port must match.
 */
async function main(args: readonly string[]): Promise<void> {
  const value = (flag: string, offset = 1) => {
    const at = args.indexOf(flag);
    return at >= 0 ? args[at + offset] : undefined;
  };

  const videoOf = value('--video');
  if (videoOf) {
    const scenario = allScenarios.find((s) => s.name === videoOf);
    const file = value('--video', 2);
    if (!scenario || !file) throw new Error(`Usage: --video <scenario> <file.y4m>. Unknown scenario: ${videoOf}`);
    const out = createWriteStream(file);
    for (const chunk of encodeY4m(scenario.scene, 360, 640)) out.write(chunk);
    out.end();
    return;
  }

  const fixture = value('--fixture');
  if (fixture) {
    writeFileSync(fixture, `${JSON.stringify(buildParityFixture(tuningScenarios()))}\n`);
    return;
  }

  const only = value('--only');
  const pick = (list: Scenario[]) => (only ? list.filter((s) => s.name.includes(only)) : list);
  const results: Results = { tuning: await scoreAll(pick(tuningScenarios())) };
  if (args.includes('--held-out')) results.heldOut = await scoreAll(pick(heldOutScenarios()));

  const compare = value('--compare');
  const before = compare ? (JSON.parse(readFileSync(compare, 'utf8')) as Results) : undefined;
  console.log(markdown('Tuning scenarios', results.tuning, before?.tuning));
  if (results.heldOut) console.log(`\n${markdown('Held-out scenarios', results.heldOut, before?.heldOut)}`);

  const save = value('--save');
  if (save) {
    mkdirSync(dirname(save), { recursive: true });
    writeFileSync(save, `${JSON.stringify(results)}\n`);
  }
}

if (isMainThread) {
  await main(process.argv.slice(2));
} else if (workerData === 'score') {
  parentPort!.on('message', (id: number) => {
    parentPort!.postMessage(runScenario(allScenarios[id], createPipeline));
  });
}
