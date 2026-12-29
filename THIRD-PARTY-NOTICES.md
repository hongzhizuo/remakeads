# Sources and licenses

- [HKUDS/ViMax](https://github.com/HKUDS/ViMax/tree/fd4b72e7731be6e5f88486206d25ea59849b0285), agents/reference_image_selector.py, [MIT](licenses/vimax-MIT.txt). RemakeAds adapts reference selection into role-aware image binding.
- [ckc1360623/product-video-remake](https://github.com/ckc1360623/product-video-remake/tree/0c60ddaeb413ed95f88b437dd7ebbb78cf6134d9), scripts/remake_core.py, [Apache-2.0](licenses/product-video-remake-Apache-2.0.txt). RemakeAds adapts timeline compilation to timed windows, shot states, image ordinals, character slots and per-scene background validation. The changes appear in [product-replacement-plan.ts](source/lib/product-replacement-plan.ts).
- [Zod](https://github.com/colinhacks/zod) 4.6.7, [MIT](licenses/ZOD-MIT.txt). The local build bundles the schema runtime. [esbuild](https://github.com/evanw/esbuild) 0.28.2, MIT, builds the ESM engine.
- [Agent Skills](https://github.com/agentskills/agentskills) supplies the document format. [FFmpeg](https://ffmpeg.org/) and optional [yt-dlp](https://github.com/yt-dlp/yt-dlp) run as separately installed tools.

The open-source variant selector is a new implementation using independently seeded choices. The release includes RemakeAds planning and local execution code. Hypit's hosted application, provider services, models and example customer media are outside this distribution.
