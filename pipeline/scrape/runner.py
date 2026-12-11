"""Chạy một job cào: gom ứng viên → lọc → mở từng bài → ghi DB → cập nhật job_runs sau mỗi bài.

Chạy như tiến trình con của server (`python -m pipeline.scrape run-job <id> --run-id <rid>`) hoặc tay từ CLI.
Mỗi dòng in ra là một dòng log trên app. Bị huỷ giữa chừng → số đã đếm vẫn còn trong job_runs.
"""

from __future__ import annotations

import asyncio
from typing import Any, Callable

from pipeline import db
from pipeline.db import jobs as db_jobs
from pipeline.db.accounts import set_account_status, touch_account_used
from pipeline.paths import DATA_DIR, rel
from pipeline.scrape.browser import LoginWall, dump_debug, pause, session_browser, visit
from pipeline.scrape.media import save_scraped_media
from pipeline.scrape.parse import normalize_payload
from pipeline.scrape.sources import discover

Log = Callable[[str], None]
DEBUG_DIR = DATA_DIR / "debug"


def _print(msg: str) -> None:
    print(msg, flush=True)


def _fails_filter(job: dict[str, Any], likes: int | None, replies: int | None) -> str | None:
    """Lý do không đạt lọc (None = đạt hoặc chưa biết số liệu). Job dán link: lấy đúng bài đã dán, không lọc."""
    if job["source"] == "urls":
        return None
    if likes is not None and likes < job["min_likes"]:
        return f"{likes} like < {job['min_likes']}"
    if replies is not None and replies < job["min_comments"]:
        return f"{replies} comment < {job['min_comments']}"
    return None


def _filter_label(job: dict[str, Any]) -> str:
    if job["source"] == "urls":
        return "không lọc tương tác"
    return f"≥{job['min_likes']} like, ≥{job['min_comments']} comment"


class _Run:
    def __init__(self, conn: Any, job: dict[str, Any], run_id: int, log: Log) -> None:
        self.conn, self.job, self.run_id, self.log = conn, job, run_id, log
        self.counts = {"posts_seen": 0, "posts_new": 0, "posts_skipped": 0, "errors": 0}

    def save_progress(self) -> None:
        db_jobs.update_job_run(self.conn, self.run_id, **self.counts)

    async def pause(self) -> None:
        await pause(self.job["delay_min_s"], self.job["delay_max_s"])

    async def process(self, context: Any, cand: dict[str, Any], account: dict[str, Any]) -> None:
        """Một ứng viên. LoginWall để lọt ra ngoài (runner đổi tài khoản); lỗi khác → đếm errors, ghi 'Cào lỗi'."""
        job, n = self.job, self.counts["posts_seen"] + 1
        self.counts["posts_seen"] = n
        tag = f"Bài {n} (@{cand['author'] or '?'}/{cand['code']})"
        if job["skip_existing"] and db_jobs.post_exists(self.conn, cand["code"]):
            self.counts["posts_skipped"] += 1
            self.log(f"{tag}: đã có trong kho → bỏ qua")
            return
        reason = _fails_filter(job, cand["likes"], cand["reply_count"])
        if reason:
            self.log(f"{tag}: không đạt lọc ({reason})")
            return

        await self.pause()
        scrape_id = db.start_scrape(self.conn, url=cand["url"], engine="playwright", used_session=True,
                                    job_run_id=self.run_id, account_id=account["id"])
        payloads: list[Any] = []
        try:
            page = await visit(context, cand["url"], scrolls=job["scroll_count"], timeout_s=job["timeout_s"])
            payloads = page.payloads
            data = normalize_payload(payloads, shortcode=cand["code"], max_comments=None)
        except LoginWall:
            db.finish_scrape(self.conn, scrape_id, status="failed", error="Gặp trang đăng nhập")
            raise
        except Exception as exc:  # noqa: BLE001 — lỗi một bài không dừng cả lượt
            self._record_failure(scrape_id, cand, payloads, f"{type(exc).__name__}: {exc}")
            self.log(f"{tag}: lỗi — {exc}")
            return

        meta = data["_scrape"]
        reason = _fails_filter(job, data["post"]["likes"], meta["reply_count"] if meta["reply_count"] is not None
                               else len(data["comments"]))
        if reason:
            db.finish_scrape(self.conn, scrape_id, status="ok", payload_count=meta["payload_count"],
                             reply_count_seen=meta["reply_count"], comments_found=len(data["comments"]),
                             error=f"Không đạt lọc: {reason}")
            self.log(f"{tag}: không đạt lọc sau khi mở ({reason})")
            return

        post_id = db.upsert_post(
            self.conn, shortcode=cand["code"], url=cand["url"], author=data["post"]["author"],
            text_raw=data["post"]["text"], likes=data["post"]["likes"], reply_count=meta["reply_count"],
            scraped=True, posted_at=meta["posted_at"], job_run_id=self.run_id,
        )
        db.upsert_comments(self.conn, post_id=post_id, scrape_id=scrape_id, comments=data["comments"])
        # Phần tự nối + ảnh (tải ngay, link CDN hết hạn)
        await save_scraped_media(self.conn, post_id=post_id, shortcode=cand["code"], data=data, context=context,
                                 log=self.log)
        db_jobs.set_category_if_empty(self.conn, post_id, job["category"])
        db.finish_scrape(self.conn, scrape_id, status="ok", post_id=post_id, payload_count=meta["payload_count"],
                         reply_count_seen=meta["reply_count"], comments_found=len(data["comments"]))
        self.counts["posts_new"] += 1
        self.log(f"{tag}: đạt lọc → vào kho, {len(data['comments'])} comment "
                 f"({data['post']['likes']} like, Threads báo {meta['reply_count'] if meta['reply_count'] is not None else '?'})")

    def _record_failure(self, scrape_id: int, cand: dict[str, Any], payloads: list[Any], error: str) -> None:
        self.counts["errors"] += 1
        dump = DEBUG_DIR / f"run{self.run_id}_{cand['code']}.json"
        dump_debug(dump, payloads, error)
        post_id = None
        if cand.get("text"):
            # Có thông tin từ trang danh sách → bài vẫn vào kho với trạng thái "Cào lỗi" để nhập tay
            post_id = db.upsert_post(
                self.conn, shortcode=cand["code"], url=cand["url"], author=cand["author"] or "unknown",
                text_raw=cand["text"], likes=cand["likes"] or 0, reply_count=cand["reply_count"], scraped=False,
                posted_at=cand["posted_at"], job_run_id=self.run_id,
            )
        db.finish_scrape(self.conn, scrape_id, status="failed", post_id=post_id, debug_dump_rel=rel(dump), error=error)


