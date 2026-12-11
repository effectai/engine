# @effectai/mcp

MCP server that lets AI agents delegate work to human workers on the
[Effect AI](https://effect.ai) network via the Requestor API: post microtask
jobs (labelling, surveys, verification, data collection) and collect the
answers.

## Setup

You need a requestor API key (`eff_live_...`). Sign up from the terminal:

```bash
curl -X POST https://api.effect.ai/v1/signup \
  -H 'content-type: application/json' \
  -d '{"name": "Your project name", "email": "you@example.com"}'
```

That returns `{"key": "eff_live_...", "accountId": "..."}`. The key is shown
once and cannot be read again, so store it now. Signups are limited to 3 per
IP per day, and `email` is optional.

Prefer a browser? Create the account at <https://api.effect.ai/>
instead; it is the same account either way.

New accounts start with no credits. Top-ups are manual: ask the Effect team on
[Discord](https://discord.com/invite/effectnetwork), linked from the console.

## The console

<https://api.effect.ai/> is the browser UI for everything this server
does: signup and API keys, credit balance and top-ups, templates, job progress
and results. It is a better place than an agent transcript to watch a job fill
up, so the server hands the agent that link and tells it to pass it on when
you need a key, run out of credits, or want to look for yourself.

`get_account` and `get_api_health` both return it as `consoleUrl`.

### Claude Code

```bash
claude mcp add effect-ai \
  --env EFFECT_API_KEY=eff_live_your_key \
  -- npx -y @effectai/mcp
```

### Claude Desktop / generic MCP client

```json
{
  "mcpServers": {
    "effect-ai": {
      "command": "npx",
      "args": ["-y", "@effectai/mcp"],
      "env": {
        "EFFECT_API_KEY": "eff_live_your_key"
      }
    }
  }
}
```

## Tools

| Tool | What it does |
|---|---|
| `ask_humans` | Ask a question, get each answer from a different person (canonical survey template, zero setup) |
| `label_data` | Have each item in a dataset reviewed by a person (canonical labeling template, zero setup) |
| `get_account` | Account details + credit balance (EFFECT) + `consoleUrl` |
| `list_credit_transactions` | Ledger of top-ups, debits, refunds |
| `list_capabilities` | The closed vocabulary of worker capabilities a job may filter on |
| `get_api_health` | Check the API is reachable and the configured key is accepted; returns `consoleUrl` |
| `list_templates` / `get_template` | Browse usable task templates |
| `preview_template` | Render a template as a worker would see it |
| `create_template` | Register new template HTML |
| `archive_template` | Retire a template this account owns |
| `estimate_job` | Validate + price a job without charging |
| `create_job` | Post a job (debits credits upfront; identical arguments in one session return the existing job instead of a second one) |
| `create_bulk_survey` | One survey job per row: many items, each answered by several distinct workers |
| `list_jobs` / `get_job` | Job status, task counts, credit breakdown (`batchId` filters to one bulk run) |
| `get_job_results` | Page through completed results |
| `wait_for_results` | Block until new results arrive (session-deduplicated) |
| `wait_for_batch_results` | The same across every job of a bulk run, tagged with the row index |
| `cancel_job` | Stop a job; unclaimed tasks are withdrawn and refunded, tasks in progress finish or lapse |

## Typical agent flow

Zero-setup path:

1. `ask_humans` ("Which slogan is better?", 5 answers at 0.05 EFFECT each) or
   `label_data` (items + instructions + choices)
2. `wait_for_results` until `complete: true`; each worker's answer is at
   `JSON.parse(result).values.answer`

Full-control path:

1. `list_templates`, or `create_template` with custom HTML
2. `estimate_job`, confirm `sufficient: true`
3. `create_job` (csv jobs take `tasks` as JSON rows; constant jobs take
   `data` + `maxTasks`)
4. `wait_for_results` until `complete: true`
5. `cancel_job` if the remaining tasks are no longer needed

Many items, several independent answers each:

1. `create_bulk_survey` (`rows` + `maxTasks` workers per row). One job per row,
   `uniqueWorker` on by default so nobody answers the same row twice
2. `wait_for_batch_results` with the returned `batchId`; group answers by each
   result's `batchIndex` (the row's position in what you submitted)

Bulk runs are the one write path that is **not** retry-safe: `/v1/jobs/bulk`
ignores `Idempotency-Key`, so the tool never retries and refuses upfront when
the balance cannot cover every row (the API otherwise creates rows one at a
time and stops partway, leaving a half-finished survey already paid for).

The canonical templates used by `ask_humans` and `label_data` register
themselves on first use (content-addressed, so this is an idempotent upsert)
and request team approval automatically; until approved once per deployment,
workers see a trust warning on them.
