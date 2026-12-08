# Silent first-response retry

OpenCode can accept a prompt and then sit until the first token. The daemon stops that wait. It owns the retry. The hub must not submit the same prompt again when the daemon says it already did.

## Deadline

The clock starts when the turn is created, before the model speaks. A token, reasoning, or a tool call clears it. The same turn is submitted again only when none of those arrived.

| Prompt                        | Default              | Env                                     |
| ----------------------------- | -------------------- | --------------------------------------- |
| Text                          | 45s                  | `PASEO_FIRST_RESPONSE_TIMEOUT_MS`       |
| Image or attachment           | 120s                 | `PASEO_FIRST_RESPONSE_MEDIA_TIMEOUT_MS` |
| Attempts                      | 3                    | `PASEO_FIRST_RESPONSE_ATTEMPTS`         |
| Pause before the next attempt | 1s, then 2s, then 4s | `PASEO_FIRST_RESPONSE_RETRY_BASE_MS`    |

A missing or non-positive env value keeps the default. `TurnOptions.firstResponse` replaces both, which is how tests keep the clock short. A turn discovered without a stored prompt cannot be submitted again, so the first miss fails it.

## Events

`turn_retrying` is not terminal. `attempt` is the attempt about to start. `delayMs` is the pause before that submit. The turn id does not change, and `turn_started` is not repeated.

```json
{
  "type": "turn_retrying",
  "provider": "opencode",
  "turnId": "…",
  "attempt": 2,
  "maxAttempts": 3,
  "delayMs": 1000
}
```

An older client does not know this frame. It drops that one message and stays connected. The later `turn_failed` is the frame it already understands.

`turn_failed` is emitted once, after the last silent attempt:

```json
{
  "type": "turn_failed",
  "error": "No model response within 45s on <model>. OpenCode was still waiting, so the turn was stopped.",
  "code": "first_response_timeout",
  "retryOwned": true,
  "attempts": 3
}
```

`retryOwned: true` means this daemon finished the retries. `retryOwned` absent means it did not retry. A hub retries at most once, and only in that second case, when `code` is `first_response_timeout` or the error starts with `No model response within `. Any other `turn_failed` is final immediately.

The app shows `turn_retrying` as a live `Provider retry` line and removes it when the turn ends. That line is not a second retry and it is not posted to the origin thread.
