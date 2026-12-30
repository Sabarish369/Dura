"""Authenticated, loopback-only DuraDesk service for Dura Desktop."""
import os
import sys
import threading

import uvicorn

import server
from safety import safety
from dura_actions import ACTIONS, clear_drafts
import whatsapp

# The standalone GUI retains its original API. Dura's child process only exposes
# the subset needed by the desktop assistant, with no arbitrary shell endpoint.
os.environ["DURA_MANAGED"] = "1"
server.PORT = int(os.environ.get("DURA_DESK_PORT", "8765"))
server._ALLOWED_HOSTS = {f"127.0.0.1:{server.PORT}"}
server.HANDLERS.clear()
server.HANDLERS.update(ACTIONS)
server.HANDLERS.update(whatsapp.ACTIONS)
server.ALIASES.clear()
server.app.router.routes[:] = [
    route for route in server.app.routes if route.path in ("/health", "/execute", "/pause")
]


def watch_parent():
    # The pipe is deliberately held open by the Electron main process.
    sys.stdin.buffer.read(1)
    safety.pause("Dura closed")
    os._exit(0)


if __name__ == "__main__":
    if not os.environ.get("DURADESK_TOKEN") or server.engine.is_admin():
        raise SystemExit("DuraDesk needs a token and a standard Windows session")
    safety.start()
    for listener in safety._listeners:
        listener.wait()
    if len(safety._listeners) != 2 or not all(listener.is_alive() for listener in safety._listeners):
        raise SystemExit("DuraDesk safety listeners unavailable")
    threading.Thread(target=watch_parent, daemon=True).start()
    try:
        uvicorn.run(server.app, host=server.HOST, port=server.PORT, log_level="error",
                    access_log=False, log_config=None, loop="asyncio", http="h11", ws="none")
    finally:
        clear_drafts()
        safety.stop()
