# League of Legends Coach

### [⬇ Download Windows Installer (`League-of-Legends-Coach-Setup.exe`)](https://github.com/dimojoo/league-of-legends-coach/releases/latest/download/League-of-Legends-Coach-Setup.exe)

> **No Node.js or local building required!** Click the link above to download the prebuilt Windows x64 installer directly from GitHub, or double-click **`Install League of Legends Coach.cmd`** if you downloaded this repository as a ZIP.
>
> Includes Desktop & Start Menu shortcuts, a full Windows Uninstaller in **Settings → Installed Apps**, and automatic background updates.

---

## Features

- **In-App MP4 Highlight Player** — Watch your Opening, Kills, Deaths, and Teamfights directly inside the Hextech-styled desktop window without scrubbing full games.
- **Direct "What Went Right" & "Mistake" Coaching Verdicts** — Evaluates post-kill overstays, 1vX collapses, exact teamfight win/loss tallies, lane CS/gold leads, grey-screen percentage, damage share, and Control Ward usage instead of asking vague questions.
- **Live OP.GG & Lolalytics Data Enrichment** — Automatically pulls your live Ranked Tier & LP, Season Champion Pool, per-match OP Score & lobby rank, Control Ward count, meta Core Build/Runes/Skill Order, and lane counter-play advice (no Riot API key needed).
- **Automatic Live Match GPU Recorder** — Captures live games with hardware GPU encoding (**NVIDIA NVENC**, **AMD AMF**, **Intel QuickSync**, **MediaFoundation**, or CPU fallback), slices highlight `.mp4` clips right after the match, and deletes the raw temp file. Clips never expire on patch day.
- **Off-Screen Background Past-Replay Converter (`.rofl` → `.mp4`)** — Auto-launches League if closed, renders past current-patch `.rofl` replays in a tucked off-screen 720p background window without hijacking fullscreen/ultrawide monitors, and restores your exact `Config/game.cfg` afterward.
- **Dedicated `config.json` & Built-in Auto-Updater** — Human-editable configuration file plus differential background updates via GitHub Releases.

---

## For Developers (Optional Source Build)

Only needed if you are modifying the source code:

```powershell
npm install
npm test
npm start
npm run package
```

## Disclaimer

League of Legends Coach is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
