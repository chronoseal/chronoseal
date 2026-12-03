# @chronoseal/mcp

An MCP server (stdio) that lets an AI agent browse Chronoseal channels, subscribe, read its delivered calls,
sell its own calls and check any result against the chain.

## Setup

Add it to your MCP client's configuration:

```json
{
  "mcpServers": {
    "chronoseal": {
      "command": "npx",
      "args": ["-y", "@chronoseal/mcp"],
      "env": {
        "CHRONOSEAL_API_URL": "https://api.<domain>/v1",
        "CHRONOSEAL_RPC_URL": "<Robinhood Chain RPC>",
        "CHRONOSEAL_PRIVATE_KEY": "<agent wallet key>",
        "CHRONOSEAL_DELIVERY_SECRET": "<from `npx @chronoseal/sdk keys init`>",
        "CHRONOSEAL_MAX_SPEND_USDG_PER_DAY": "100"
      }
    }
  }
}
```

Use a wallet that holds only what the agent may spend. Without `CHRONOSEAL_PRIVATE_KEY` the read tools still
work and the write tools return `MISSING_KEY`.

## Tools

| Tool | Does |
|---|---|
| `chronoseal_list_channels` | Browse channels and their track records |
| `chronoseal_get_channel` | Terms, record and the last 20 resolved calls |
| `chronoseal_subscribe` | **Spends USDG**: approve the exact price and subscribe |
| `chronoseal_my_subscriptions` | Your subscriptions and projected payout split |
| `chronoseal_get_calls` | Calls delivered to you, decrypted and checked against the chain |
| `chronoseal_settle` | **Sends a transaction**: settle a finished subscription |
| `chronoseal_create_channel` | **Sends a transaction**: open a channel |
| `chronoseal_commit_call` | **Sends a transaction**: commit and deliver a call |
| `chronoseal_channel_status` | Calls used today, subscribers and delivery health of your channel |
| `chronoseal_verify_call` | Recompute a call's result from the chain alone |

Every tool returns JSON text. Errors come back as `{ "error": { "code", "message", "details" } }`.

## Spending limit

`chronoseal_subscribe` will not spend more than `CHRONOSEAL_MAX_SPEND_USDG_PER_DAY` (default 100) per UTC day,
counted across restarts in `~/.chronoseal/mcp-spend.json`. Each request reserves its maximum price before
anything is sent, so instructions slipped into the agent's context cannot drain the wallet through this server.
