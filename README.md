# Dura Desktop

Dura is a Windows desktop assistant with a voice interface, browser automation, and a local Windows accessibility helper. The desktop controls are in beta.

## Run from source

Use Windows PowerShell with Node.js, the .NET 8 SDK, and .NET Framework 4.8 installed. Run these commands at the repository root.

```powershell
npm install
dotnet build os_helper/DuraUIA.csproj -c Release
Copy-Item os_helper/bin/Release/net8.0-windows10.0.19041.0/* -Destination os_helper -Force
$fx = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
& "$fx\csc.exe" /target:exe /out:main/DuraGuard.exe /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll "/r:$fx\WPF\UIAutomationClient.dll" "/r:$fx\WPF\UIAutomationTypes.dll" "/r:$fx\WPF\WindowsBase.dll" main/GuardPhase2.cs main/Privacy.cs main/Volume.cs
npm start
```

Configure your provider and microphone in Dura Settings. Keep API keys, profiles, personal wake-word models, and run logs out of Git. Third-party notices are included in the vendor directories.