async def run_job(job_id: int, run_id: int, *, log: Log = _print) -> dict[str, int]:
    conn = db.connect()
    job = db_jobs.get_job(conn, job_id)
    if job is None:
        raise ValueError(f"Không có job cào {job_id}")
    accounts = db_jobs.accounts_for_job(conn, job)
    if not accounts:
        raise RuntimeError("Không có tài khoản nào dùng được (cần bật + đã đăng nhập, status ok).")
    run = _Run(conn, job, run_id, log)
    log(f"Job “{job['name']}” · nguồn {job['source']} · tối đa {job['max_posts']} bài mới · "
        f"{_filter_label(job)}")

    candidates: list[dict[str, Any]] | None = None
    idx = 0
    used: list[str] = []
    for i, acc in enumerate(accounts):
        used.append(acc["handle"])
        db_jobs.update_job_run(conn, run_id, accounts_used=" → ".join(used))
        log(f"Dùng @{acc['handle']}" + (" (xoay vòng)" if not job["account"] else ""))
        try:
            async with session_browser(acc, headless=job["headless"]) as context:
                if candidates is None:
                    candidates = await discover(context, job, log=log, pause_fn=run.pause)
                    log(f"Tổng {len(candidates)} bài ứng viên")
                while idx < len(candidates) and run.counts["posts_new"] < job["max_posts"]:
                    before = dict(run.counts)
                    try:
                        await run.process(context, candidates[idx], acc)
                    except LoginWall:
                        run.counts = before  # bài này làm lại với tài khoản sau
                        raise
                    idx += 1
                    run.save_progress()
            touch_account_used(conn, acc["id"])
            break
        except LoginWall as wall:
            set_account_status(conn, acc["handle"], wall.status, error=f"Gặp khi cào: {wall.url}", checked=False)
            more = i + 1 < len(accounts)
            log(f"@{acc['handle']}: {wall.status} ({wall.url})" + (" → đổi tài khoản" if more else ""))
            if not more:
                run.save_progress()
                raise RuntimeError(f"Hết tài khoản dùng được (@{acc['handle']} {wall.status}).") from wall
    run.save_progress()
    c = run.counts
    log(f"Xong lượt: xét {c['posts_seen']} bài, {c['posts_new']} bài mới, {c['posts_skipped']} đã có, {c['errors']} lỗi.")
    return c


def main(job_id: int, run_id: int | None) -> int:
    """Chạy job; tự tạo job_runs nếu chưa có run_id (gọi tay từ CLI). Trả exit code."""
    conn = db.connect()
    job = db_jobs.get_job(conn, job_id)
    if job is None:
        _print(f"Không có job cào {job_id}")
        return 1
    if run_id is None:
        run_id = db_jobs.start_job_run(conn, job)
    try:
        counts = asyncio.run(run_job(job_id, run_id))
    except KeyboardInterrupt:
        db_jobs.update_job_run(conn, run_id, status="cancelled", finished_at=db.now_iso())
        return 130
    except Exception as exc:  # noqa: BLE001
        _print(f"Lượt chạy thất bại: {exc}")
        db_jobs.update_job_run(conn, run_id, status="failed", error=str(exc), finished_at=db.now_iso())
        return 1
    db_jobs.finish_job_run(conn, run_id, status="ok", **counts)
    return 0


if __name__ == "__main__":
    # Job theo user / từ khoá lọc like + comment; job dán link thì lấy đúng bài đã dán
    base = {"min_likes": 100, "min_comments": 3}
    for src in ("feed", "users", "search"):
        assert _fails_filter({**base, "source": src}, 14, 9) == "14 like < 100", src
        assert _fails_filter({**base, "source": src}, 200, 0) == "0 comment < 3", src
        assert _fails_filter({**base, "source": src}, None, None) is None, src
    assert _fails_filter({**base, "source": "urls"}, 14, 0) is None
    assert "like" not in _filter_label({**base, "source": "urls"}) and "≥100 like" in _filter_label({**base, "source": "feed"})
    print("runner.py smoke ok")
