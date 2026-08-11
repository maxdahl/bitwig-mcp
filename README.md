# Bitwig MCP

Bring AI into your music production workflow. Bitwig MCP connects Claude to Bitwig Studio, letting you have a conversation about your music while Claude reads, creates, and modifies MIDI clips in real-time.

<!-- TODO: Add demo GIF showing a conversation creating a bassline variation -->

## What Can You Do With This?

**Get unstuck.** Staring at an empty clip? Describe what you're going for and let Claude sketch out an idea. It won't be perfect, but it's a starting point — and starting points break writer's block.

**Explore variations.** Have a 2-bar loop you like? Ask Claude to extend it to 8 bars with fills, or create three different variations to try. Keep what works, discard what doesn't.

**Add harmonic richness.** Claude understands music theory. Ask it to add chord extensions, create a counter-melody, or suggest what scale your clip is in.

**Build energy.** Create buildups, add increasingly expressive phrases, design call-and-response patterns — all through natural conversation.

**Learn by doing.** Curious about Euclidean rhythms? Ask Claude to create one and explain the pattern. Want to understand jazz voicings? Have it add some to your progression and break down what it did.

## Example Prompts

These are from real sessions — the kind of back-and-forth that makes this useful:

**Starting from nothing:**
> "I have an empty clip selected. Create a moody 4-bar chord progression in D minor, one chord per bar"

**Extending ideas:**
> "Create an 8-bar bassline from this 2-bar loop. Add increasingly expressive fills at the ends of bars 2, 4, 6, and 8"

**Musical dialogue:**
> "This clip is a short synth phrase — kind of an 'announcer.' Create a 4-bar call-and-response conversation from it"

**Iterating on results:**
> "This variation is too busy. Give me something more restrained but keep the opening phrase intact"

**Harmonic enrichment:**
> "Take this chord progression and make the voicings richer — the last chord should reach higher"

**Expressive dynamics:**
> "The velocity is mapped to filter cutoff. Create a phrase where the velocity arc tells a story — tension building, then resolving"

**Euclidean rhythms:**
> "Track 2 has a drum kit (C1=kick, D1=snare, F#1=hihat). Create a new clip with euclidean patterns: kick on 4/16, hihat on 7/16, snare on the backbeat"

**Analysis:**
> "What key is this clip in? What chords do you see?"

**Quick clip scaffolding:**
> "Create 3 clips at first available empty slots — Intro (4 beats), Verse A (8 beats), and one more (16 beats)"

**Full arrangement sketching:**
> "I have 4 tracks with different instruments. Create 4-8 clips per track that can play in sequence as a complete arrangement"

## Quick Start

You'll need:
- **Bitwig Studio** (the DAW)
- **Claude Desktop** or **Claude Code** (the AI interface)
- **Node.js 18+** (runs the bridge between them)

### 1. Download and Extract

Download the latest release ZIP from [Releases](../../releases) and extract it somewhere convenient.

You'll get:
```
bitwig-mcp-0.8.4/
├── bitwig-mcp.bwextension    # Bitwig extension
├── mcp-server.js            # The bridge (runs on Node.js)
├── config.example.json      # Optional configuration
└── README.md
```

### 2. Install the Bitwig Extension

Copy `bitwig-mcp.bwextension` to your extensions folder:

