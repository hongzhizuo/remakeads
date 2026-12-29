import {sourceRemakeSchedule, retimeSourceStoryboard, SOURCE_TIMING_POLICY,
  variationDirection, closestVideoAspectRatio} from '../skills/remakeads/scripts/engine.mjs';

const seed = 'bafb5055-3697-4b14-8852-19f8d99aaa01';
const timing = {seed, policy: SOURCE_TIMING_POLICY};
const storyboard = [
  {action: 'Open the box', start_ms: 0, duration_ms: 3200},
  {action: 'Unfold the stand', start_ms: 3200, duration_ms: 5500},
  {action: 'Show the hands-free view', start_ms: 8700, duration_ms: 6300},
];
console.table(sourceRemakeSchedule(15000, timing));
console.table(retimeSourceStoryboard(storyboard, 15000, timing));
console.log('Format', closestVideoAspectRatio(1080, 1920));
console.log(variationDirection({group_id: seed, index: 0}));
