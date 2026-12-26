# Slash commands

All commands are guild-only (`contexts: [Guild]`) and reply **ephemerally**. None requires Administrator.
Per-user rate limits: commands and modal submits use `COMMAND_RATE_LIMIT` per `COMMAND_RATE_WINDOW_MS`;
autocomplete, buttons and selects use the higher `LIGHT_RATE_LIMIT`.

| Command                                            | Who                                     | Description                                         |
| -------------------------------------------------- | --------------------------------------- | --------------------------------------------------- |
| `/help`                                            | anyone                                  | Lists all commands                                  |
| `/play <song>`, `/radio <station>`                 | in a voice channel                      | Song search or YouTube link; fixed radio stations   |
| `/pause`, `/resume`, `/skip`, `/stop`, `/leave`    | in the bot’s voice channel              | Playback controls                                   |
| `/queue`                                           | anyone in the server                    | Current and upcoming tracks                         |
| `/ping`                                            | anyone                                  | Gateway latency                                     |
| `/settings view`                                   | anyone in the server                    | Show this server's settings                         |
| `/settings set-locale <locale>`                    | Manage Server                           | Set the language (only `en` exists today)           |
| `/note add`                                        | anyone                                  | Opens a modal (title, body)                         |
| `/note list [shared]`                              | anyone                                  | Your notes, or notes shared with you; 10 per page   |
| `/note view <note>`                                | owner or share recipient                | Read a note (`note` is autocompleted)               |
| `/note edit <note>`                                | owner or `EDIT` share                   | Opens a prefilled modal                             |
| `/note delete <note>`                              | owner                                   | Asks for confirmation, then deletes permanently     |
| `/note share <note> <user \| server> [permission]` | owner                                   | `VIEW` (default) or `EDIT`; not to bots or yourself |
| `/note unshare <note> <user \| server>`            | owner                                   | Revokes immediately                                 |
| `/note search <query>`                             | anyone                                  | Full-text over your notes + notes shared with you   |
| `/todo add <title> [details] [due] [scope]`        | anyone                                  | `scope`: personal (default) or server               |
| `/todo list [scope] [status]`                      | anyone                                  | Paged list with select menu; status open/done/all   |
| `/todo done \| reopen <todo> [scope]`              | owner / any server member               | Also available as buttons                           |
| `/todo edit <todo> [title] [details] [due]`        | owner / any server member               | `-` clears details or due date                      |
| `/todo delete <todo> [scope]`                      | owner; server: creator or Manage Server | Confirmation button                                 |

Notes:

- `due` is `YYYY-MM-DD` (UTC). Natural-language dates and time zones arrive with reminders (Phase 2).
- Server to-dos are visible only to members acting in that server. Personal to-dos and notes follow the
  user across servers and DMs (replies are always ephemeral).
- Sharing a note "with the server" shares it with the server the owner is currently in; it stops working for
  anyone acting outside that server.
- Pagination is forward-only (Next / First page) because lists use keyset cursors.
- Notes are deleted permanently (no trash); shares go with the note.

Register with `pnpm deploy-commands` (explicit; not part of build or start). Bot invite scopes:
`bot applications.commands`; no extra permission bits are needed.
