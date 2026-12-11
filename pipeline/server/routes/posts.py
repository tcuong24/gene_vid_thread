"""Bài trong kho + danh mục: /api/posts, /api/categories."""

from __future__ import annotations

import re
from http import HTTPStatus
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from pipeline import db
from pipeline.db import posts as db_posts
from pipeline.paths import MEDIA_DIR
from pipeline.server.common import ApiError, _db_call, _q_enum, _q_int, _validation_message

CATEGORY_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")


def list_posts(qs: dict[str, list[str]]) -> dict[str, Any]:
    return _db_call(
        db_posts.list_posts,
        q=(qs.get("q") or [""])[0][:200],
        status=_q_enum(qs, "status", ("all", "fresh", "project", "error"), "all"),
        min_likes=_q_int(qs, "min_likes", 0),
        period=_q_enum(qs, "period", ("all", "today", "7d", "30d"), "all"),
        sort=_q_enum(qs, "sort", ("newest", "likes", "comments"), "newest"),
        category=(qs.get("category") or ["all"])[0] or "all",
        include_hidden=(qs.get("hidden") or ["0"])[0] == "1",
        page=_q_int(qs, "page", 1, 1),
        page_size=_q_int(qs, "page_size", 20, 1, 100),
    )


def get_post(post_id: int) -> dict[str, Any]:
    post = _db_call(db_posts.get_post, post_id)
    if post is None:
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có bài {post_id}")
    return post


def update_post(post_id: int, body: dict[str, Any]) -> dict[str, Any]:
    kwargs: dict[str, Any] = {}
    if "category" in body:
        cat = body["category"]
        if cat is not None and not isinstance(cat, str):
            raise ApiError(HTTPStatus.BAD_REQUEST, '`category` phải là slug, "none" hoặc null')
        kwargs["category"] = cat
    if "hidden" in body:
        if not isinstance(body["hidden"], bool):
            raise ApiError(HTTPStatus.BAD_REQUEST, "`hidden` phải là true/false")
        kwargs["hidden"] = body["hidden"]
    if not kwargs:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Cần `category` và/hoặc `hidden`")
    if not _db_call(db_posts.update_post, post_id, **kwargs):
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có bài {post_id}")
    return get_post(post_id)


def set_picks(post_id: int, body: dict[str, Any]) -> dict[str, Any]:
    """Chọn / loại comment bằng tay; lần build sau (--post) dùng lựa chọn này."""
    try:
        data = db_posts.PicksIn.model_validate(body)
    except ValidationError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, _validation_message(exc)) from exc
    if not _db_call(db_posts.set_picks, post_id, data):
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có bài {post_id}")
    return get_post(post_id)


def set_part_excluded(post_id: int, idx: int, body: dict[str, Any]) -> dict[str, Any]:
    """PUT /api/posts/<id>/parts/<idx> {excluded}: loại / lấy lại một phần tự nối (build sau mới áp dụng)."""
    excluded = body.get("excluded")
    if not isinstance(excluded, bool):
        raise ApiError(HTTPStatus.BAD_REQUEST, "`excluded` phải là true/false")
    if not _db_call(db.set_part_excluded, post_id, idx, excluded):
        raise ApiError(HTTPStatus.NOT_FOUND, f"Bài {post_id} không có phần {idx}")
    return {"ok": True}


_MEDIA_NAME = re.compile(r"[A-Za-z0-9_-]+")
_MEDIA_FILE = re.compile(r"[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|heic)")
_MEDIA_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "heic": "image/heic"}


def media_file(shortcode: str, name: str) -> tuple[Path, str]:
    """GET /api/media/<shortcode>/<file>: ảnh bài đã tải trong `data/media/` (chỉ tên an toàn, không `..`)."""
    if not _MEDIA_NAME.fullmatch(shortcode) or not (m := _MEDIA_FILE.fullmatch(name)):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Tên ảnh không hợp lệ")
    path = MEDIA_DIR / shortcode / name
    if not path.is_file():
        raise ApiError(HTTPStatus.NOT_FOUND, f"Không có ảnh {shortcode}/{name}")
    return path, _MEDIA_TYPES[m.group(1).lower()]


def create_manual_post(body: dict[str, Any]) -> dict[str, Any]:
    try:
        data = db_posts.ManualPost.model_validate(body)
    except ValidationError as exc:
        raise ApiError(HTTPStatus.BAD_REQUEST, _validation_message(exc)) from exc
    return _db_call(db_posts.create_manual_post, data)


def create_category(body: dict[str, Any]) -> dict[str, Any]:
    slug, name = body.get("slug"), body.get("name")
    if not isinstance(slug, str) or not CATEGORY_SLUG_RE.match(slug) or slug == "none":
        raise ApiError(HTTPStatus.BAD_REQUEST, '`slug` chỉ gồm a-z, 0-9, "-" (tối đa 40, khác "none")')
    if not isinstance(name, str) or not name.strip() or len(name) > 60:
        raise ApiError(HTTPStatus.BAD_REQUEST, "`name` không được rỗng (tối đa 60 ký tự)")
    desc = body.get("description")
    _db_call(db.add_category, slug, name.strip(), desc if isinstance(desc, str) else None)
    return next(c for c in _db_call(db_posts.list_categories) if c["slug"] == slug)


def start_post_video(post_id: int, body: dict[str, Any]) -> dict[str, Any]:
    """"Tạo video từ bài này": build.py --post <id> vào project mới / có sẵn → job build (log qua SSE)."""
    from pipeline.server.routes import projects

    project = body.get("project")
    if not isinstance(project, str):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Thiếu `project`")
    project = projects._check_project(project.strip())
    get_post(post_id)  # 404 nếu không có bài
    opts = {k: body[k] for k in ("max_comments", "post_voice", "comment_voice", "gap", "draft") if k in body}
    job = projects.start_build(project, {**opts, "post_id": post_id})
    job.meta.update({"post_id": post_id})
    return job.info()

