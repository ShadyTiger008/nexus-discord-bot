# ADR 0002: Guilds intent only, slash commands only

Status: accepted (Phase 0)

Decision: the client requests only `GatewayIntentBits.Guilds`. No `MessageContent`, `GuildMembers`, or
`GuildPresences`. Features must work from slash-command payloads (which include member permissions).

Consequences: no prefix commands, no message scanning, nothing requiring Discord intent approval at scale.
Adding a privileged intent requires a documented feature and a new ADR.
