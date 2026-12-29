# RemakeAds

[简体中文](README.md) · [Ad library](https://remakeads.com/) · [Workflow](skills/remakeads/references/workflow.md) · [Provider contract](skills/remakeads/references/provider.md)

RemakeAds turns observed product footage into a timed plan, reference-image bindings, generation requests and locally assembled video. Inspect the plan before spending compute. Bring your own video or image model for new footage.

## Run locally

Use Node.js 22+ and FFmpeg with libx264, AAC and ffprobe.

~~~
git clone https://github.com/hongzhizuo/remakeads.git
cd remakeads
npm ci
npm run demo
npm test
npm run doctor
~~~

The offline demo retimes a three-shot phone stand ad to 2835, 5146 and 7019 ms. The cut still lasts exactly 15 seconds. The media test builds a synthetic clip, extracts evidence, plans twice, attaches a local clip and verifies the resulting MP4 and simulated phone-style MOV.

## From source to delivery

1. Run `node skills/remakeads/scripts/remakeads.mjs init --project ./projects/demo --source ./input.mp4 --language en-US` with a 1–120 second portrait 9:16 clip. Review the frames and complete analysis.json using the [workflow](skills/remakeads/references/workflow.md).
2. Run `node skills/remakeads/scripts/remakeads.mjs plan --project ./projects/demo`. Check agent-packet.json. The [scheduler](source/lib/source-remake-policy.mjs) balances provider requests around eight seconds, conserves the final length, and keeps reference times anchored to the source. A fixed seed repeats the same cut.
3. For a new product, use the [replacement planner](source/lib/product-replacement-plan.ts) to bind source frames, product angles, character photos, backgrounds, state transitions and dialogue. The [variant selector](source/lib/remake-variation.ts) is an independent implementation for this release.
4. Generate clips with your own tools and attach each result, or configure a compatible V2 endpoint. The [engine](source/engine-entry.ts) also exposes the V3 request validator and builder, seven aspect ratios, audio planning and motion interpolation settings. These are library functions. The portable CLI's submit command uses V2.
5. Assemble verified clips locally. A journal records uncertain submissions so you can recover the original job ID. Provider usage may cost money. See [recovery](skills/remakeads/references/provider.md).

Version 1.1.0 combines the 1.0.0 portable tools with newer planning modules. [Source fingerprints](source/origins.json) describe the modules before adaptation. [Apache-2.0](LICENSE) · [Third-party credits](THIRD-PARTY-NOTICES.md).
