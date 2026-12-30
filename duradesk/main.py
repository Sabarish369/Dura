"""DuraDesk entry point: starts the FastAPI server thread and the GUI.

    python main.py
"""
import sys

sys.coinit_flags = 2  # MTA for comtypes/pywinauto; must run before any pywinauto import

if sys.platform != "win32":
    sys.exit("DuraDesk only runs on Windows (UI Automation).")

import server  # noqa: E402  (imports engine -> sets DPI awareness before Tk exists)
from safety import safety  # noqa: E402


def main() -> int:
    safety.start()
    http_server, thread = server.start_in_thread()
    if not server.wait_started(http_server, thread):
        print(f"ERROR: could not bind {server.HOST}:{server.PORT}. Is another DuraDesk instance running?", file=sys.stderr)
        return 1
    print(f"DuraDesk API listening on http://{server.HOST}:{server.PORT}  (kill switch: Ctrl+Shift+Esc / F12)")
    import gui  # noqa: E402

    gui.run(http_server)
    return 0


if __name__ == "__main__":
    sys.exit(main())
