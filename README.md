# RemakeAds

**把一条电商广告，拆成可以检查和重做的镜头。**

[English guide](README.en.md) · [广告案例](https://remakeads.com/zh) · [脚本与分镜工作流](skills/remakeads/references/workflow.md) · [模型接入](skills/remakeads/references/provider.md)

RemakeAds 是一套本地短视频重制工具。它把原片观察、商品和人物参考、时间轴、口播、模型请求与成片组装连起来。可以先离线看每个镜头计划，再决定用哪个模型生成。适合做电商广告拆解、商品替换和批量创意试验。

## 三分钟跑通一个例子

安装 Node.js 22+ 和带 libx264、AAC 的 FFmpeg / ffprobe。以下命令从源码构建，测试和示例都在本地运行。

~~~
git clone https://github.com/hongzhizuo/remakeads.git
cd remakeads
npm ci
npm run demo
npm test
~~~

[演示](examples/plan.mjs)用 15 秒的手机支架广告做例子。原来的「开盒、展开、使用」各占 3200、5500、6300 毫秒。固定示例种子后，三个镜头变成 2835、5146、7019 毫秒，合计仍然是 15000 毫秒。分段请求时长、原片取材时间、最终出片时间分别记录，便于剪辑复核。

## 算法怎么工作

| 环节 | 核心实现 | 解决的问题 |
| --- | --- | --- |
| 原片观察 | [镜头与证据](source/lib/source-replication-contract.ts) | 把来源、帧、动作和起止状态绑定，检查镜头是否连续、证据是否属于该镜头。 |
| 节奏重排 | [时间轴](source/lib/source-remake-policy.mjs) | 以约 8 秒为中心，组合成 6–10 秒的模型请求。成对调整时长，各段最多转移 15%，精确保留总时长。 |
| 重制计划 | [参考帧选择](source/lib/source-full-ai-plan.ts) | 在时间窗内兼顾首尾，最多选三帧，把观察结果压成动作指令。 |
| 商品、人物、背景 | [替换规划](source/lib/product-replacement-plan.ts) | 拆开商品图与人物图编号，锁定主图，校验场景归属和关键帧，跨镜去除重复口播。 |
| 批量变化 | [人物与场景](source/lib/remake-variation.ts) | 同组同序号重试得到一致的造型和场景描述。公开版单独实现了选择器。 |
| 口播和画幅 | [声音](source/lib/native-video-audio.ts) · [几何](source/cloudflare/media-container/video-geometry.mjs) | 按时段切分台词，区分画面与原生声音指令，匹配七种画幅。 |
| 请求与组装 | [V2](source/lib/grok-v2-contract.mjs) · [V3](source/lib/grok-v3-contract.mjs) · [媒体处理](skills/remakeads/scripts/media.mjs) | 校验输入和时长，保存任务日志，逐段核验、缩放、合并，再导出 MP4 和模拟手机风格的 MOV。 |

## 用自己的素材

~~~
npm run doctor
node skills/remakeads/scripts/remakeads.mjs init --project ./projects/demo --source ./input.mp4 --language zh-CN
~~~

本地 CLI 接收 1–120 秒、9:16 的视频。按 [workflow.md](skills/remakeads/references/workflow.md) 查看抽出的帧并填写 analysis.json，再运行下面的命令。

~~~
node skills/remakeads/scripts/remakeads.mjs plan --project ./projects/demo
~~~

打开项目内的 agent-packet.json 查看分镜、参考图和请求秒数。可在自己的生成工具中制作片段，按编号 attach 后 assemble。直接联网提交采用 V2 接口，V3 请求构造、人物背景绑定、七种画幅和运动插帧滤镜可从[引擎入口](source/engine-entry.ts)独立调用。生成画面需要自备模型或算力，相关费用由所选服务决定。提交状态不明时用原任务 ID 恢复，详见[接入与恢复](skills/remakeads/references/provider.md)。

## 来源与验证

1.1.0 把 1.0.0 的本地执行工具与后续重制模块整合在一起。[来源指纹](source/origins.json)记录适配前模块的摘要。开源版收窄了宿主类型依赖，补充了语言容错、独立变体选择器和离线回归测试。[测试](test/local.test.mjs)用合成色块视频做抽帧、规划、片段挂接、导出和再次读取，方便在没有模型账户时验证媒体流程。

核心代码采用 [Apache-2.0](LICENSE)。上游作者、修改范围和适用许可见[第三方声明](THIRD-PARTY-NOTICES.md)。
