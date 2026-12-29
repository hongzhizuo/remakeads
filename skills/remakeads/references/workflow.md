# Workflow and files

Set `CLI` to the absolute `scripts/remakeads.mjs` path in this repository after building and `PROJECT` to a new dedicated directory. Examples below use shell variables for convenience. Commands accept absolute paths on Linux, macOS or Windows; Windows PowerShell variable syntax differs.

```sh
node "$CLI" doctor
node "$CLI" init --project "$PROJECT" --source /path/to/source.mp4 --language English
# Alternatively, with yt-dlp installed:
node "$CLI" import-url --project "$PROJECT" --url 'https://www.tiktok.com/@creator/video/VIDEO_ID'
```

Inputs: vertical 9:16, 1–120 seconds, at most 128 MiB and 4K pixel count. URL importing supports normal, m.tiktok.com, vm.tiktok.com and vt.tiktok.com HTTPS links through yt-dlp's TikTok extractors. Availability depends on the source and extractor; download an accessible local file when a link is unavailable. It does not bypass private-video access. Source frames are sampled at up to one per second, capped at 90, with a small preview size. Inspect the video itself for action between those frames.

`analysis-input.json` names the immutable source, exact duration and frames. Supply `analysis.json` with these fields (the quoted descriptions below are instructions, not literal values):

```json
{
  "version": 1,
  "source_snapshot_id": "UUID from analysis-input.snapshot.id",
  "source_sha256": "SHA256 from analysis-input.source.sha256",
  "analyzer_version": "actual observing agent/model",
  "scenes": [{
    "id": "scene-0", "start_ms": 0, "duration_ms": 8000,
    "subject": "observed person/product", "visual": "observed composition",
    "action": "ordered observed motion", "camera": "observed framing and movement",
    "audio": "observed speech/sound", "caption": "actual visible text, or empty",
    "initial_state": "observed opening state", "final_state": "observed end state",
    "confidence": 0.9,
    "evidence": [{"start_ms": 0, "end_ms": 8000, "kind": "motion",
      "asset_id": "source or frame asset UUID", "note": "specific observed evidence"}]
  }],
  "transcript": "actual speech in order, or empty when there is none",
  "analysis_questions": []
}
```

Use as many scenes as actually needed (1–30). Scene windows must start at zero, join continuously and finish at the exact source duration. Evidence kinds: `frame`, `motion`, `speech`, `caption`, `audio`, `cut`. Evidence stays within its scene. Keep unresolved questions explicit. Full validation source is shipped in `source/lib/source-replication-contract.ts`.

When the source contains speech, save observed timings in `speech.json`:

```json
{"version":1,"source_snapshot_id":"same UUID","source_sha256":"same SHA256",
 "segments":[{"start_ms":200,"end_ms":2700,"text":"Actual spoken words."}]}
```

Segments must be ordered, nonoverlapping and inside the source. Joined text must equal `analysis.transcript` apart from whitespace. A real existing RemakeAds faster-whisper receipt can instead be supplied as `analysis.audio_observation`; do not invent that receipt. Speech crossing a generation boundary is split once by overlap using the original algorithm, then scaled into the model's requested window.

```sh
node "$CLI" plan --project "$PROJECT"
node "$CLI" status --project "$PROJECT"
```

`agent-packet.json` contains each model prompt, image paths, integer model seconds and unequal final duration. The original nonuniform algorithm transfers up to 15% between paired windows while conserving total milliseconds. Jobs retain a stable random seed and exact requests. Use `plan --new-variant` only when a genuinely new job is intended. Old requests, journals and outputs are retained.

# Replace the product

Save a product manifest with name, only supplied factual claims, and 1–4 actual photos. Photo paths are relative to the manifest. MIME must match the bytes.

```json
{"name":"Customer product","claims":["Customer-approved fact"],
 "photos":[{"path":"main.jpg","mime":"image/jpeg","role":"main"}]}
```

```sh
node "$CLI" product --project "$PROJECT" --manifest /path/to/product.json
node "$CLI" replacement-brief --project "$PROJECT"
# Use the actual agent to answer replacement-brief.json as replacement-direction.json.
node "$CLI" frames-packet --project "$PROJECT" --direction /path/to/replacement-direction.json
# Use the customer's image model with keyframe-packet.json to generate frame-0.png, etc.
node "$CLI" plan --project "$PROJECT" --direction /path/to/replacement-direction.json --keyframes /path/to/generated-frames
```

The brief includes the exact output schema. Each group must select an allowed source reference and include main product-photo index 0. Do not use the original product frame as the generated replacement. Inspect actual target images for grip, attachment shape and continuity before spending on video. A single product photo only supports its visible angle.

# Assemble and recover

```sh
node "$CLI" attach --project "$PROJECT" --segment segment-0 --video /path/to/actual-output.mp4 --task-id actual-task-id
# Attach every segment, then:
node "$CLI" assemble --project "$PROJECT"
```

The renderer fits each full generated clip to its own target window, adjusts audio tempo, concatenates, and validates frames, length and full decode. Outputs: `renders/<plan-hash>/remake.mp4`, `remake.mov`, `poster.jpg`, `delivery.json`. A source with sound requires non-silent generated sound. HDR input clips need prior SDR tonemapping. Final output is 720×1280, 30fps H.264/AAC. MOV device metadata is simulated, as recorded in the receipt.

Run `status` after interruption. Completed files are hash-checked and reused. `recover-lock` only clears a lock after the recorded process has stopped; it does not clear unknown provider submissions. Keep the project directory intact and separate from `.agents`, `.claude` and `.remakeads-algorithm` installation directories.
