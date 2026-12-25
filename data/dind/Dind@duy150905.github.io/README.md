# Dind

Dynamic Island cho GNOME Shell: viên thuốc trên top bar, bấm để phóng to.

## Tính năng
- Tab Nhạc: điều khiển trình phát MPRIS, tua bài, lời đồng bộ từ lrclib.net.
- Tab Thông báo.
- Tab Lịch: gộp nhiều lịch trình vào một lưới tháng; nút bút chì để thêm/xoá. Liên kết lịch ngoài bằng link iCal (https/webcal) hoặc file `.ics`, chỉ đọc, tải lại khi mở tab nếu bản lưu cũ hơn 30 phút. Dữ liệu ở `~/.local/share/dind/`.
- Tab Khay file: Ctrl+C file rồi bấm Dán; bấm dòng để mở, nút chép để Ctrl+V nơi khác. Nút cửa sổ mở khay GTK4 để kéo thả (cần `gjs`). Chỉ lưu đường dẫn trong `~/.local/share/dind/shelf.json`.
- Nền mờ khi có Blur My Shell.

## Yêu cầu
- GNOME Shell 49, 50 hoặc 51, libsoup 3.
- Tuỳ chọn: [Blur My Shell](https://github.com/aunetx/blur-my-shell); script `~/.local/bin/mactahoe-widgets`.

## Cài đặt
Chạy trong thư mục chứa file này:

```sh
dest="$HOME/.local/share/gnome-shell/extensions/Dind@duy150905.github.io"
mkdir -p "$dest"
cp -r . "$dest"
glib-compile-schemas "$dest/schemas"
```

Đăng xuất rồi đăng nhập lại, sau đó:

```sh
gnome-extensions enable Dind@duy150905.github.io
```

## Sử dụng
- Bấm vào đảo để mở; bấm ra ngoài hoặc nhấn Esc để thu lại.
- Cuộn để đổi tab.
- Nút cuốn sổ trong tab Nhạc bật/tắt chế độ có lời.

## Quyền riêng tư và cache
Khi bật lời bài hát, tên bài, ca sĩ, album và thời lượng được gửi đến lrclib.net.
Ảnh bìa và lời được lưu ở `~/.cache/dind`; file cũ hơn 90 ngày bị xoá khi extension khởi động.

## Gỡ lỗi
Đặt `DEBUG = true` trong `island.js` hoặc `media.js`, đăng nhập lại, rồi chạy:

```sh
journalctl -f /usr/bin/gnome-shell
```

## Giấy phép
[GPL-3.0-or-later](LICENSE). Copyright (C) 2026 duy150905.
