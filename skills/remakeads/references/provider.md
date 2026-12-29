# Customer-owned generation

Two supported execution paths:

* Use the host's real image/video tools with `agent-packet.json`, then `attach` the actual completed clips. Record the task IDs from those tools. Host capabilities and video costs depend on the customer's setup.
* Use a customer-owned HTTPS service implementing the same Grok Bot v2 wire contract as RemakeAds. This is not xAI's public API and is not supplied by a Codex/Claude text subscription. No RemakeAds server, API key or shared bot account is included.

Create a provider configuration outside the package:

```json
{"contract":"grok-v2","base_url":"https://YOUR-VIDEO-SERVICE/v1",
 "auth":"bearer","token_env":"REMAKEADS_VIDEO_KEY"}
```

Set that environment variable privately in the customer's shell or secret manager. `auth: "raw"` supports services expecting an unprefixed Authorization token. The base endpoint plus auth mode are bound to the journal; do not switch service/account midway through a job. Never paste a token into JSON or command arguments.

```sh
node "$CLI" generate --project "$PROJECT" --provider /path/to/provider.json
node "$CLI" refresh --project "$PROJECT" --provider /path/to/provider.json
node "$CLI" assemble --project "$PROJECT"
```

Wire contract, exactly as the included request builder emits it:

* `POST <base>/videos` receives `model: "grok-bot-video"`, `contract_version: "2"`, prompt, mode, integer duration and inline image data. Inspect the frozen `requests/<request-set>/<segment>.json` for the complete validated payload; use `source/lib/grok-v2-contract.mjs` when adapting another provider.
* Response contains a stable `id`.
* `GET <base>/videos/<id>` returns the same id and status; `completed` enables download, `failed` is terminal. A returned `model` must match `grok-bot-video`.
* `GET <base>/videos/<id>/content` streams the actual video. Redirects are rejected so credentials cannot move to another host.

`generate` submits prepared segments once, then polls each once. Continue with `refresh`, which cannot submit a new task. There is no automatic paid retry. A timeout or lost response after POST leaves `unknown`, including a crash after persisting `submitting`. Search the customer's actual provider task list, then:

```sh
node "$CLI" bind-task --project "$PROJECT" --segment segment-0 --task-id ORIGINAL_ID
node "$CLI" refresh --project "$PROJECT" --provider /path/to/provider.json
```

Alternatively, retrieve that task's completed video and attach it with the original ID. A terminal failed task stays failed; a deliberate new variant can cost money again. Never overwrite a completed clip, delete the journal or fabricate a replacement ID to make the tool continue.

The package validates transport identity, artifact bytes, timing and output media. It cannot attest that an arbitrary external endpoint actually used a particular model. Retain the provider's own receipt when that evidence is needed.
