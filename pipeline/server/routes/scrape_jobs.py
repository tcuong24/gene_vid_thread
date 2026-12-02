"""Job cào: /api/scrape-jobs, /api/job-runs."""

from __future__ import annotations

import sys
from http import HTTPStatus
from typing import Any

from pydantic import ValidationError

from pipeline import db
from pipeline.db import jobs as db_jobs
from pipeline.paths import ROOT
from pipeline.server.common import ApiError, _db_call, _validation_message
from pipeline.server.jobs import Job, _running_job, _start_job

# Mỗi lúc chỉ một lượt cào (một trình duyệt, tránh dồn request vào Threads)
SCRAPE_KEY = "scrape"


def _parse_job(body: dict[str, Any]) -> db_jobs.ScrapeJobIn:
    try:
        return db_jobs.ScrapeJobIn.model_validate(body)
    except ValidationError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, _validation_message(exc)) from exc


def get_scrape_job(job_id: int) -> dict[str, Any]:
    job = _db_call(db_jobs.get_job, job_id)
    if job is None:
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có job cào {job_id}")
    return job


def update_scrape_job(job_id: int, body: dict[str, Any]) -> dict[str, Any]:
    job = _db_call(db_jobs.update_job, job_id, _parse_job(body))
    if job is None:
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có job cào {job_id}")
    return job


def delete_scrape_job(job_id: int) -> dict[str, Any]:
    job = get_scrape_job(job_id)
    _db_call(db_jobs.delete_job, job_id)
    return job


def start_scrape_run(job_id: int) -> dict[str, Any]:
    """Tạo job_runs rồi chạy `python -m pipeline.scrape run-job` làm tiến trình con (log qua /api/jobs/<id>/log)."""
    job = get_scrape_job(job_id)
    busy = _running_job(SCRAPE_KEY)
    if busy is not None:
        raise ApiError(HTTPStatus.CONFLICT, f"Đang có lượt cào khác chạy (job {busy.id}) — chờ xong hoặc huỷ")
    run_id = _db_call(db_jobs.start_job_run, job)
    cmd = [sys.executable, "-m", "pipeline.scrape", "run-job", str(job_id), "--run-id", str(run_id)]

    def on_done(proc_job: Job, status: str, duration_s: float) -> None:
        # Runner tự ghi kết quả khi chạy hết; bị huỷ / chết giữa chừng thì job_runs còn 'running' → đóng ở đây
        c = db.connect()
        try:
            run = db_jobs.get_job_run(c, run_id)
            if run and run["status"] == "running":
                db_jobs.update_job_run(
                    c, run_id, status="cancelled" if status == "cancelled" else "failed",
                    error=None if status == "cancelled" else f"Tiến trình thoát mã {proc_job.code}",
                    finished_at=db.now_iso(),
                )
        finally:
            c.close()

    try:
        proc_job = _start_job(SCRAPE_KEY, "scrape", [(cmd, ROOT)], on_done)
    except ApiError:
        _db_call(db_jobs.update_job_run, run_id, status="failed", error="busy", finished_at=db.now_iso())
        raise
    proc_job.meta.update({"run_id": run_id, "scrape_job_id": job_id})
    return proc_job.info()


def active_scrape() -> dict[str, Any] | None:
    """Lượt cào đang chạy (để app mở lại log sau khi tải lại trang) hoặc null."""
    busy = _running_job(SCRAPE_KEY)
    return busy.info() if busy else None

