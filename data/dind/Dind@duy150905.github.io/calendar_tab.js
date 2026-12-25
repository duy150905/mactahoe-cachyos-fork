import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {dateKey, eventsOn, monthCells} from './calendar_data.js';
import {load} from './calendar_store.js';
import {expand} from './calendar_ics.js';
import {age, cached, sync} from './calendar_sync.js';

const SYNC_AFTER_S = 1800;

const V = Clutter.Orientation.VERTICAL;
const CENTER = Clutter.ActorAlign.CENTER;

function button(props, onClick) {
    const b = new St.Button({can_focus: true, ...props});
    b.connect('button-press-event', () => Clutter.EVENT_STOP);
    b.connect('button-release-event', (_a, event) => {
        if (event.get_button() === Clutter.BUTTON_PRIMARY)
            onClick();
        return Clutter.EVENT_STOP;
    });
    return b;
}

const label = (text, style_class, props = {}) => {
    const l = new St.Label({text, style_class, ...props});
    l.clutter_text.line_wrap = true;
    return l;
};

export class CalendarTab {
    constructor() {
        this._visible = false;
        this._selected = new Date();
        this._month = new Date();
        this._hidden = new Set();
        this._root = new St.BoxLayout({name: 'dind-calendar', style_class: 'dind-cal'});
        this._left = new St.BoxLayout({orientation: V, width: 252});
        this._right = new St.BoxLayout({orientation: V, style_class: 'dind-cal-day', x_expand: true});
        this._root.add_child(this._left);
        this._root.add_child(this._right);
    }

    get title() { return 'Lịch'; }
    get actor() { return this._root; }
    preferredSize() { return [540, 300]; }

    _shiftMonth(step) {
        this._month = new Date(this._month.getFullYear(), this._month.getMonth() + step, 1);
        this._selected = this._month;
        this._render();
    }

    _openEditor() {
        const script = GLib.build_filenamev([
            GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]),
            'calendar_window.js',
        ]);
        try {
            Gio.Subprocess.new(['gjs', '-m', script], Gio.SubprocessFlags.NONE);
        } catch (e) {
            console.warn(`[Dind] không mở được cửa sổ lịch: ${e.message}`);
        }
    }

    _render() {
        this._left.destroy_all_children();
        this._right.destroy_all_children();
        const data = load();
        if (!data) {
            this._right.add_child(label('File lich.json bị lỗi', 'dind-notif-empty'));
            return;
        }
        const cells = monthCells(this._month.getFullYear(), this._month.getMonth());
        const linked = new Map();
        data.schedules.filter(s => s.source).forEach(s =>
            expand(cached(s.id), s.id, cells[0], cells[41], linked));
        const year = this._month.getFullYear();
        const month = this._month.getMonth();

        const header = new St.BoxLayout({style_class: 'dind-notif-header'});
        const arrow = (icon_name, fn) => button({
            style_class: 'dind-btn dind-btn-small',
            child: new St.Icon({icon_name, style_class: 'dind-btn-icon'}),
        }, fn);
        header.add_child(arrow('go-previous-symbolic', () => this._shiftMonth(-1)));
        header.add_child(label(`Tháng ${month + 1}/${year}`, 'dind-notif-heading',
            {x_expand: true, x_align: CENTER, y_align: CENTER}));
        header.add_child(arrow('go-next-symbolic', () => this._shiftMonth(1)));
        header.add_child(arrow('document-edit-symbolic', () => this._openEditor()));
        this._left.add_child(header);

        const row = () => {
            const r = new St.BoxLayout();
            this._left.add_child(r);
            return r;
        };
        const names = row();
        ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].forEach(n =>
            names.add_child(label(n, 'dind-cal-weekday', {width: 36})));

        let week;
        cells.forEach((date, i) => {
            if (i % 7 === 0)
                week = row();
            const cell = new St.BoxLayout({orientation: V, x_align: CENTER, y_align: CENTER});
            cell.add_child(new St.Label({text: `${date.getDate()}`, x_align: CENTER}));
            const dots = new St.BoxLayout({x_align: CENTER, style_class: 'dind-cal-dots'});
            const colors = new Set(eventsOn(data, date, this._hidden, linked).map(e => e.source?.color ?? '#ffffff'));
            colors.forEach(c => dots.add_child(new St.Widget({
                style_class: 'dind-cal-dot', style: `background-color: ${c};`,
            })));
            cell.add_child(dots);
            let cls = 'dind-cal-cell';
            if (date.getMonth() !== month)
                cls += ' dind-cal-other';
            if (dateKey(date) === dateKey(new Date()))
                cls += ' dind-cal-today';
            if (dateKey(date) === dateKey(this._selected))
                cls += ' dind-cal-selected';
            week.add_child(button({style_class: cls, child: cell}, () => {
                this._selected = date;
                this._month = date;
                this._render();
            }));
        });

        // Bật/tắt từng lịch trong trang gộp
        const chips = new St.BoxLayout({orientation: V});
        data.schedules.forEach(s => chips.add_child(button({
            label: `${this._hidden.has(s.id) ? '○' : '●'} ${s.name}`,
            style_class: 'dind-cal-chip',
            style: `color: ${s.color};`,
            x_align: Clutter.ActorAlign.START,
        }, () => {
            if (!this._hidden.delete(s.id))
                this._hidden.add(s.id);
            this._render();
        })));

        const d = this._selected;
        this._right.add_child(label(`Ngày ${d.getDate()}/${d.getMonth() + 1}`, 'dind-notif-heading'));
        const list = new St.BoxLayout({orientation: V, style_class: 'dind-cal-list'});
        const events = eventsOn(data, d, this._hidden, linked);
        if (!events.length)
            list.add_child(label('Không có lịch', 'dind-notif-body'));
        events.forEach(e => {
            const item = new St.BoxLayout({orientation: V});
            item.add_child(label(`${e.allDay ? 'Cả ngày' : `${e.start} – ${e.end}`}${e.overlap ? '  ⚠ trùng giờ' : ''}`, 'dind-notif-title'));
            item.add_child(label(`${e.title} · ${e.source?.name ?? '?'}`, 'dind-notif-body',
                {style: `color: ${e.source?.color ?? '#ffffff'};`}));
            list.add_child(item);
        });
        this._right.add_child(new St.ScrollView({child: list, x_expand: true, y_expand: true}));
        this._right.add_child(chips);
    }

    _syncLinked() {
        load()?.schedules.filter(s => s.source && age(s.id) > SYNC_AFTER_S).forEach(s =>
            sync(s, e => {
                if (e)
                    console.warn(`[Dind] không đồng bộ được "${s.name}": ${e.message}`);
                else if (this._visible)
                    this._render();
            }));
    }

    refresh() {
        if (this._visible)
            this._render();
    }

    onShow() {
        this._visible = true;
        this._selected = this._month = new Date();
        this._render();
        this._syncLinked();
    }

    onHide() {
        this._visible = false;
    }

    destroy() {
        this._visible = false;
    }
}
