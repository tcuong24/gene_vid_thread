"""Tài khoản Threads: /api/accounts (session ở data/sessions/)."""

from __future__ import annotations

import asyncio
import sys
from http import HTTPStatus
from typing import Any

from pipeline import db
from pipeline.db import accounts as db_accounts
from pipeline.paths import ROOT
from pipeline.scrape import accounts as scrape_accounts
from pipeline.server.common import ApiError
from pipeline.server.jobs import Job, _running_job, _start_job, inline_job


# Khoá job theo tài khoản: login / check / xoá cùng một tài khoản không chạy chồng
def _account_key(handle: str) -> str:
    return f"account:{handle}"


def _account_or_404(conn: Any, raw: str) -> dict[str, Any]:
    try:
        acc = db_accounts.get_account(conn, raw)
    except ValueError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
    if acc is None:
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có tài khoản @{raw.lstrip('@')}")
    return acc


def _with_job(acc: dict[str, Any]) -> dict[str, Any]:
    job = _running_job(_account_key(acc["handle"]))
    return {**acc, "job": job.info() if job else None}


def list_accounts() -> list[dict[str, Any]]:
    c = db.connect()
    try:
        return [_with_job(a) for a in db_accounts.list_accounts(c)]
    finally:
        c.close()


def create_account(body: dict[str, Any]) -> dict[str, Any]:
    handle = body.get("handle")
    if not isinstance(handle, str):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Thiếu `handle`")
    c = db.connect()
    try:
        try:
            h = db_accounts.normalize_handle(handle)
        except ValueError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
        if db_accounts.get_account(c, h) is not None:
            raise ApiError(HTTPStatus.CONFLICT, f"Tài khoản @{h} đã có")
        return _with_job(db_accounts.add_account(c, h))
    finally:
        c.close()


def update_account(raw: str, body: dict[str, Any]) -> dict[str, Any]:
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Chỉ đổi được `enabled` (true/false)")
    c = db.connect()
    try:
        acc = _account_or_404(c, raw)
        return _with_job(db_accounts.set_account_enabled(c, acc["handle"], enabled))
    finally:
        c.close()


def remove_account(raw: str) -> dict[str, Any]:
    c = db.connect()
    try:
        acc = _account_or_404(c, raw)
    finally:
        c.close()
    if _running_job(_account_key(acc["handle"])) is not None:
        raise ApiError(HTTPStatus.CONFLICT, f"@{acc['handle']} đang đăng nhập / kiểm tra")
    return scrape_accounts.remove(acc["handle"])


def start_account_login(raw: str) -> Job:
    """Mở Chrome có giao diện trên máy chạy server; người dùng tự đăng nhập, log đi qua SSE."""
    c = db.connect()
    try:
        acc = _account_or_404(c, raw)
    finally:
        c.close()
    cmd = [sys.executable, "-m", "pipeline.scrape.accounts", "login", acc["handle"]]
    return _start_job(_account_key(acc["handle"]), "login", [(cmd, ROOT)])


def check_account(raw: str) -> dict[str, Any]:
    """Chạy đồng bộ (~5–10s, Chrome ẩn); login / xoá cùng tài khoản trong lúc này nhận 409."""
    c = db.connect()
    try:
        acc = _account_or_404(c, raw)
    finally:
        c.close()
    with inline_job(_account_key(acc["handle"]), "check") as job:
        result = asyncio.run(scrape_accounts.check(acc["handle"], log=job.push))
    return _with_job(result)
