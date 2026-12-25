import GLib from 'gi://GLib';
import {parseData} from './calendar_data.js';

const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'dind']);
export const path = GLib.build_filenamev([dir, 'lich.json']);

/** Trả về null nếu file hỏng, để không ghi đè mất dữ liệu. */
export function load() {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
        return {schedules: [], events: []};
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return parseData(new TextDecoder().decode(bytes));
    } catch (e) {
        console.warn(`[Dind] không đọc được ${path}: ${e.message}`);
        return null;
    }
}

export function save(data) {
    GLib.mkdir_with_parents(dir, 0o700);
    GLib.file_set_contents(path, JSON.stringify(data, null, 2));
}
