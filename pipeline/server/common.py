"""Lỗi API + tiện ích đọc tham số / gọi DB dùng chung cho các route."""

from __future__ import annotations

import os
import re
from http import HTTPStatus
from typing import Any

from pydantic import ValidationError

from pipeline import db
from pipeline.paths import ROOT

REMOTION_DIR = ROOT / "remotion"
IS_WIN = os.name == "nt"


class ApiError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def _validation_message(exc: ValidationError) -> str:
    parts = []
    for e in exc.errors():
        loc = ".".join(str(x) for x in e["loc"])
        msg = str(e["msg"]).removeprefix("Value error, ")  # lỗi từ validator tự viết
        parts.append(f"{loc}: {msg}" if loc else msg)
    return "; ".join(parts)


def _int_id(raw: str, what: str) -> int:
    if not raw.isdigit():
        raise ApiError(HTTPStatus.BAD_REQUEST, f"{what} phải là số: {raw!r}")
    return int(raw)


def _db_call(fn: Any, *args: Any, **kwargs: Any) -> Any:
    """Mở/đóng kết nối quanh một thao tác; ValueError / ValidationError → 400."""
    c = db.connect()
    try:
        return fn(c, *args, **kwargs)
    except ValidationError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, _validation_message(exc)) from exc
    except ValueError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, str(exc)) from exc
    finally:
        c.close()


def _q_int(qs: dict[str, list[str]], key: str, default: int, lo: int = 0, hi: int = 10**9) -> int:
    raw = (qs.get(key) or [""])[0]
    if raw == "":
        return default
    if not raw.lstrip("-").isdigit():
        raise ApiError(HTTPStatus.BAD_REQUEST, f"`{key}` phải là số")
    return max(lo, min(hi, int(raw)))


def _q_enum(qs: dict[str, list[str]], key: str, allowed: tuple[str, ...], default: str) -> str:
    raw = (qs.get(key) or [default])[0] or default
    if raw not in allowed:
        raise ApiError(HTTPStatus.BAD_REQUEST, f"`{key}` phải là một trong {', '.join(allowed)}")
    return raw
