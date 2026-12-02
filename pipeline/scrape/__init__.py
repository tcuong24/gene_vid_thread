"""Cào Threads: parse payload, cào 1 bài, tài khoản, chạy job nhiều bài.

Giữ nguyên tên cũ của `pipeline/scrape.py` để `build.py` không phải sửa import.
"""

from pipeline.scrape.files import load_manual_input, save_input
from pipeline.scrape.parse import extract_shortcode, normalize_payload
from pipeline.scrape.post import login_and_save, scrape_threads

__all__ = ["extract_shortcode", "load_manual_input", "login_and_save", "normalize_payload", "save_input", "scrape_threads"]
