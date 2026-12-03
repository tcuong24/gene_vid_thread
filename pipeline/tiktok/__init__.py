"""Tải video TikTok từ link: đăng nhập Chrome → mở từng link → tải MP4 + caption.

Chỉ nói chuyện với tiktok.com và CDN của TikTok (không dịch vụ bên thứ ba). Không thêm thư viện:
Playwright (đã có) mở trang, `urllib` tải luồng; yt-dlp chỉ là lớp dự phòng cuối nếu máy đã cài.

  session.py  đăng nhập / trạng thái / đăng xuất (data/tiktok_session.json)
  fetch.py    kiểm tra link, bóc itemStruct, tải luồng MP4, cookie cho yt-dlp (không cần trình duyệt → dễ kiểm thử)
  state.py    kết quả lượt tải ghi ra data/tiktok_run.json cho app đọc
  runner.py   vòng lặp từng link, 3 lớp tải
CLI: python -m pipeline.tiktok {login|status|logout|download}
"""
