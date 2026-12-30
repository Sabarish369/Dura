# Dura Desktop

A Windows voice and text assistant for working in a visible browser and controlling desktop apps. Dura can research in split view, transfer an AI response into Google Docs, and work through a checklist. Windows control and visual navigation are in beta.

**[Download Dura for Windows x64 · 236 MB](https://github.com/Sabarish369/Dura/releases/download/v3.2.0-beta.11/Dura-Windows-x64.zip)**

Extract the ZIP and run **Dura.exe**. This is an unsigned beta.

**[All releases](https://github.com/Sabarish369/Dura/releases) · [Build status](https://github.com/Sabarish369/Dura/actions/workflows/windows.yml) · [Report an issue](https://github.com/Sabarish369/Dura/issues)**

## Install on Windows

Use a Windows 11 x64 PC. The portable package includes Electron, DuraDesk with its Python runtime, and the .NET runtime for the Windows helper. It also uses the .NET Framework included with Windows.

1. Open [Releases](https://github.com/Sabarish369/Dura/releases) and expand **Assets** on the newest Windows beta.
2. Download **Dura-Windows-x64.zip**. The automatic **Source code** links are for developers.
3. Right-click the ZIP, choose **Extract All**, and open the extracted **Dura** folder.
4. Double-click **Dura.exe**. Keep the files and folders beside it together. You can pin the app to Start.


If the Windows ZIP is still building, follow [Run from source](#run-from-source) below.

## Quick actions and activity

Press **Ctrl+K** in the open pill or click the list icon. Filter actions by typing, use the arrow keys to select one, and press Enter to edit it. Press Enter again to run it. Escape closes the panel. Click the status beside the Dura logo to see recent steps in the current task.

Try **What is 15% of 240?**, **Convert 10 km to miles**, or **Open GitHub and then open YouTube**. Dura evaluates simple arithmetic and unit conversions locally. For up to five named websites or supported desktop apps, Dura checks the sequence before acting. Additional sites open in new tabs.

The first-run setup uses the animated landscape from [OpenSky](https://github.com/saadkamal/opensky) under the [MIT license](vendor/opensky/LICENSE). The pill, controls and workflow editor use Dura’s interface.

## Teach and replay

Choose **Ctrl+K → Workflows → Teach a workflow**. Enter one action per line, or say **Teach workflow Morning**, give Dura supported launch commands, then say **Review workflow**. Edit the sequence and save it. Say **Run workflow Morning** to review inputs and start a local run. These workflows support up to 16 steps. Desktop steps need desktop control enabled.

For a website, start with a fixed HTTPS destination. Use a visible accessible role and exact name. For example:

```
Open GitHub
Point to button Search
Click button Search -> textbox Search
```

The arrow specifies a control that must appear after the click. Dura asks before clicking. If multiple controls match, choose the numbered target with a unique surrounding label. Dura remembers that context for the workflow. You can also ask **Point to button Search** on an open page.

For a text PDF with a single labeled number, use:

```
Extract Total
Write row {{item}}
```

Dura opens the newest PDF in Downloads and extracts the number locally. Enter a fresh item name and select an open Google Doc. The last table must have two columns named **Item** and **Total**, or the Doc must have no tables. Matching rows are checked before writing. Changing a unique existing value needs confirmation. Scans, ambiguous figures and repeated values need manual review.

After an interruption, choose **Resume checklist** in Workflows. An uncertain click is checked against its expected result before continuing. If a desktop action might already have run and its result is unknown, Dura stops for review. You can discard the checkpoint after checking the app. The workflow editor does not record passwords, messages, or arbitrary keyboard input.

## Reusable Google Docs workflows

1. Open a regular Google Doc in Dura and ask for a comparison table. For example, ask Dura to research two colleges and record the school, tuition and source for each.
2. Review the source, destination, items and columns. Use one item per line and put the unique item name in the first column. Select **Start workflow**.
3. Expand the checklist to see sources and fields that need review. To add a column while working, ask Dura to add it to the existing table. Dura checks every current row before continuing.
4. After a verified run, open **Ctrl+K → Workflows** and name the workflow. To use it again, open the destination Doc, select the saved workflow, enter fresh items and confirm the columns. You can also type or say **Run workflow** followed by its name.

The saved workflow contains the column layout and whether to research each item. The encrypted checkpoint holds the current run, including evidence and verified progress. Private windows do not save workflows or checkpoints.

To resume after an interruption, reopen the original Doc and its original document tab, then choose **Workflows → Resume checklist** or say **Resume checklist**. Dura compares the current tables with the saved readback before continuing. An exact match can recover an interrupted insert, append or column update. A partial or conflicting edit stops for review. Inspect the document before discarding a checkpoint. Discarding removes only the local checkpoint.

Dura keeps one unfinished checklist at a time. Verification checks the visible document contents, so a concurrent edit or a missing clipboard table can require manual review.

## Windows desktop controls

Enable **Allow desktop app and Windows controls** in Settings and bring the intended app forward. These commands use Windows UI Automation locally.

- **Show numbers** labels up to 48 visible, supported controls for 20 seconds. **Click 7** asks you to confirm the target. **Hide numbers** cancels the selection.
- **Point to the Search button in Spotify** highlights an exact match without clicking. **Click the Search button in Spotify** asks for confirmation. If several controls match, select a number.
- Dura checks the window, process, control, position and state again before acting. A changed or covered control needs a fresh selection. If Windows acknowledges a click but the result is unclear, inspect the app before retrying.

This path requires a readable accessibility tree. Protected windows, incomplete privacy scans and unsupported controls stop the action. F12 cancels the task.

If Dura takes focus, name the app explicitly, for example **Show numbers in Calculator**. An explicitly named or numbered control can use Windows UI Automation while the app is visible in the background. Dura verifies that the control is unobstructed and still belongs to the same window. Run logs show the failure stage and reason without recording the control label.

The window and process identity checks draw on [Freefall’s Windows focus handling](https://github.com/walidboulanouar/freefall/blob/main/src/freefall/act/focus.py).

For an empty Windows text field, try **Type "Hello" in the Search field in Spotify** or **Type "Hello" in the only text field in AppName**. Dura asks you to confirm the field, checks the window and control again, then reads the result locally. The only-field command requires exactly one writable field. A populated field, moved focus, or uncertain readback stops the action. Dura does not automatically retype an uncertain result.

The desktop planner refreshes a changed window or control before acting. It retries planning up to twice, without repeating a dispatched action. The Windows typing checks draw on [Freefall’s local readback](https://github.com/walidboulanouar/freefall/blob/main/clients/windows/src/background.rs#L309).

During voice listening Dura uses a local speech-intent check. If it is unsure, repeat the request starting with **Hey Dura**. Typed commands skip this check. This is a language heuristic, so it can miss a request or misread nearby speech.

## Desktop Live

**Control my computer** or **Share my screen** starts a whole-desktop session. Use the **Control the whole desktop** quick action as an alternative. Dura asks for consent before sharing the combined desktop across all connected displays. **Watch my screen** is view-only. Protected windows are masked, and privacy checks can pause capture.

In a control session, try **Open Calculator**, **Click 5 in Calculator**, **Open Notepad**, **Switch windows**, **Open Start menu**, or **Show desktop**. Dura checks the selected window and control again before acting. Accessible taskbar items can be selected by name. Press **F12** or choose **Stop sharing** to end the feed. Automatic Live control uses the same whole-desktop consent. To restrict sharing to one app, use the explicit window commands below.

Open the Windows app you want to use. In Dura Settings, select **Gemini Live**, add your Gemini key, enable **Allow desktop app and Windows controls**, and set **Send target-window screenshots to Gemini** to **Ask per task** or **Always allow**. Save your settings.

- Ordinary commands such as **Click the plus button in Calculator**, **Open Calculator and click 5**, or **Scroll down in File Explorer** start Live control automatically when the settings above are enabled. Confirm desktop sharing to begin. For a foreground app you can simply say **Click the Search button**. Dura uses its existing local tools for app launches, system controls, messaging, and document workflows.
- Say or type **Watch Calculator live** to ask questions about the visible app. A direct action request during a watch session asks for permission to enable local control.
- Say or type **Control Calculator live** to request individual actions such as **Click the plus button**. For another app, use its name or Windows process name. You can also start either Calculator session from Quick actions.
- Confirm the window before sharing. The indicator shows Connecting, Capturing, then the number of frames sent to the socket. Dura keeps a single Windows Graphics Capture session open for up to 60 seconds. It sends new frames of that app to Gemini at up to one JPEG per second. The count can pause while the app is still. No video file is saved. Visible information can include personal messages. The microphone follows Dura's mute setting. A new session requires fresh consent.
- Control mode highlights the intended target. Ask mode confirms each action. Trusted mode allows uniquely matched ordinary actions after window consent. Model-selected coordinates and right or double clicks still require confirmation. It supports named controls, empty accessible text fields, scrolling and selected navigation keys. The two digits on the image identify its frame. Stale frames and changed targets are rejected. If Dura reports an uncertain result, inspect the app before repeating the request.
- Select **Stop sharing**, say **Stop sharing** or press **F12** to end the session. Disconnection, a protected window or a failed privacy check also stops sharing.

Live sharing requires a running, visible, readable Windows app. Browser tasks use Dura's browser tools. Use the normal desktop commands below for multi-step tasks and messaging.

## DuraDesk desktop control

Enable **Allow desktop app and Windows controls** in Settings. Dura starts DuraDesk on the first desktop command. Speak or type the same instructions. Press **F12** or **Ctrl+Alt+Shift+D** to stop. Physical mouse movement or a click during an action also stops the task.

- **Open Calculator and compute 12 × 3** reads the display after each key.
- **Open Notepad, write a shopping list with tea and milk and save it** saves a new text file in Documents and opens it. If you leave out the items, Dura asks for them.
- **Find my latest downloaded PDF and open it** checks the Downloads folder and verifies the viewer window.
- **Open WhatsApp and find John** searches for a unique match and checks the chat header. **Send Alex a WhatsApp message saying I'm coming** requires confirmation showing the recipient and exact message.
- **Draft a reply to this conversation** requires an active WhatsApp chat and a readable incoming message. Dura uses local Ollama or asks before sharing the message with Gemini.
- **List open windows** or **Inspect the controls in Calculator** shows accessible controls.

The bundled service uses a per-process token on loopback port 8765. When an older standalone DuraDesk already occupies the port, Dura checks that service and starts its own authenticated worker on a free loopback port. Resume a paused standalone service in its GUI before starting another task.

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
- **Ask** prompts for pointer control, file moves, and snapping. **Trusted** allows routine controls. **Full drive** can also open supported downloads. Sending messages, moving files, closing windows and other sensitive actions require confirmation.
- Screenshot sharing is separate. **Ask per task** is the default. Screenshots can include private messages. Gemini vision also receives open app process names. Choose **Never** to disable cloud desktop screenshots.
- Keep credentials and payment details out of prompts. Complete private steps yourself. Review exported logs before sharing them.

## Run from source

Install [Node.js 24 x64](https://nodejs.org/en/download) with npm, [Python 3.12 x64](https://www.python.org/downloads/windows/) and the [.NET 8 SDK x64](https://dotnet.microsoft.com/download/dotnet/8.0). Reopen your terminal after installing them.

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

Run the offline desktop checks with `node checks/desk.cjs` and `duradesk\.venv\Scripts\python.exe -B checks/desk_messaging.py`. These checks use simulated contacts and never send real messages.

Third-party license and attribution files are under [vendor](vendor/). Personal wake-word model files are excluded from the repository.
