import {plainText} from './notif_format.js';

/**
 * Theo dõi hàng đợi thông báo của GNOME Shell (Main.messageTray) cho tab Thông báo.
 * Nhận tray qua tham số để không phụ thuộc trực tiếp vào module của shell (dễ kiểm thử).
 */
export class NotificationFeed {
    constructor({tray, dismissReason = null}) {
        this._tray = tray;
        this._dismissReason = dismissReason;
        this._sources = new Map();        // source -> [id signal]
        this._notifications = new Map();  // notification -> id signal 'destroy'
        this._trayIds = [];
        this._listeners = new Set();
    }

    /** Đăng ký nghe thay đổi; trả về hàm hủy đăng ký. */
    connectChange(callback) {
        this._listeners.add(callback);
        return () => this._listeners.delete(callback);
    }

    _emit() {
        for (const callback of [...this._listeners]) {
            try {
                callback();
            } catch (error) {
                console.error(`[Dind] lỗi khi báo thay đổi thông báo: ${error.message}`);
            }
        }
    }

    start() {
        this._trayIds = [
            this._tray.connect('source-added', (_tray, source) => this._watch(source)),
            this._tray.connect('source-removed', (_tray, source) => this._unwatch(source)),
        ];
        this._tray.getSources().forEach(source => this._watch(source));
    }

    stop() {
        this._trayIds.forEach(id => this._tray.disconnect(id));
        this._trayIds = [];
        [...this._sources.keys()].forEach(source => this._unwatch(source, false));
        for (const [notification, id] of this._notifications)
            notification.disconnect(id);
        this._notifications.clear();
        this._listeners.clear();
    }

    _watch(source) {
        if (this._sources.has(source))
            return;
        this._sources.set(source, [
            source.connect('notification-added', (_source, notification) => {
                this._track(notification);
                this._emit();
            }),
        ]);
        (source.notifications ?? []).forEach(notification => this._track(notification));
        this._emit();
    }

    _unwatch(source, emit = true) {
        const ids = this._sources.get(source);
        if (!ids)
            return;
        ids.forEach(id => source.disconnect(id));
        this._sources.delete(source);
        if (emit)
            this._emit();
    }

    _track(notification) {
        if (this._notifications.has(notification))
            return;
        this._notifications.set(notification, notification.connect('destroy', () => {
            this._notifications.delete(notification);
            this._emit();
        }));
    }

    /** Danh sách thông báo hiện có, mới nhất trước. */
    get items() {
        const items = [];
        for (const source of this._tray.getSources()) {
            for (const notification of source.notifications ?? []) {
                items.push({
                    notification,
                    appName: plainText(source.title),
                    title: plainText(notification.title),
                    body: plainText(notification.body),
                    time: notification.datetime?.to_unix ? notification.datetime.to_unix() * 1000 : 0,
                    gicon: notification.gicon ?? source.icon ?? null,
                });
            }
        }
        return items.sort((a, b) => b.time - a.time);
    }

    activate(item) {
        try {
            item.notification.activate();
        } catch (error) {
            console.warn(`[Dind] không mở được thông báo: ${error.message}`);
        }
    }

    dismiss(item) {
        try {
            item.notification.destroy(this._dismissReason ?? undefined);
        } catch (error) {
            console.warn(`[Dind] không xóa được thông báo: ${error.message}`);
        }
    }

    clearAll() {
        this.items.forEach(item => this.dismiss(item));
    }
}
