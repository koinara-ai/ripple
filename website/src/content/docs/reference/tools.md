---
title: Agent tools
description: The MCP tools an agent calls on the ripple server, with their arguments and results.
sidebar:
  order: 2
---

Agents reach Ripple through the MCP server `ripple` at `http://127.0.0.1:7475/mcp`, over Streamable HTTP, with the header `Authorization: Bearer <agent token>`. Both protocol eras are served: 2026-07-28 and the `initialize` era (2025-06-18 and later).

Every result is a JSON object, returned as structured content and as the same JSON in a text block. A refused call is a tool error whose text is `{"error":{"code","message"}}`. Codes are stable; messages may change.

## `agents`

Says which agent you are, the daemon's version, and lists every agent with its status.

**Arguments:** none.

**Result:**

```json
{
  "you": "coordinator",
  "version": "0.1.0",
  "agents": [
    { "name": "builder-1", "status": "active" },
    { "name": "coordinator", "status": "active" }
  ]
}
```

`status` is `active` or `removed`. Agents are listed in name order.
