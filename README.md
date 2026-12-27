# Dura Desktop

A Windows voice and text assistant for working in a visible browser and controlling desktop apps. Dura can research in split view, transfer an AI response into Google Docs, and work through a checklist. Windows control and visual navigation are in beta.

**[Download Dura for Windows x64 · 236 MB](https://github.com/Sabarish369/Dura/releases/download/v3.2.0-beta.11/Dura-Windows-x64.zip)**

Extract the ZIP and run **Dura.exe**. This is an unsigned beta.

**[All releases](https://github.com/Sabarish369/Dura/releases) · [Build status](https://github.com/Sabarish369/Dura/actions/workflows/windows.yml) · [Report an issue](https://github.com/Sabarish369/Dura/issues)**

## Install on Windows

Use a Windows 11 x64 PC. The portable package includes Electron and the .NET runtime for the Windows helper. It also uses the .NET Framework included with Windows.

1. Open [Releases](https://github.com/Sabarish369/Dura/releases) and expand **Assets** on the newest Windows beta.
2. Download **Dura-Windows-x64.zip**. The automatic **Source code** links are for developers.
3. Right-click the ZIP, choose **Extract All**, and open the extracted **Dura** folder.
4. Double-click **Dura.exe**. Keep the files and folders beside it together. You can pin the app to Start.

The beta is unsigned. Windows may show a publisher warning. Only use downloads you trust. To compare your download with the published checksum, run `Get-FileHash .\Dura-Windows-x64.zip -Algorithm SHA256` in PowerShell in the download folder and compare the result with the release’s .sha256 file.

If the Windows ZIP is still building, follow [Run from source](#run-from-source) below.

## First launch

Press **Alt+D** to open the pill, then click the gear. If no provider is configured, Settings may open automatically.

| What you want | What to configure |
| --- | --- |
| Voice and browser tasks | Choose **Gemini Live**, paste your own [Gemini API key](https://aistudio.google.com/apikey), save, and allow microphone access. Provider quotas and charges may apply. |
| Text requests | Choose Gemini REST with a key, or start [Ollama](https://ollama.com/download/windows), install a model with `ollama pull llama3.2`, and select that model in Settings. |
| Google Docs | Use the Electron browser and sign in to Google in Dura. A login in another browser may use a different profile. |
| Windows apps | Enable **Allow desktop app and Windows controls**. Start with **Ask** and save. Visual navigation requires a Gemini key and permission to send target-window screenshots. |

Try **Open GitHub**, **Open YouTube in a new tab**, or **Open Calculator**. For desktop navigation, try **Open WhatsApp and search for Alex** with WhatsApp installed. Complex sites and apps may still require manual input.

## Control and privacy

- **Alt+D** summons Dura or stops the active task. **Ctrl+Alt+Shift+D** is the emergency stop. The stop icon also ends the session.
- **Ask** prompts for pointer control, file moves, and snapping. **Trusted** allows routine controls, including sending messages and moving files. **Full drive** can also close windows, delete items, and open supported downloads. These choices persist until changed.
- Screenshot sharing is separate. **Ask per task** is the default. Screenshots can include private messages. Gemini vision also receives open app process names. Choose **Never** to disable cloud desktop screenshots.
- Keep credentials and payment details out of prompts. Complete private steps yourself. Review exported logs before sharing them.

## Run from source

Install [Node.js 24 x64](https://nodejs.org/en/download) with npm and the [.NET 8 SDK x64](https://dotnet.microsoft.com/download/dotnet/8.0). Reopen your terminal after installing them.

**Without Git**, [download the source ZIP](https://github.com/Sabarish369/Dura/archive/refs/heads/main.zip), extract it, and double-click **Start Dura.cmd**. On first launch it downloads dependencies, compiles the Windows helpers and runs the app. Internet access is required.

**With Git**, run these commands in PowerShell.

```powershell
git clone https://github.com/Sabarish369/Dura.git
cd Dura
npm.cmd ci --include=dev
npm.cmd run setup
npm.cmd start
```

To create a portable ZIP from a clean checkout, run `npm.cmd ci --include=dev` followed by `npm.cmd run setup -- -Portable`. The ZIP and SHA-256 checksum appear in `dist`. The release workflow also builds these files on version tags.

## Updating and troubleshooting

- **Update** — choose Settings → Quit Dura, extract the new release into a fresh folder, and start the new Dura.exe. Avoid mixing files from different versions.
- **Nothing appears** — check for a running instance, press Alt+D, and make sure you extracted the full archive. If another app owns the shortcut, use the pill.
- **No voice** — check the selected provider, key, quota and Windows Settings → Privacy & security → Microphone → Let desktop apps access your microphone.
- **Desktop helper unavailable** — check that desktop control is enabled. For a source build, quit Dura and rerun `npm.cmd run setup` from the repository root.
- **A step fails** — include the app version, Windows version, exact command, expected outcome and a reviewed, redacted log in a [bug report](https://github.com/Sabarish369/Dura/issues/new). Never include API keys or browser profiles.

Third-party license and attribution files are under [vendor](vendor/). Personal wake-word model files are excluded from the repository.
