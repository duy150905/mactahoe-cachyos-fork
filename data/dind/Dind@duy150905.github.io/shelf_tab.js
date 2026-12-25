import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {visibleRows} from './notif_format.js';

const MAX_ITEMS = 20;
const MESSAGE_MS = 2000;
const CLIP = St.ClipboardType.CLIPBOARD;

function button(iconName, onClick) {
    const b = new St.Button({
        style_class: 'dind-btn dind-btn-small',
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, style_class: 'dind-btn-icon'}),
    });
    b.connect('button-press-event', () => Clutter.EVENT_STOP);
    b.connect('button-release-event', (_a, event) => {
        if (event.get_button() === Clutter.BUTTON_PRIMARY)
            onClick();
        return Clutter.EVENT_STOP;
    });
    return b;
}

/** Tab "Khay": giữ tạm đường dẫn file (không sao chép, không di chuyển file gốc). */
export class ShelfTab {
    constructor({settings}) {
        this._settings = settings;
        this._visible = false;
        this._messageId = 0;
        this._alive = true;
        const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'dind']);
        GLib.mkdir_with_parents(dir, 0o700);
        this._path = GLib.build_filenamev([dir, 'shelf.json']);
        this._items = this._load();
        this._build();
    }

    get title() { return 'Khay'; }
    get actor() { return this._root; }

    _load() {
        try {
            const [, bytes] = GLib.file_get_contents(this._path);
            const data = JSON.parse(new TextDecoder().decode(bytes));
            return Array.isArray(data) ? data.filter(u => typeof u === 'string') : [];
        } catch {
            return [];
        }
    }

    _save() {
        try {
            GLib.file_set_contents(this._path, JSON.stringify(this._items));
        } catch (e) {
            console.warn(`[Dind] không lưu được khay: ${e.message}`);
        }
    }

    _build() {
        this._root = new St.BoxLayout({
            name: 'dind-shelf',
            style_class: 'dind-notif',
            orientation: Clutter.Orientation.VERTICAL,
        });
        const header = new St.BoxLayout({style_class: 'dind-notif-header', x_expand: true});
        this._heading = new St.Label({style_class: 'dind-notif-heading', y_align: Clutter.ActorAlign.CENTER});
        header.add_child(this._heading);
        header.add_child(new St.Widget({x_expand: true}));
        header.add_child(button('window-new-symbolic', () => this._openWindow()));
        header.add_child(button('edit-paste-symbolic', () => this._paste()));
        header.add_child(button('edit-clear-all-symbolic', () => this._set([])));
        this._root.add_child(header);
        this._list = new St.BoxLayout({
            style_class: 'dind-notif-list',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_expand: true,
        });
        this._root.add_child(this._list);
    }

    _openWindow() {
        const script = GLib.build_filenamev([
            GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]),
            'shelf_window.js',
        ]);
        try {
            Gio.Subprocess.new(['gjs', '-m', script], Gio.SubprocessFlags.NONE);
        } catch (e) {
            this._message('Không mở được cửa sổ');
            console.warn(`[Dind] ${e.message}`);
        }
    }

    _set(items) {
        this._items = items.slice(0, MAX_ITEMS);
        this._save();
        this._render();
    }

    _paste() {
        const clipboard = St.Clipboard.get_default();
        const offered = clipboard.get_mimetypes(CLIP);
        const type = ['x-special/gnome-copied-files', 'text/uri-list'].find(t => offered.includes(t));
        const add = text => {
            if (!this._alive)
                return;
            const uris = (text ?? '').split(/\r?\n/)
                .map(line => line.startsWith('/') ? Gio.File.new_for_path(line).get_uri() : line)
                .filter(line => line.startsWith('file://') && Gio.File.new_for_uri(line).query_exists(null));
            if (uris.length)
                this._set([...new Set([...uris, ...this._load()])]);
            else
                this._message('Clipboard không có file');
        };
        if (type) {
            clipboard.get_content(CLIP, type, (_c, bytes) =>
                add(bytes ? new TextDecoder().decode(bytes.get_data() ?? new Uint8Array()) : ''));
        } else {
            clipboard.get_text(CLIP, (_c, text) => add(text));
        }
    }

    _copy(uri) {
        St.Clipboard.get_default().set_content(CLIP, 'text/uri-list',
            new GLib.Bytes(new TextEncoder().encode(`${uri}\r\n`)));
        this._message('Đã chép, dán bằng Ctrl+V');
    }

    _open(uri) {
        try {
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        } catch (e) {
            this._message('Không mở được file');
            console.warn(`[Dind] ${e.message}`);
        }
    }

    _message(text) {
        this._clearMessage();
        this._heading.text = text;
        this._messageId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MESSAGE_MS, () => {
            this._messageId = 0;
            this._heading.text = 'Khay file';
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearMessage() {
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._messageId = 0;
    }

    _makeRow(uri) {
        const file = Gio.File.new_for_uri(uri);
        const exists = file.query_exists(null);
        const row = new St.BoxLayout({
            style_class: 'dind-notif-row',
            reactive: true,
            track_hover: true,
            x_expand: true,
        });
        row.connect('button-press-event', () => Clutter.EVENT_STOP);
        row.connect('button-release-event', (_a, event) => {
            if (event.get_button() === Clutter.BUTTON_PRIMARY && exists)
                this._open(uri);
            return Clutter.EVENT_STOP;
        });
        row.add_child(new St.Icon({
            icon_name: exists ? 'text-x-generic-symbolic' : 'dialog-warning-symbolic',
            style_class: 'dind-notif-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const name = new St.Label({
            text: exists ? file.get_basename() : `${file.get_basename()} (không còn)`,
            style_class: 'dind-notif-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        name.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        row.add_child(name);
        row.add_child(button('edit-copy-symbolic', () => this._copy(uri)));
        row.add_child(button('window-close-symbolic', () => this._set(this._load().filter(u => u !== uri))));
        return row;
    }

    _render() {
        this._items = this._load();
        if (!this._messageId)
            this._heading.text = 'Khay file';
        this._list.destroy_all_children();
        if (!this._items.length) {
            this._list.add_child(new St.Label({
                text: 'Ctrl+C rồi Dán, hoặc mở cửa sổ',
                style_class: 'dind-notif-empty',
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            return;
        }
        const max = visibleRows(this._root.get_height() || this._settings.get_int('expanded-height'));
        this._items.slice(0, max).forEach(uri => this._list.add_child(this._makeRow(uri)));
    }

    refresh() {
        if (this._visible)
            this._render();
    }

    onShow() {
        this._visible = true;
        this._render();
    }

    onHide() {
        this._visible = false;
    }

    destroy() {
        this._alive = false;
        this._clearMessage();
    }
}
