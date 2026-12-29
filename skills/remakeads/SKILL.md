---
name: remakeads
description: Recreate a product video from observed source scenes, with optional customer product replacement, nonuniform timing, customer-owned video generation and local MP4/MOV assembly. Use when the customer asks to remake a video or adapt a source ad to their product.
---

Use the packaged executable at `scripts/remakeads.mjs`. Resolve it relative to this skill, and keep each customer video project outside the skill directory. Read [workflow.md](references/workflow.md) for commands and source-analysis data. Read [provider.md](references/provider.md) when choosing or recovering video generation.

1. Run `doctor`, then `init --project <dedicated directory> --source <video> --language <spoken language>`. For a TikTok URL use `import-url` if the customer has yt-dlp. Inspect the actual video, sound and extracted frames before writing `analysis.json`; the JSON template is not an analysis result.
2. Observe complete, contiguous scenes, actual product actions, camera movement, opening/final states and timed speech. Use the UUIDs and source hash from `analysis-input.json`. If the agent cannot view the video or hear/transcribe speech, obtain the missing observation before planning. Do not fabricate model receipts or speech timestamps.
3. For the same product run `plan`. For a different customer product use `product`, `replacement-brief` and `frames-packet`; generate the actual target images before `plan --direction ... --keyframes ...`. The detailed workflow preserves product identity and source sales beats.
4. Read `agent-packet.json`. Keep its target duration for each segment. Its unequal output windows are frozen for this job; the model's integer request duration is a separate value. Reference images always keep their original source timestamps. A one-segment source has no pair of segments to redistribute.
5. Generate each segment using the customer's actual video tools or their configured Grok v2 endpoint. A text subscription is not a video-generation service. Follow the customer's model, cost and execution authorization. Record the real task ID. Attach completed clips, then `assemble` and inspect the resulting video and sound.

`generate` records the attempt before a paid request; `refresh` only polls existing IDs. Never delete a journal, fabricate task IDs or start a new variant to hide an uncertain submission. Recover the original task using `bind-task` or attach its actual result. Use `--new-variant` only for an explicitly intended new output, which can incur a new generation charge.

Source observation, requested speech and rendered sound are distinct. Verify the final dialogue and visible product; FFmpeg validation proves decodability and sound presence, not factual or perceptual correctness. The export preset improves consistency and includes a simulated phone-style MOV; `delivery.json` records its processed origin. It provides no AI-detector, platform-ranking or duplicate-content guarantee.

Run npm ci and npm run build from the repository root before invoking the local CLI. Keep provider credentials in your environment.
