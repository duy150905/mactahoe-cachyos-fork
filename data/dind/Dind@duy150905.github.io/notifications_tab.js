import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {timeAgo, visibleRows} from './notif_format.js';

const REFRESH_TIME_MS = 30000;

function ellipsized(styleClass) {
    const label = new St.Label({style_class: styleClass, x_expand: true, x_align: Clutter.ActorAlign.FILL});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return label;
}

function iconButton(iconName, onClick) {
    const button = new St.Button({
        style_class: 'dind-btn dind-btn-small',
        reactive: true,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, style_class: 'dind-btn-icon'}),
    });
    button.connect('button-press-event', () => Clutter.EVENT_STOP);
    button.connect('button-release-event', (_actor, event) => {
        if (event.get_button() === Clutter.BUTTON_PRIMARY)
            onClick();
        return Clutter.EVENT_STOP;
    });
    return button;
}

/** Tab "Thông báo": danh sách thông báo hiện có của GNOME, bấm để mở, nút x để xóa. */
export class NotificationsTab {
    constructor({feed, settings}) {
        this._feed = feed;
        this._settings = settings;
        this._visible = false;
        this._renderId = 0;
        this._timeId = 0;
        this._build();
        this._unsubscribe = feed.connectChange(() => this._queueRender());
    }

    get title() { return 'Thông báo'; }
    get actor() { return this._root; }

    _build() {
        this._root = new St.BoxLayout({
            name: 'dind-notifications',
            style_class: 'dind-notif',
            orientation: Clutter.Orientation.VERTICAL,
        });

        const header = new St.BoxLayout({style_class: 'dind-notif-header', x_expand: true});
        this._heading = new St.Label({
            text: 'Thông báo',
            style_class: 'dind-notif-heading',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._count = new St.Label({style_class: 'dind-notif-count', y_align: Clutter.ActorAlign.CENTER});
        const spacer = new St.Widget({x_expand: true});
        this._clear = iconButton('edit-clear-all-symbolic', () => this._feed.clearAll());
        header.add_child(this._heading);
        header.add_child(this._count);
        header.add_child(spacer);
        header.add_child(this._clear);
        this._root.add_child(header);

        this._list = new St.BoxLayout({
            style_class: 'dind-notif-list',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_expand: true,
        });
        this._root.add_child(this._list);
    }

    _height() {
        return this._root.get_height() || this._settings.get_int('expanded-height');
    }

    _makeRow(item) {
        const row = new St.BoxLayout({
            style_class: 'dind-notif-row',
            reactive: true,
            track_hover: true,
            x_expand: true,
        });
        row.connect('button-press-event', () => Clutter.EVENT_STOP);
        row.connect('button-release-event', (_actor, event) => {
            if (event.get_button() === Clutter.BUTTON_PRIMARY)
                this._feed.activate(item);
            return Clutter.EVENT_STOP;
        });

        row.add_child(new St.Icon({
            gicon: item.gicon ?? new Gio.ThemedIcon({name: 'dialog-information-symbolic'}),
            style_class: 'dind-notif-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));

        const text = new St.BoxLayout({
            style_class: 'dind-notif-text',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const title = ellipsized('dind-notif-title');
        title.text = item.title || item.appName;
        const body = ellipsized('dind-notif-body');
        body.text = item.body || (item.title ? item.appName : '');
        text.add_child(title);
        text.add_child(body);
        row.add_child(text);

        const time = new St.Label({
            text: item.time ? timeAgo(item.time) : '',
            style_class: 'dind-notif-time',
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.add_child(time);
        row.add_child(iconButton('window-close-symbolic', () => this._feed.dismiss(item)));
        return row;
    }

    _render() {
        const items = this._feed.items;
        const max = visibleRows(this._height());
        this._list.destroy_all_children();

        if (!items.length) {
            this._count.text = '';
            this._clear.visible = false;
            this._list.add_child(new St.Label({
                text: 'Không có thông báo mới',
                style_class: 'dind-notif-empty',
                x_expand: true,
                y_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            return;
        }
        this._clear.visible = true;
        this._count.text = items.length > max ? `${max}/${items.length}` : `${items.length}`;
        items.slice(0, max).forEach(item => this._list.add_child(this._makeRow(item)));
    }

    _queueRender() {
        if (!this._visible || this._renderId)
            return;
        this._renderId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._renderId = 0;
            this._render();
            return GLib.SOURCE_REMOVE;
        });
    }

    refresh() {
        if (this._visible)
            this._render();
    }

    onShow() {
        this._visible = true;
        this._render();
        this._timeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_TIME_MS, () => {
            this._render();
            return GLib.SOURCE_CONTINUE;
        });
    }

    onHide() {
        this._visible = false;
        this._stopTimers();
    }

    _stopTimers() {
        if (this._timeId)
            GLib.source_remove(this._timeId);
        this._timeId = 0;
        if (this._renderId)
            GLib.source_remove(this._renderId);
        this._renderId = 0;
    }

    destroy() {
        this._visible = false;
        this._stopTimers();
        this._unsubscribe?.();
        this._unsubscribe = null;
    }
}