| Platform | Location |
|----------|----------|
| **Windows** | `%USERPROFILE%\Documents\Bitwig Studio\Extensions\` |
| **macOS** | `~/Documents/Bitwig Studio/Extensions/` |
| **Linux** | `~/Bitwig Studio/Extensions/` |

Then in Bitwig: **Settings → Controllers → + Add Controller → select "mxrd" → Bitwig MCP Bridge**

You should see: *"Bitwig MCP Bridge started on port 8181"*

> **Windows Firewall Note:** On first load, Windows Defender may ask to allow Bitwig Studio network access. The extension uses a local TCP connection (localhost only), so select **"Private networks"** and click **"Allow access"**.
>
> ![Windows Defender Firewall dialog](docs/media/windows-defender-dialog.png)

### 3. Connect Claude

#### Claude Desktop (Recommended for non-developers)

Edit your Claude Desktop config file:

| Platform | Location |
|----------|----------|
| **Windows** | `%APPDATA%\Claude\claude_desktop_config.json` |
| **macOS** | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| **Linux** | `~/.config/Claude/claude_desktop_config.json` |

Add this (create the file if it doesn't exist):

**macOS / Linux:**
```json
{
  "mcpServers": {
    "bitwig": {
      "command": "node",
      "args": ["/full/path/to/mcp-server.js"],
      "transport": "stdio"
    }
  }
}
```

**Windows:**
```json
{
  "mcpServers": {
    "bitwig": {
      "command": "cmd",
      "args": ["/c", "node", "C:\\Users\\YOU\\path\\to\\mcp-server.js"],
      "transport": "stdio"
    }
  }
}
```

Replace the path with the actual location where you extracted the files.

Restart Claude Desktop. You should see a hammer icon indicating MCP tools are available.

#### Claude Code (For developers)

Add to your Claude Code settings (`~/.claude.json` or project's `.claude/settings.json`):

**macOS / Linux:**
```json
{
  "mcpServers": {
    "bitwig": {
      "command": "node",
      "args": ["/full/path/to/mcp-server.js"],
      "transport": "stdio"
    }
  }
}
```

**Windows:**
```json
{
  "mcpServers": {
    "bitwig": {
      "command": "cmd",
      "args": ["/c", "node", "C:\\Users\\YOU\\path\\to\\mcp-server.js"],
      "transport": "stdio"
    }
  }
}
```

### 4. Start Making Music

1. Open Bitwig and create or select a MIDI clip
2. Start a conversation with Claude
3. Ask it to do something with your clip

That's it. Claude can now see what's in your clips and create new musical content.

<!-- TODO: Add GIF showing the full workflow from empty clip to musical idea -->

## Current Limitations

**Clip Launcher / Session View only.** This works with clips in the session/launcher view. Arrangement view is intentionally out of scope — the discrete clip paradigm is better suited for AI-assisted workflows, and you're the one who arranges clips into songs.

**MIDI only.** Audio clips, automation, and mixing are outside the current scope.

**Read and write, not real-time.** Claude can read your clips and write new content, but it's not listening live or generating in real-time as you play.

**Your taste is still required.** Claude will give you ideas — some great, some not. The creative judgment of what works is still yours.

## What's Happening Under the Hood

```
You ←→ Claude ←→ MCP Server ←→ Bitwig Extension ←→ Bitwig Studio
                        (TCP port 8181)
```

Claude talks to a small server that translates requests into commands Bitwig understands. The Bitwig extension exposes clip contents and accepts new notes via a simple protocol.

## Optional Configuration

For custom settings, create a config file:

| Platform | Location |
|----------|----------|
| **Windows** | `%APPDATA%\bitwig-mcp\config.json` |
| **macOS** | `~/Library/Application Support/bitwig-mcp/config.json` |
| **Linux** | `~/.config/bitwig-mcp/config.json` |

```json
{
  "gridResolution": 16
}
```

The `gridResolution` controls note precision (16 = 1/16th notes) — Bitwig quantizes notes to this grid.

See `config.example.json` in the release for all options.

## Troubleshooting

**"Could not connect to Bitwig Studio"**
- Is Bitwig running?
- Is the Bitwig MCP Bridge controller added (Settings → Controllers)?
- Check if the port is reachable: `nc -zv localhost 8181`

**Extension doesn't appear in Bitwig**
- Make sure the `.bwextension` file is in the correct location
- Restart Bitwig
- Check Bitwig's extension console for errors

**Claude doesn't see the MCP tools**
- Verify the path in your config is correct and absolute
- Restart Claude Desktop / reconnect in Claude Code
- Check that Node.js 18+ is installed and in your PATH

## Building from Source

If you want to build from source instead of using the release:

```bash
git clone https://github.com/maxdahl/bitwig-mcp.git
cd bitwig-mcp
./scripts/release.sh 1.0.0
# Output: release/bitwig-mcp-1.0.0.zip
```

Requires: Node.js 18+, Java 11+ (JDK), Gradle 8.x

## License

MIT — see [LICENSE](LICENSE) for details.
