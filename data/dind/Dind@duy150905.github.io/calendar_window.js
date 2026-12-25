import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

import {COLORS, normalizeTime} from './calendar_data.js';
import {load, save} from './calendar_store.js';
import {forget, sync} from './calendar_sync.js';

const DAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'];
const app = new Gtk.Application({application_id: 'io.github.duy150905.DindCalendar'});
let window = null;

app.connect('activate', () => {
    if (window) {
        window.present();
        return;
    }
    window = new Gtk.ApplicationWindow({application: app, title: 'Lịch trình Dind', default_width: 440, default_height: 560});
    window.connect('close-request', () => {
        window = null;
        return false;
    });
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8,
        margin_top: 12, margin_bottom: 12, margin_start: 12, margin_end: 12});
    window.set_child(new Gtk.ScrolledWindow({child: box}));
    const add = w => {
        box.append(w);
        return w;
    };
    const status = new Gtk.Label({wrap: true});
    if (!load()) {
        status.label = 'File lich.json bị lỗi, hãy sửa hoặc đổi tên nó rồi mở lại.';
        add(status);
        window.present();
        return;
    }

    const newName = add(new Gtk.Entry({placeholder_text: 'Tên lịch mới'}));
    const addSchedule = add(new Gtk.Button({label: 'Tạo lịch tự nhập'}));
    add(new Gtk.Label({label: 'Liên kết ứng dụng khác (link iCal hoặc file .ics)', xalign: 0}));
    const link = add(new Gtk.Entry({placeholder_text: 'https://…/basic.ics, webcal://… hoặc /home/…/lich.ics'}));
    const addLink = add(new Gtk.Button({label: 'Liên kết (dùng tên ở ô trên cùng)'}));
    const sources = add(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4}));
    const schedule = add(new Gtk.DropDown());
    const title = add(new Gtk.Entry({placeholder_text: 'Việc cần làm'}));
    const day = add(Gtk.DropDown.new_from_strings(DAYS.map(d => `${d} hằng tuần`)));
    const date = add(new Gtk.Entry({placeholder_text: 'Hoặc một ngày cụ thể: 2026-12-31'}));
    const start = add(new Gtk.Entry({placeholder_text: 'Bắt đầu, ví dụ 7:00'}));
    const end = add(new Gtk.Entry({placeholder_text: 'Kết thúc, ví dụ 9:00'}));
    const addEvent = add(new Gtk.Button({label: 'Thêm việc'}));
    add(status);
    const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
    add(new Gtk.ScrolledWindow({child: list, vexpand: true, min_content_height: 160}));

    const render = () => {
        const data = load();
        if (!data)
            return;
        const selected = schedule.selected;
        const manual = data.schedules.filter(s => !s.source);
        schedule.model = Gtk.StringList.new(manual.map(s => s.name));
        addEvent.sensitive = manual.length > 0;
        if (selected < manual.length)
            schedule.selected = selected;
        let child;
        while ((child = list.get_row_at_index(0)))
            list.remove(child);
        let old;
        while ((old = sources.get_first_child()))
            sources.remove(old);
        data.schedules.forEach(s => {
            const row = new Gtk.Box({spacing: 8});
            row.append(new Gtk.Label({label: `${s.name}${s.source ? ' (liên kết)' : ''}`, hexpand: true, xalign: 0}));
            if (s.source) {
                const again = new Gtk.Button({icon_name: 'view-refresh-symbolic'});
                again.connect('clicked', () => runSync(s));
                row.append(again);
            }
            const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', tooltip_text: 'Xoá lịch và mọi việc trong đó'});
            drop.connect('clicked', () => {
                const fresh = load();
                fresh.schedules = fresh.schedules.filter(x => x.id !== s.id);
                fresh.events = fresh.events.filter(x => x.schedule !== s.id);
                save(fresh);
                forget(s.id);
                render();
            });
            row.append(drop);
            sources.append(row);
        });
        data.events.forEach(e => {
            const row = new Gtk.Box({spacing: 8, margin_top: 4, margin_bottom: 4});
            const name = data.schedules.find(s => s.id === e.schedule)?.name ?? '?';
            row.append(new Gtk.Label({
                label: `${e.date ?? DAYS[e.weekday - 1]} ${e.start}–${e.end}: ${e.title} (${name})`,
                hexpand: true, xalign: 0, wrap: true,
            }));
            const remove = new Gtk.Button({icon_name: 'user-trash-symbolic'});
            remove.connect('clicked', () => {
                const fresh = load();
                fresh.events = fresh.events.filter(x => x.id !== e.id);
                save(fresh);
                render();
            });
            row.append(remove);
            list.append(row);
        });
    };

    const runSync = s => {
        status.label = `Đang tải "${s.name}"…`;
        sync(s, e => {
            status.label = e ? `Không tải được "${s.name}": ${e.message}` : `Đã cập nhật "${s.name}".`;
        });
    };
    const newSchedule = (data, name, extra = {}) => {
        const s = {id: GLib.uuid_string_random(), name, color: COLORS[data.schedules.length % COLORS.length], ...extra};
        data.schedules.push(s);
        save(data);
        newName.text = '';
        render();
        return s;
    };

    addLink.connect('clicked', () => {
        const data = load();
        const source = link.text.trim();
        if (!data || !source || !newName.text.trim()) {
            status.label = 'Nhập tên lịch và link hoặc đường dẫn file.';
            return;
        }
        link.text = '';
        runSync(newSchedule(data, newName.text.trim(), {source}));
    });

    addSchedule.connect('clicked', () => {
        const name = newName.text.trim();
        const data = load();
        if (!name || !data)
            return;
        newSchedule(data, name);
        schedule.selected = data.schedules.filter(s => !s.source).length - 1;
    });

    addEvent.connect('clicked', () => {
        const data = load();
        const from = normalizeTime(start.text);
        const to = normalizeTime(end.text);
        const when = date.text.trim();
        const [y, m, d] = when.split('-').map(Number);
        const validDate = /^\d{4}-\d{2}-\d{2}$/.test(when) && new Date(y, m - 1, d).getDate() === d && m <= 12;
        if (!data || !title.text.trim() || !from || !to || from >= to || (when && !validDate)) {
            status.label = 'Kiểm tra lại tên việc, giờ (bắt đầu < kết thúc) và ngày.';
            return;
        }
        data.events.push({
            id: GLib.uuid_string_random(),
            schedule: data.schedules.filter(s => !s.source)[schedule.selected].id,
            title: title.text.trim(),
            start: from,
            end: to,
            ...(when ? {date: when} : {weekday: day.selected + 1}),
        });
        save(data);
        title.text = date.text = '';
        status.label = 'Đã thêm.';
        render();
    });

    render();
    window.present();
});

app.run([System.programInvocationName]);
