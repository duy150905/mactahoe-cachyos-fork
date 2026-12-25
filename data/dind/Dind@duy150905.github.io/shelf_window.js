import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import System from 'system';

const MAX_ITEMS = 20;
const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'dind']);
const path = GLib.build_filenamev([dir, 'shelf.json']);

function load() {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        const data = JSON.parse(new TextDecoder().decode(bytes));
        return Array.isArray(data) ? data.filter(u => typeof u === 'string') : [];
    } catch {
        return [];
    }
}

function save(items) {
    GLib.mkdir_with_parents(dir, 0o700);
    GLib.file_set_contents(path, JSON.stringify(items.slice(0, MAX_ITEMS)));
}

function makeRow(uri, render) {
    const file = Gio.File.new_for_uri(uri);
    const box = new Gtk.Box({spacing: 8, margin_top: 6, margin_bottom: 6, margin_start: 8, margin_end: 8});
    box.append(new Gtk.Image({icon_name: 'text-x-generic-symbolic'}));
    box.append(new Gtk.Label({
        label: file.get_basename(),
        hexpand: true,
        xalign: 0,
        ellipsize: Pango.EllipsizeMode.MIDDLE,
    }));
    const remove = new Gtk.Button({icon_name: 'window-close-symbolic', has_frame: false});
    remove.connect('clicked', () => {
        save(load().filter(u => u !== uri));
        render();
    });
    box.append(remove);

    const drag = new Gtk.DragSource({actions: Gdk.DragAction.COPY});
    drag.connect('prepare', () => Gdk.ContentProvider.new_for_bytes('text/uri-list',
        new GLib.Bytes(new TextEncoder().encode(`${uri}\r\n`))));
    box.add_controller(drag);
    return box;
}

const app = new Gtk.Application({application_id: 'io.github.duy150905.DindShelf'});
let window = null;
let monitor = null;

app.connect('activate', () => {
    if (window) {
        window.present();
        return;
    }
    window = new Gtk.ApplicationWindow({
        application: app,
        title: 'Khay Dind',
        default_width: 320,
        default_height: 360,
    });
    const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
    list.set_placeholder(new Gtk.Label({label: 'Kéo file vào đây'}));
    window.set_child(new Gtk.ScrolledWindow({child: list}));

    const render = () => {
        let child;
        while ((child = list.get_row_at_index(0)))
            list.remove(child);
        load().forEach(uri => list.append(makeRow(uri, render)));
    };

    const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
    drop.connect('drop', (_target, value) => {
        const uris = value.get_files().map(f => f.get_uri()).filter(u => u.startsWith('file://'));
        if (!uris.length)
            return false;
        save([...new Set([...uris, ...load()])]);
        render();
        return true;
    });
    window.add_controller(drop);

    GLib.mkdir_with_parents(dir, 0o700);
    monitor = Gio.File.new_for_path(path).monitor_file(Gio.FileMonitorFlags.NONE, null);
    monitor.connect('changed', render);
    window.connect('close-request', () => {
        monitor.cancel();
        window = null;
        return false;
    });
    render();
    window.present();
});

app.run([System.programInvocationName]);
