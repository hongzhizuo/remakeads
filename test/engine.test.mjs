import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SOURCE_TIMING_POLICY, sourceRemakeSchedule, retimeSourceStoryboard, bindReplacementDirection,
  variationDirection, closestVideoAspectRatio, buildGrokV3Request, nativeAudioPrompt,
} from '../skills/remakeads/scripts/engine.mjs';

const seed = 'bafb5055-3697-4b14-8852-19f8d99aaa01';
const timing = {seed, policy: SOURCE_TIMING_POLICY};

test('both timelines cover the entire source and retries reproduce the same cut', () => {
  for (const ms of [1000, 5555, 10000, 10001, 11500, 15000, 19990, 29107, 119999, 120000]) {
    const windows = sourceRemakeSchedule(ms, timing);
    assert.deepEqual(windows, sourceRemakeSchedule(ms, timing));
    let source = 0;
    let target = 0;
    for (const w of windows) {
      assert.equal(w.source_start_ms, source);
      assert.equal(w.start_ms, target);
      assert.equal(w.target_end_ms - target, w.crop_to_ms);
      assert.ok(w.provider_duration_seconds >= 6 && w.provider_duration_seconds <= 10);
      assert.ok(w.provider_duration_seconds * 1000 >= w.crop_to_ms);
      source = w.source_end_ms;
      target = w.target_end_ms;
    }
    assert.equal(source, ms);
    assert.equal(target, ms);
  }
  assert.throws(() => sourceRemakeSchedule(120001), /duration_invalid/);
});

test('a one-millisecond cut survives retiming', () => {
  const shots = [{start_ms: 0, duration_ms: 7499}, {start_ms: 7499, duration_ms: 1},
    {start_ms: 7500, duration_ms: 7500}];
  const [a, b, c] = retimeSourceStoryboard(shots, 15000, timing);
  assert.ok(b.duration_ms > 0);
  assert.equal(a.duration_ms, b.start_ms);
  assert.equal(b.start_ms + b.duration_ms, c.start_ms);
  assert.equal(c.start_ms + c.duration_ms, 15000);
});

const source = {
  totalMs: 15000, language: 'English', changeBackground: true,
  analysis: {scenes: [{id: 'open', start_ms: 0, duration_ms: 15000}], transcript: 'Open the case.'},
  references: [{id: seed, scene_id: 'open'}],
};
const product = {name: 'Case', claims: [], photoRoles: ['main'], character: {name: 'Host', photoOffset: 1, photoRoles: ['main']}};
function direction() {
  return {
    product_identity: 'Green folding case',
    backgrounds: [{scene_id: 'open', description: 'A wood desk'}],
    groups: [0, 1].map(sequence => ({
      sequence, source_reference_id: seed, product_photo_indices: [0], character_photo_indices: [1],
      purpose: 'Reveal hinge', visual: 'Green case', camera: 'Static', initial_state: 'Closed',
      action_steps: ['Open it'], final_state: 'Open', dialogue: 'Open the folding case.',
      frame_prompt: 'Closed case on a desk', video_prompt: 'A hand opens the case',
    })),
  };
}

test('a recurring line is spoken once and every photo is in the correct role', () => {
  const result = bindReplacementDirection(direction(), source, product);
  assert.equal(result.groups[1].dialogue, '');
  for (const [key, invalid, error] of [
    ['product_photo_indices', [1], /PRODUCT_MAPPING/],
    ['character_photo_indices', [0], /CHARACTER_MAPPING/],
  ]) {
    const bad = direction();
    bad.groups[1][key] = invalid;
    assert.throws(() => bindReplacementDirection(bad, source, product), error);
  }
  assert.throws(() => bindReplacementDirection({...direction(), backgrounds: [{scene_id: 'missing', description: 'A desk'}]}, source, product), /BACKGROUND_MAPPING/);
});

test('the cast and room persist on retry', () => {
  const variant = index => variationDirection({group_id: seed, index});
  assert.deepEqual(variant(1), variant(1));
  assert.notDeepEqual(variant(1), variant(2));
});

test('V3 validates the requested format and a timed line is split across a cut', () => {
  assert.equal(closestVideoAspectRatio(1920, 1080), '16:9');
  const options = {mode: 'text-to-video', durationSeconds: 7, prompt: 'Show the green case on a desk.', aspectRatio: '16:9'};
  assert.equal(buildGrokV3Request(options).contract_version, '3');
  assert.throws(() => buildGrokV3Request({...options, durationSeconds: 30}));
  const shot = {grok_v2: {prompt: 'Look at this hinge'}, provider_duration_seconds: 7};
  const lead = [{start_ms: 0, duration_ms: 10000, voiceover: 'one two three four'}];
  const portion = start => nativeAudioPrompt(shot, lead, 'en', {source_start_ms: start, source_end_ms: start + 5000}).grok_v2.prompt;
  assert.match(portion(0), /one two/);
  assert.doesNotMatch(portion(0), /three four/);
  assert.match(portion(5000), /three four/);
});
