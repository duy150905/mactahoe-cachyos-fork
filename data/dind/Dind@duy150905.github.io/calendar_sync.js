import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {parseIcs} from './calendar_ics.js';

const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'dind', 'ics']);
const cachePath = id => GLib.build_filenamev([dir, `${id}.ics`]);

export function cached(id) {
    try {
        const [, bytes] = GLib.file_get_contents(cachePath(id));
        return parseIcs(new TextDecoder().decode(bytes));
    } catch {
        return [];
    }
}

export function age(id) {
    try {
        const info = Gio.File.new_for_path(cachePath(id)).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null);
        return Date.now() / 1000 - info.get_attribute_uint64('time::modified');
    } catch {
        return Infinity;
    }
}

export function forget(id) {
    GLib.unlink(cachePath(id));
}

function store(id, bytes) {
    parseIcs(new TextDecoder().decode(bytes)); // ném lỗi nếu không phải lịch
    GLib.mkdir_with_parents(dir, 0o700);
    GLib.file_set_contents(cachePath(id), bytes);
}

/** Tải lại một lịch liên kết (link https/webcal hoặc đường dẫn file). callback(lỗi | null) */
export function sync(schedule, callback) {
    const source = schedule.source.replace(/^webcals?:\/\//, 'https://');
    try {
        if (!source.startsWith('http')) {
            const [, bytes] = GLib.file_get_contents(source);
            store(schedule.id, bytes);
            callback(null);
            return;
        }
        const message = Soup.Message.new('GET', source);
        if (!message)
            throw new Error('link không hợp lệ');
        const session = new Soup.Session({timeout: 20});
        session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (message.get_status() !== Soup.Status.OK)
                    throw new Error(`máy chủ trả mã ${message.get_status()}`);
                store(schedule.id, bytes.get_data());
                callback(null);
            } catch (e) {
                callback(e);
            }
        });
    } catch (e) {
        callback(e);
    }
}
