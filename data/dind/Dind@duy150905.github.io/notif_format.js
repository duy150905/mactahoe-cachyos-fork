// Hàm thuần cho tab Thông báo (không phụ thuộc gi/shell nên kiểm thử được bằng gjs).

// Kích thước (px) dùng để tính số hàng hiện được trong chiều cao của đảo
export const ROW_H = 44;
export const CHROME_H = 14 + 30 + 22 + 8;  // padding trên + tiêu đề + chấm tab + padding dưới

/** Bỏ thẻ markup Pango/HTML trong nội dung thông báo và giải mã các thực thể thường gặp. */
export function plainText(text) {
    return String(text ?? '')
        .replace(/<[^>]*>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
        .replace(/\s*\n\s*/g, ' ')
        .trim();
}

/** Thời gian trôi qua bằng tiếng Việt: "vừa xong", "5 phút", "3 giờ", "02/11". */
export function timeAgo(timestampMs, nowMs = Date.now()) {
    const seconds = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
    if (seconds < 60)
        return 'vừa xong';
    if (seconds < 3600)
        return `${Math.floor(seconds / 60)} phút`;
    if (seconds < 86400)
        return `${Math.floor(seconds / 3600)} giờ`;
    const date = new Date(timestampMs);
    return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Số hàng thông báo vừa trong chiều cao đảo (tối thiểu 1). */
export function visibleRows(heightPx) {
    return Math.max(1, Math.floor((heightPx - CHROME_H) / ROW_H));
}
