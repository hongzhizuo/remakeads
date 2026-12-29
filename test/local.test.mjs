import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {initProject, buildPlan, attachClip, assemble} from '../skills/remakeads/scripts/remakeads.mjs';

test('offline local workflow with a synthetic portrait clip', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'remakeads-fixture-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const video = join(dir, 'fixture.mp4');
  const project = join(dir, 'project');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=c=red:s=180x320:d=6:r=30', '-c:v', 'libx264', '-threads', '1', video]);
  await initProject(project, video);
  const read = async name => JSON.parse(await readFile(join(project, name), 'utf8'));
  const analysis = await read('analysis-template.json');
  const p = await read('project.json');
  analysis.analyzer_version = 'synthetic-fixture';
  analysis.scenes = [{
    id: 'one', start_ms: 0, duration_ms: 6000, subject: 'Red field', visual: 'Solid red',
    action: 'Hold', camera: 'Locked', audio: '', caption: '', initial_state: 'Red', final_state: 'Red',
    evidence: [{kind: 'frame', asset_id: p.frames[0].asset_id, start_ms: 0, end_ms: 6000, note: 'Red'}],
  }];
  await writeFile(join(project, 'analysis.json'), JSON.stringify(analysis));
  const plan = await buildPlan(project);
  assert.equal(plan.total_ms, 6000);
  assert.deepEqual(plan.target_ms, [6000]);
  assert.equal((await buildPlan(project)).plan_hash, plan.plan_hash);
  await attachClip(project, 'segment-0', video, 'synthetic-local-fixture');
  const output = await assemble(project);
  assert.ok(output.video.bytes > 0);
  assert.ok(output.download.bytes > 0);
  const receipt = await read(join('renders', plan.plan_hash, 'delivery.json'));
  assert.equal(receipt.plan_hash, plan.plan_hash);
  assert.deepEqual(await assemble(project), output);
});
