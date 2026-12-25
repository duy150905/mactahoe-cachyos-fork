// Đọc iCalendar (.ics), logic thuần. Hỗ trợ lặp DAILY/WEEKLY/MONTHLY/YEARLY,
// INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, EXDATE, RECURRENCE-ID.
import {dateKey, weekday} from './calendar_data.js';

const DAY = 86400000;
const WD = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const pad = n => String(n).padStart(2, '0');
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const midnight = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayNo = d => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());

function zoned(y, mo, d, h, mi, tz) {
    try {
        const fmt = new Intl.DateTimeFormat('en-US', {
            timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric',
            day: 'numeric', hour: 'numeric', minute: 'numeric',
        });
        const wanted = Date.UTC(y, mo, d, h, mi);
        const p = Object.fromEntries(fmt.formatToParts(new Date(wanted)).map(x => [x.type, +x.value]));
        return new Date(wanted - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - wanted));
    } catch {
        return new Date(y, mo, d, h, mi); // tên múi giờ lạ: coi là giờ máy
    }
}

function parseTime(value, tzid) {
    const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z)?)?/.exec(value);
    if (!m)
        return null;
    const [y, mo, d, h, mi] = [+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)];
    if (m[6])
        return new Date(Date.UTC(y, mo, d, h, mi));
    return m[4] && tzid ? zoned(y, mo, d, h, mi, tzid) : new Date(y, mo, d, h, mi);
}

export function parseIcs(text) {
    if (!text.includes('BEGIN:VCALENDAR'))
        throw new Error('không phải dữ liệu lịch iCal');
    const events = [];
    let ev = null;
    let nested = 0;
    for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
        if (line === 'BEGIN:VEVENT') {
            ev = {exdates: []};
        } else if (line === 'END:VEVENT') {
            if (ev?.start)
                events.push(ev);
            ev = null;
        } else if (ev && line.startsWith('BEGIN:')) {
            nested++;
        } else if (ev && line.startsWith('END:')) {
            nested--;
        } else if (ev && !nested) {
            const m = /^([A-Z-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):(.*)$/.exec(line);
            if (!m)
                continue;
            const [, name, params, value] = m;
            const tzid = /TZID="?([^";:]+)/.exec(params)?.[1];
            if (name === 'DTSTART') {
                ev.start = parseTime(value, tzid);
                ev.allDay = value.length === 8;
            } else if (name === 'DTEND') {
                ev.end = parseTime(value, tzid);
            } else if (name === 'DURATION') {
                const d = /P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(value);
                if (d)
                    ev.duration = ((+(d[1] ?? 0) * 7 + +(d[2] ?? 0)) * 1440 + +(d[3] ?? 0) * 60 + +(d[4] ?? 0)) * 60000;
            } else if (name === 'SUMMARY') {
                ev.title = value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
            } else if (name === 'UID') {
                ev.uid = value;
            } else if (name === 'STATUS') {
                ev.cancelled = value === 'CANCELLED';
            } else if (name === 'RRULE') {
                ev.rule = Object.fromEntries(value.split(';').map(x => x.split('=')));
            } else if (name === 'EXDATE') {
                value.split(',').forEach(v => ev.exdates.push(parseTime(v, tzid)));
            } else if (name === 'RECURRENCE-ID') {
                ev.recurrenceId = parseTime(value, tzid);
            }
        }
    }
    // Lần lặp bị sửa riêng thì bỏ lần gốc
    for (const o of events.filter(e => e.recurrenceId)) {
        events.find(e => e.rule && e.uid === o.uid)?.exdates.push(o.recurrenceId);
    }
    return events;
}

function matches(rule, start, day) {
    const every = +(rule.INTERVAL ?? 1);
    const months = (day.getFullYear() - start.getFullYear()) * 12 + day.getMonth() - start.getMonth();
    const byDay = rule.BYDAY?.split(',');
    const byMonthDay = rule.BYMONTHDAY?.split(',').map(Number);
    const last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
    const inMonth = () => {
        if (byMonthDay)
            return byMonthDay.some(n => day.getDate() === (n > 0 ? n : last + n + 1));
        if (byDay) {
            return byDay.some(x => {
                const n = parseInt(x) || 0;
                return x.slice(-2) === WD[weekday(day) - 1] && (!n || (n > 0
                    ? Math.ceil(day.getDate() / 7) === n
                    : Math.ceil((last - day.getDate() + 1) / 7) === -n));
            });
        }
        return day.getDate() === start.getDate();
    };
    const monthOk = !rule.BYMONTH || rule.BYMONTH.split(',').map(Number).includes(day.getMonth() + 1);
    const weekOk = !byDay || byDay.some(x => x.slice(-2) === WD[weekday(day) - 1]);
    switch (rule.FREQ) {
    case 'DAILY':
        return (dayNo(day) - dayNo(start)) % every === 0 && weekOk && monthOk;
    case 'WEEKLY': {
        const weeks = (dayNo(day) - weekday(day) - dayNo(start) + weekday(start)) / 7;
        return weeks % every === 0 && (byDay ? weekOk : weekday(day) === weekday(start));
    }
    case 'MONTHLY':
        return months % every === 0 && monthOk && inMonth();
    case 'YEARLY':
        return (day.getFullYear() - start.getFullYear()) % every === 0 &&
            (rule.BYMONTH ? monthOk : day.getMonth() === start.getMonth()) && inMonth();
    default:
        return dayNo(day) === dayNo(start);
    }
}

/** Trải sự kiện ra từng ngày trong [from, to] => Map<'YYYY-MM-DD', việc[]>. */
export function expand(events, scheduleId, from, to, out = new Map()) {
    for (const ev of events) {
        if (ev.cancelled)
            continue;
        const length = ev.end ? ev.end - ev.start : ev.duration ?? (ev.allDay ? DAY : 0);
        const span = Math.ceil(length / DAY) + 1;
        const skip = new Set(ev.exdates.filter(Boolean).map(Number));
        const emit = begin => {
            const finish = new Date(begin.getTime() + length);
            const lastDay = midnight(new Date(Math.max(begin.getTime(), finish.getTime() - 1)));
            for (let d = midnight(begin); d <= lastDay && d <= to; d = addDays(d, 1)) {
                if (d < from)
                    continue;
                const key = dateKey(d);
                if (!out.has(key))
                    out.set(key, []);
                out.get(key).push({
                    schedule: scheduleId,
                    title: ev.title || '(không tên)',
                    allDay: ev.allDay,
                    start: dateKey(begin) === key ? hm(begin) : '00:00',
                    end: dateKey(finish) === key ? hm(finish) : '24:00',
                });
            }
        };
        if (!ev.rule) {
            emit(ev.start);
            continue;
        }
        const until = ev.rule.UNTIL ? parseTime(ev.rule.UNTIL) : null;
        if (until && ev.rule.UNTIL.length === 8)
            until.setHours(23, 59);
        let left = ev.rule.COUNT ? +ev.rule.COUNT : Infinity;
        // Không có COUNT thì nhảy thẳng tới gần khoảng cần xem
        let offset = left === Infinity ? Math.max(0, dayNo(from) - dayNo(ev.start) - span) : 0;
        for (; left > 0; offset++) {
            const begin = addDays(ev.start, offset);
            if (begin > addDays(to, 1) || (until && begin > until))
                break;
            if (!matches(ev.rule, ev.start, begin))
                continue;
            left--;
            if (!skip.has(begin.getTime()))
                emit(begin);
        }
    }
    return out;
}
