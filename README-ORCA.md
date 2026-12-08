# GTA6 AutoClipper Agent as an Orca plugin

> Unofficial fan-made tool: not affiliated with, endorsed by or sponsored by Rockstar Games or Take-Two Interactive. GTA and Grand Theft Auto are their trademarks.

This folder is also an Orca plugin (`orca-plugin.json`, worker in `worker/`). The original repo files are untouched.

Install in Orca: Settings → Plugins → add the community marketplace, search for "GTA 6 AutoClipper Agent", install and approve.
The plugin is a full-access `trusted-worker`: it copies this repo to a working folder, runs `install.sh`, copies the skills into your
agents' skill folders and runs the repo's scripts in Orca terminals. Orca asks before it starts.

Palette commands (type "GTA6"):

| Command | What it does |
|---|---|
| Install or update | Copies the repo to the working copy, runs `install.sh` with `SKIP_SYSTEM=1` in the background (log in `~/.gta6-clipper-orca/install.log`), places the skills |
| Install with system packages (terminal) | Runs `install.sh` in an Orca terminal so apt/brew can ask for your password |
| Status | ffmpeg, python3, venv, yt-dlp, scenedetect, faster-whisper, trendspy, auto-editor, `.env` keys, skills per agent |
| Set up .env from settings | Creates `.env` from `.env.example` (mode 600) and fills the four API keys you typed in the plugin settings |
| Self-test all scripts | Syntax-checks all 14 Python and 6 shell files and runs each shell tool's usage path (no network) |
| Start an agent on one clip job | Starts your agent with the master-guide prompt |
| gtavi tools, blur layout, helpers, auto-editor, yt-dlp, scenedetect | Open a terminal in the working copy with `.env` and the venv loaded and the command typed; add arguments and press Enter |
| Uninstall | Removes only the skill folders this plugin copied. The working copy, `.env` and `jobs/` stay |

Not covered by the plugin: the MCP connectors Zernio, vidIQ and TubeAlfred (add them in your agent), and posting, which still needs your explicit yes.
