# Claude long-lived tokens in a mod: what was measured (2026-11-30)

The facts behind agent-models 1.11.0 (`research/PLAN_agent_models_1_11_0.md`). Claude Code 2.1.332 on WSL. The tokens are from
`claude setup-token`. Every probe was throw-away and is deleted. A temp HOME was used unless the line says otherwise. No token
is written here.

## A token as the login

| What | Result |
|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN=<token> claude auth status` | `loggedIn: true`, `authMethod: oauth_token`, no email |
| `claude -p` with it | answers |
| `GET /api/oauth/usage`, `GET /api/oauth/profile` with it | 403: the token lacks the `user:profile` scope |
| `POST /v1/messages` (Bearer, `anthropic-beta: oauth-2025-04-20`, `max_tokens: 1`) | 200, with `anthropic-ratelimit-unified-5h-utilization`, `-7d-utilization`, their `-reset`, `-status`, `-representative-claim`; also without the Claude Code system prompt |
| the same with a bad token | 401 `authentication_error` |
| the same token as `x-api-key` | 401 `invalid x-api-key` |
| `POST /v1/messages/count_tokens` | 200, no rate-limit headers |

## `apiKeyHelper` (not used by 1.11.0)

- It accepts the token: `auth status` gives `api_key_helper`, and a prompt answers.
- With `CLAUDE_CODE_API_KEY_HELPER_TTL_MS=1000`, one session called it before each of 4 requests, alternating two keys, and
  finished its work.
- The helper runs under `sh`, whose parent is `claude`. Its environment holds no session id.
- An empty answer fails every request ("apiKeyHelper failed: did not return a value"). There is no fallback to the normal
  login or to `CLAUDE_CODE_OAUTH_TOKEN`.
- An interactive session asks no approval. Its header says "API Usage Billing", and `$.session.usage().rateLimits` stays
  empty.

## A mod's `http.fetch` hook (what 1.11.0 uses)

- **The hook sees every engine model request** (`next.origin.plugin === 'engine'`), with `Authorization: [redacted]`.
- **Replacing `Authorization`** with `Bearer <another token>`: 200, the session answers, and the answer's headers are the
  other key's readings.
- **A second `next()` in the same hook** works: a first try with a bad key got 401, a second try with another key got 200, and
  the turn answered. The answer reaches the hook as `{ value: { status, headers, … } }`.
- **With no login at all,** the engine sends nothing ("Not logged in · Please run /login").
- **`$.process.hookEnv()`** holds `CLAUDE_CODE_SESSION_ID` (equal to `$.session.id()`) and `CLAUDE_PID`, and NOT `HOME`: the
  engine builds it from its own names only (the code review read the 2.1.330 code; the probe had printed only the CLAUDE names).
  `HOME` comes from `$.env.get('HOME')`.
- **`$.fs.read('/proc/<pid>/stat')`** works. Field 22, read after the last `)`, is the start time; a dead pid fails with
  ENOENT.
- **A mod can end its session** with `$.command.run({ command: 'exit' })`. `$.prompt.submit` refuses a text that begins
  with `/`.
- **In a real session of the owner** (an observe-only dev mod, deleted after), the hook saw the engine's request: the
  organization's guard does not hide them on this machine.

## The engine's `$.store` (read in the 2.1.332 code)

- `set` and `delete` take a lock file, read the file again, and change only their own key.
- `get` and `keys` read the file on every call, so sessions see each other's writes.

## The test kit (Claude Code 2.1.330, the pinned CLI)

- The kit's engine `$` has no `store`, `session`, `fs` or `http` nouns. A test cannot raise an engine `http.fetch` through it.
- The 1.11.0 tests call the hook's body (`keysFetch`) directly, on a small fake `$` over the same test world.

## Under the organization's login (measured after the 1.11.0 release, 2026-11-30)

- In the owner's session logged in to the organization's Claude Team account, an observe-only dev mod saw **no** engine request
  over two requests (deleted after). Under the personal login, the same probe had seen them.
- The engine's types: "Where the organization's guard loads, only its own mods see engine requests." The guard is the built-in
  `cc-plugin-sec-default@builtin` (its name is in the Claude Code binary, beside the signed remote settings and policy limits),
  most likely turned on by the organization's policy.
- The mod's own requests (the probes) still go out: every key got a reading.
- So under the organization's login no key can be used. 1.11.1 finds this out after one answered turn and says so in the list.

## How the guard is seated (read in the 2.1.332 binary, 2026-11-30, after a coai consultant pointed at it)

- `cc-plugin-sec-default@builtin` is seated outermost when the machine has managed settings (a non-empty policy settings
  source, or a managed MCP server file), or when the organization is Team or Enterprise; a seat holds until the session ends.
- The managed setting `prependPlugins` overrides that: when it is set, the guard is seated only where it is listed (by its id
  `sec-default@builtin`), and not at all when it is left out. The schema: "The bundled cc-plugin-sec-default@builtin seats itself
  outermost (on a machine with managed settings and for Team and Enterprise organizations) unless this list is set, in which case
  list it where it should sit or leave it out."
- The same setting can seat an organization-managed plugin (one that managed `enabledPlugins` turns on) before the guard: "the first
  id listed sees every event before any other plugin".
