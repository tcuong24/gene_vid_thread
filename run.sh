#!/usr/bin/env sh
# Chạy toàn bộ dự án — xem run.js. Ví dụ: ./run.sh app --setup
exec node "$(dirname "$0")/run.js" "$@"
