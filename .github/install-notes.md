### Which file

| | |
|---|---|
| **Windows** | `…Setup.exe`. If SmartScreen steps in: *More info*, then *Run anyway*. |
| **macOS**, Apple silicon | `darwin-arm64-….zip` |
| **macOS**, Intel | `darwin-x64-….zip` |
| **Debian, Ubuntu** | `….deb`, with `sudo apt install ./<file>` |
| **Fedora, openSUSE** | `….rpm`, with `sudo dnf install ./<file>` |

The macOS app is signed but not notarized by Apple, so the first start is refused. Allow
it under *System Settings → Privacy & Security → Open Anyway*, or run
`xattr -dr com.apple.quarantine /Applications/desktop-audio.app`.
