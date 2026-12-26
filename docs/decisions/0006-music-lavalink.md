# ADR 0006: Music through Lavalink

Status: accepted (approved by the owner, 2026-12-26)

- Audio runs in **Lavalink** on its own Docker network; the YouTube plugin provides search and playback.
  The owner accepted that YouTube playback risks breaking YouTube's terms and may stop working.
- The client now requests `GuildVoiceStates` (not privileged) to know which voice channel a member is in.
- The queue is lavalink-client's per-server queue, not a second one in `core`. `core/music` holds the rules.
- Only https YouTube links and a fixed radio list reach Lavalink, because its `http` source fetches anything.
- The queue is in memory: a bot restart clears it.
