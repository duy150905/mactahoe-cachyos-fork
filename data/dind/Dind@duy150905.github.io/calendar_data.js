// Logic thuần (không phụ thuộc GNOME). thứ: 1 = Thứ Hai ... 7 = Chủ nhật.
export const COLORS = ['#4f9dff', '#ffb74d', '#66d17a', '#e57373', '#ba8cff', '#4dd0c8'];

const pad = n => String(n).padStart(2, '0');
export const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const weekday = d => d.getDay() || 7;

export function parseData(text) {
    const d = JSON.parse(text);
    if (!Array.isArray(d?.schedules) || !Array.isArray(d?.events))
        throw new Error('sai định dạng');
    // Bỏ hai lịch mẫu của bản cũ nếu chưa dùng
    d.schedules = d.schedules.filter(s => !['work', 'study'].includes(s.id) ||
        d.events.some(e => e.schedule === s.id));
    return d;
}

export function normalizeTime(s) {
    const m = /^(\d{1,2})(?:[:h](\d{2})?)?$/.exec(String(s).trim());
    if (!m || +m[1] > 23 || +(m[2] ?? 0) > 59)
        return null;
    return `${pad(+m[1])}:${m[2] ?? '00'}`;
}

/** Gộp việc của mọi lịch trong một ngày, sắp theo giờ, đánh dấu việc trùng giờ. */
export function eventsOn(data, date, hidden = new Set(), linked = new Map()) {
    const key = dateKey(date);
    const manual = data.events
        .filter(e => (e.date
            ? e.date === key
            : e.weekday === weekday(date) && (!e.from || key >= e.from) && (!e.to || key <= e.to)));
    const list = [...manual, ...(linked.get(key) ?? [])]
        .filter(e => !hidden.has(e.schedule))
        .sort((a, b) => a.start.localeCompare(b.start));
    return list.map(e => ({
        ...e,
        source: data.schedules.find(s => s.id === e.schedule),
        overlap: !e.allDay && list.some(o => o !== e && !o.allDay && o.start < e.end && e.start < o.end),
    }));
}

/** 42 ô của lưới tháng, bắt đầu từ Thứ Hai. */
export function monthCells(year, month) {
    const offset = weekday(new Date(year, month, 1)) - 1;
    return Array.from({length: 42}, (_, i) => new Date(year, month, 1 - offset + i));
}
