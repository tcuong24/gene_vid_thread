"""`python -m pipeline.server [--port 8765] [--reload]`."""

import sys

from pipeline.server.reload import child_reloader, supervise

if "--reload" in sys.argv[1:]:
    # Tiến trình cha không import app: code lỗi cú pháp vẫn chờ sửa được
    sys.exit(supervise([a for a in sys.argv[1:] if a != "--reload"]))

reloader = child_reloader()

from pipeline.server.app import main  # noqa: E402

main(reloader)
