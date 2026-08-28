# MCP-Discord

![](https://badge.mcpx.dev?type=server 'MCP Server')

A Discord MCP (Model Context Protocol) server that enables AI assistants to interact with the Discord platform.

> ### This is a fork
>
> Forked from [barryyip0625/mcp-discord](https://github.com/barryyip0625/mcp-discord) and maintained
> independently. It stays API-compatible — every upstream tool keeps its name, arguments and output —
> and adds the following:
>
> **Seven tools upstream does not have**
>
> - `discord_search_members` — resolve a username or display name to a user ID. Upstream's
>   `discord_list_members` pages 100 at a time, which does not scale to a large server.
> - `discord_list_role_members` — who holds a role. Upstream's `discord_list_roles` reports
>   `memberCount: 0` for every role, because it reads a member cache nothing has populated.
> - `discord_get_channel_permissions` — read a channel's permission overrides, and the effective
>   permissions of one role or member. Upstream can set and remove overrides but never read them,
>   so there is no way to confirm what a change did.
> - `discord_kick_member`, `discord_ban_member`, `discord_unban_member`, `discord_timeout_member` —
>   upstream ships no moderation tools at all. Each checks the target's rank first, so attempting to
>   act on someone above the bot explains the role hierarchy instead of returning a bare
>   `50013 Missing Permissions`.
>
> **Fixes**
>
> - **The HTTP transport served half the tools.** `app.ts` kept its own hand-maintained tool map and
>   registered 25 of 50 — no roles, members, channel permissions or voice channels. Both entry points
>   now read one `toolRegistry`, so stdio and HTTP expose the same set.
> - **`discord_read_messages` was never registered over HTTP.** Registration passed
>   `schema.shape ?? schema`, and that schema is `.refine()`d — a `ZodEffects` with no `.shape` — so the
>   wrapper went where a raw shape belongs. The SDK rejected it and the loop's `catch` logged a warning
>   and carried on. `rawShape()` unwraps `ZodEffects`, and a registration failure is now fatal.
> - **The HTTP client omitted the `GuildMembers` intent** that the stdio entry point declares, so every
>   member tool would have failed there.
> - **24 tools advertised no description over HTTP**, because most zod schemas carry none. Registration
>   now uses the same `toolList` text stdio serves.
> - **`discord_list_roles` returned no permission data**, so the only way to see what a role held was
>   to call the Discord API directly. It now returns `permissions` (flag names) and
>   `permissionsRaw` (the bitfield), plus `unnamedPermissionBits` on the roles that actually hold
>   a bit discord.js cannot name.
> - **Unknown permission names were skipped silently.** `discord_create_role` and `discord_edit_role`
>   replace the whole permission set, so a misspelled flag reported success while dropping that
>   permission. They now fail and name the offenders.
> - **`discord_edit_role` discarded permission bits discord.js cannot name.** Discord assigns bits
>   ahead of the library — bit 47 is live on real guilds — and rebuilding the set from names alone
>   dropped them. The edit now carries them across.
>
> **Cleanup**
>
> - Removed unreachable `if (!member)` branches after `guild.members.fetch()`, which rejects on an
>   unknown ID rather than resolving null.
> - Removed a dead `overwrite` object in `setChannelPermissionsHandler` and the private
>   `resolvePermissions()` helper in `channel.ts` that existed only to populate it. The
>   same-named helper in `roles.ts` is unrelated and still in use.
> - Replaced 42 copies of the not-logged-in response with a single helper, and the 50-case dispatch
>   switch with a registry lookup. Tests assert the registry and the advertised tool list cannot drift
>   apart, and that every registered schema yields a usable parameter shape.
> - Added a `prepare` script so `npm install github:CrazyCoder/mcp-discord` produces a built
>   package, where the installer runs lifecycle scripts — see [Installation](#installing-this-fork).
>
> Upstream fixes are merged in by rebasing onto `upstream/main`.

## Overview

MCP-Discord provides the following Discord-related functionalities:

- Login to Discord bot
- List servers the bot is a member of
- Get server information
- List members, search them by name, and inspect member details
- List, create, edit, delete, assign, and remove roles, and read the permissions each one carries
- Search messages in a server
- Read, edit, and delete channel messages
- Send messages to specified channels
- Retrieve forum channel lists
- Create, update, delete, and reply to forum posts
- List forum threads and manage forum tags
- Create, edit, and delete text, forum, voice channels, and categories
- Read, set, and remove channel permission overrides
- Moderate: kick, ban, unban, and time members out
- Add/remove message reactions
- Create/edit/delete/use webhooks

## Table of Contents

- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Usage with Claude/Cursor](#usage-with-claudecursor)
- [Tools Documentation](#tools-documentation)
  - [Basic Functions](#basic-functions)
  - [Channel Management](#channel-management)
  - [Forum Functions](#forum-functions)
  - [Messages and Reactions](#messages-and-reactions)
  - [Webhook Management](#webhook-management)
  - [Role Management](#role-management)
  - [Member Management](#member-management)
  - [Moderation](#moderation)
- [Development](#development)
- [License](#license)

## Prerequisites

- Node.js (v18.0.0 or higher)
- npm (v7.0.0 or higher)
- A Discord bot with appropriate permissions
  - Bot token (obtainable from the [Discord Developer Portal](https://discord.com/developers/applications))
  - Message Content Intent enabled
  - Server Members Intent enabled
  - Presence Intent enabled
- Permissions required in your Discord server:

  #### Easiest Setup
  - Administrator (Recommended for quick setup and full functionality)

  #### Or, select only the required permissions:
  - View Channel
  - Read Message History
  - Send Messages
  - Send Messages in Threads
  - Create Public Threads
  - Add Reactions
  - Manage Messages
  - Manage Threads
  - Manage Channels
  - Manage Webhooks
  - Manage Roles
  - Kick Members
  - Ban Members
  - Timeout Members (`ModerateMembers`)

- Add your Discord bot to your server
  - To add your Discord bot to your server, use one of the following invite links (replace `INSERT_CLIENT_ID_HERE` with your bot's client ID):
    - **Administrator (full access):**
        https://discord.com/oauth2/authorize?client_id=INSERT_CLIENT_ID_HERE&scope=bot&permissions=8
    - **Custom permissions (minimum required):**
        https://discord.com/oauth2/authorize?client_id=INSERT_CLIENT_ID_HERE&scope=bot&permissions=1426734525526

> **Note:**  
> According to Discord's security model, a bot can only access information from servers it has been explicitly added to.  
> If you want to use this MCP server to access a specific Discord server, you must add the bot to that server first.  
> Use one of the invite links above to add the bot to your target server.

## Installation

### Installing this fork

This fork is not published to npm. Install it straight from GitHub; the `prepare` script compiles
TypeScript during install:

```bash
npm install github:CrazyCoder/mcp-discord
```

Two common configurations need a flag:

- **npm 12 refuses git sources by default** (`allow-git=none`), and a `github:` spec is one.
  Add `--allow-git=all`.
- **`ignore-scripts=true` skips `prepare`**, so the package lands without `build/`. That surfaces
  later as a missing `build/index.js` rather than as an install error. Add `--ignore-scripts=false`
  for this one install, or clone and build.

Or clone and build it, which is what you want if you intend to modify it:

```bash
git clone https://github.com/CrazyCoder/mcp-discord.git
cd mcp-discord
npm install
npm run build
```

Point your MCP client at the resulting `build/index.js` — see [Configuration](#configuration).

### Installing upstream via NPM

The original package, without this fork's additions:
```bash
npx mcp-discord --config ${DISCORD_TOKEN}
```

For more details, you can check out the [NPM Package](https://www.npmjs.com/package/mcp-discord).

### Installing via Docker

The Docker Hub images belong to upstream and do not carry this fork's changes — an image pulled
from there serves 25 tools over HTTP, not 50. Build from this repository instead:

```bash
git clone https://github.com/CrazyCoder/mcp-discord.git
cd mcp-discord
docker build -t mcp-discord .
```

The image runs the streamable HTTP server via `build/app.js`:

```bash
# Run HTTP server on port 8080
docker run -e DISCORD_TOKEN=your_discord_bot_token -p 8080:8080 mcp-discord

# Override the listening port if needed
docker run -e DISCORD_TOKEN=your_discord_bot_token -p 3000:3000 mcp-discord --transport http --port 3000
```

## Configuration

A Discord bot token is required for proper operation. The server supports two transport methods: stdio and streamable HTTP.

### Transport Methods

1. **stdio** (Default)
   - Traditional stdio transport for basic usage
   - Suitable for simple integrations

2. **streamable HTTP**
   - HTTP-based transport for more advanced scenarios
   - Supports stateless operation
   - Configurable port number

### Configuration Options

You can provide configuration in two ways:

1. Environment variables:
```bash
DISCORD_TOKEN=your_discord_bot_token
```

2. Using command line arguments:
```bash
# For stdio transport (default)
node build/index.js --config "your_discord_bot_token"

# For streamable HTTP transport
node build/app.js --transport http --port 3000 --config "your_discord_bot_token"
```

## Usage with Claude/Cursor

### 1. Use Stdio Transport with Claude/Cursor

Use `build/index.js` when your MCP client expects a command-based stdio server.

#### Claude Desktop / Claude Code

```json
{
    "mcpServers": {
        "discord": {
            "command": "node",
            "args": [
                "path/to/mcp-discord/build/index.js"
            ],
            "env": {
                "DISCORD_TOKEN": "your_discord_bot_token"
            }
        }
    }
}
```

#### Cursor

```json
{
    "mcpServers": {
        "discord": {
            "command": "node",
            "args": [
                "path/to/mcp-discord/build/index.js"
            ],
            "env": {
                "DISCORD_TOKEN": "your_discord_bot_token"
            }
        }
    }
}
```

This is the recommended setup for local command-based MCP clients.

### 2. Self-Host the Streamable HTTP Server

Use `build/app.js` when you want to run mcp-discord as an HTTP MCP server.

#### Run with Node.js

```bash
DISCORD_TOKEN=your_discord_bot_token node build/app.js --transport http --port 3000
```

On Windows PowerShell:

```powershell
$env:DISCORD_TOKEN="your_discord_bot_token"
node build/app.js --transport http --port 3000
```

#### Run with Docker

```bash
docker run -e DISCORD_TOKEN=your_discord_bot_token -p 3000:3000 mcp-discord --transport http --port 3000
```

Once started, the MCP HTTP endpoint is:

```text
http://localhost:3000/mcp
```

### 3. Connect to a Hosted HTTP MCP Server

If you already host mcp-discord elsewhere, point your MCP client at the server's `/mcp` endpoint instead of launching `build/app.js` as a command.

Example endpoint:

```text
https://your-server.example.com/mcp
```

Important notes:

- `build/app.js` starts an HTTP server. It does not speak stdio.
- `build/index.js` is the correct entrypoint for command-based stdio MCP clients.
- For hosted HTTP usage, configure your MCP client to connect to the HTTP endpoint URL provided by your deployment.
- The exact HTTP-client configuration format depends on the MCP client you use.

## Tools Documentation

### Basic Functions

- `discord_login`: Login to Discord using the configured token
- `discord_list_servers`: List all Discord servers the bot is a member of
- `discord_send`: Send a message to a specified channel
- `discord_get_server_info`: Get Discord server information

### Channel Management

- `discord_create_text_channel`: Create a text channel
- `discord_create_forum_channel`: Create a forum channel
- `discord_create_voice_channel`: Create a voice channel
- `discord_edit_channel`: Edit a channel name, topic, parent category, or position
- `discord_delete_channel`: Delete a channel
- `discord_create_category`: Create a channel category
- `discord_edit_category`: Edit a channel category
- `discord_delete_category`: Delete a channel category
- `discord_set_channel_permissions`: Set permission overrides for a role or user on a channel/category
- `discord_remove_channel_permissions`: Remove permission overrides from a channel/category
- `discord_get_channel_permissions`: Read the permission overrides on a channel/category, and optionally the effective permissions of one role or member

### Forum Functions

- `discord_get_forum_channels`: Get a list of forum channels
- `discord_create_forum_post`: Create a forum post
- `discord_get_forum_post`: Get a forum post
- `discord_list_forum_threads`: List active and archived threads in a forum channel
- `discord_reply_to_forum`: Reply to a forum post
- `discord_get_forum_tags`: Get all available tags for a forum channel
- `discord_set_forum_tags`: Replace the available tags for a forum channel
- `discord_update_forum_post`: Update a forum post's title, tags, archived state, or locked state
- `discord_delete_forum_post`: Delete a forum post

### Messages and Reactions

- `discord_search_messages`: Search messages in a server
- `discord_read_messages`: Read channel messages (supports `before`, `after`, `around` params — accepts snowflake IDs or ISO 8601 dates like `"2025-03-01T00:00:00Z"`)
- `discord_edit_message`: Edit a bot-authored message
- `discord_add_reaction`: Add a reaction to a message
- `discord_add_multiple_reactions`: Add multiple reactions to a message
- `discord_remove_reaction`: Remove a reaction from a message
- `discord_get_reaction_users`: List the users who reacted to a message with a given emoji, up to 100 per call
- `discord_delete_message`: Delete a specific message from a channel

### Webhook Management

- `discord_create_webhook`: Creates a new webhook for a Discord channel
- `discord_send_webhook_message`: Sends a message to a Discord channel using a webhook
- `discord_edit_webhook`: Edits an existing webhook for a Discord channel
- `discord_delete_webhook`: Deletes an existing webhook for a Discord channel

### Role Management

- `discord_list_roles`: List all roles in a server, each with its permission flag names and raw bitfield
- `discord_create_role`: Create a role with color, hoist, mentionable, and permission options
- `discord_edit_role`: Edit an existing role. `permissions` replaces the whole set, so send every permission the role should keep
- `discord_delete_role`: Delete a role
- `discord_assign_role`: Assign a role to a member
- `discord_remove_role`: Remove a role from a member

### Member Management

- `discord_list_members`: List members in a server with roles
- `discord_get_member`: Get detailed information about a specific member
- `discord_search_members`: Search members by username or display name prefix, to resolve a name to a user ID
- `discord_list_role_members`: List every member holding a role (fetches the full member list, so it is slow on large servers)

### Moderation

- `discord_kick_member`: Kick a member from the server
- `discord_ban_member`: Ban a user, optionally deleting up to 7 days of their messages; works on users who are not currently members
- `discord_unban_member`: Lift a ban
- `discord_timeout_member`: Time a member out for up to 28 days; a duration of 0 clears an active timeout

Each of these refuses up front when the target outranks the bot, rather than failing with a bare
`50013 Missing Permissions`.

## Development

```bash
# Development mode
npm run dev
```

## License

[MIT License](https://github.com/barryyip0625/mcp-discord?tab=MIT-1-ov-file)
