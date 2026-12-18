# League of Legends Coach

A standalone Windows desktop coaching, live match recorder, and VOD review app for **League of Legends**, styled after the Hextech League Client.

## Features

- **In-App MP4 Highlight Player** — Watch your Opening, Kills, Deaths, and Teamfights directly inside the app window without manually scrubbing full games.
- **Automatic Live Match GPU Recorder** — Detects live matches via League's local Live Client API (`127.0.0.1:2999`), captures with hardware GPU encoding (**NVIDIA NVENC**, **AMD AMF**, **Intel QuickSync**, **MediaFoundation**, or CPU fallback), slices highlight `.mp4` clips right after the Nexus falls, and cleans up the raw full-game temp file. Clips never expire on patch day.
- **Background Past-Replay Converter (`.rofl` → `.mp4`)** — Converts past current-patch `.rofl` replays in a small off-screen 720p background window without hijacking fullscreen/ultrawide displays, restoring your exact `Config/game.cfg` automatically afterward.
- **Universal Multi-PC Discovery** — Automatically locates League of Legends across any drive via Riot's Windows install metadata and scans both standard and OneDrive-redirected `Documents\League of Legends\Replays` folders.
- **AI Vision Coaching** — Review sampled match frames locally with **Ollama** (`gemma3:4b` default), through a signed-in subscription CLI (**Gemini CLI**, **Claude CLI**, **Codex CLI**), via DPAPI-encrypted API keys, or by copying a ready-made contact sheet for any web chat.
- **Dedicated `config.json` & Built-in Auto-Updater** — Human-editable configuration file plus differential background updates powered by GitHub Releases.

## Download & Install (Windows x64)

Download the latest **`League of Legends Coach Setup X.Y.Z.exe`** from [**GitHub Releases**](https://github.com/dimojoo/league-of-legends-coach/releases/latest).

Includes Desktop & Start Menu shortcuts and a full Windows Uninstaller in **Settings → Installed Apps**.

## Development

```powershell
npm install
npm test
npm start
```

### Build Windows Installer

```powershell
npm run package
```

Outputs `League of Legends Coach Setup <version>.exe`, `.blockmap`, and `latest.yml` in `release/`.

### Publishing a New Release

Bump `"version"` in `package.json`, commit, and push a version tag:

```powershell
git tag v1.1.0
git push origin main --tags
```

The GitHub Actions workflow (`.github/workflows/release.yml`) automatically runs the test suite, builds the Windows NSIS installer + `latest.yml`, and publishes them to GitHub Releases so installed copies auto-update.

## Disclaimer

League of Legends Coach is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
