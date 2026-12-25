import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { Island } from './island.js';
import { MprisManager } from './mpris.js';
import { LyricsProvider, ArtCache } from './media.js';
import { NotificationFeed } from './notifications.js';

const BMS_UUID = 'blur-my-shell@aunetx';

// Kiểm tra widget lúc vừa vào Desktop (đơn vị: ms, tính từ lúc đảo bắt đầu chạy)
const CHECK_RESTART_AT_MS = 3000;
const CHECK_TIMEOUT_MS = 10000;
const CHECK_DONE_SHOW_MS = 3000;
const CHECK_TEXT = 'Đang kiểm tra tiến trình Mactahoe Widget...';
const CHECK_DONE_TEXT = '✔ Đã kiểm tra xong các tiến trình';
const CHECK_FAILED_TEXT = '✖ Không khởi động lại được Mactahoe Widget';
const CHECK_UNKNOWN_TEXT = '⚠ Chưa xác nhận được kết quả kiểm tra Widget';

export default class DindExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        const cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dind']);
        GLib.mkdir_with_parents(cacheDir, 0o755);
        this._art = new ArtCache(cacheDir);
        this._lyrics = new LyricsProvider(cacheDir);
        this._mpris = new MprisManager(() => this._island?.refresh());
        this._notifications = new NotificationFeed({
            tray: Main.messageTray,
            dismissReason: MessageTray.NotificationDestroyedReason?.DISMISSED,
        });

        this._island = new Island({
            settings: this._settings,
            mpris: this._mpris,
            art: this._art,
            lyrics: this._lyrics,
            notifications: this._notifications,
        });
        Main.layoutManager.addTopChrome(this._island.actor, { trackFullscreen: true });

        this._blurToken = 0;
        this._extensionsSignal = Main.extensionManager.connect(
            'extension-state-changed',
            (_manager, extension) => {
                if (extension.uuid === BMS_UUID)
                    this._syncBlur();
            }
        );

        this._startId = 0;
        this._checkIds = [];
        const atLogin = Main.layoutManager._startingUp;
        const start = () => {
            this._startId = 0;
            this._island?.start();
            this._mpris?.start();
            this._notifications?.start();
            this._syncBlur();
            if (atLogin)
                this._checkWidgets();
        };
        if (atLogin) {
            this._startupSignal = Main.layoutManager.connect('startup-complete', () => {
                Main.layoutManager.disconnect(this._startupSignal);
                this._startupSignal = 0;
                start();
            });
        } else {
            this._startId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                start();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    disable() {
        ++this._blurToken;
        this._clearCheck();
        if (this._startId)
            GLib.source_remove(this._startId);
        this._startId = 0;
        if (this._startupSignal)
            Main.layoutManager.disconnect(this._startupSignal);
        this._startupSignal = 0;
        if (this._extensionsSignal)
            Main.extensionManager.disconnect(this._extensionsSignal);
        this._extensionsSignal = 0;

        this._mpris?.destroy();
        this._mpris = null;
        this._notifications?.stop();
        this._notifications = null;

        if (this._island) {
            Main.layoutManager.removeChrome(this._island.actor);
            this._island.destroy();
            this._island = null;
        }
        this._lyrics?.destroy();
        this._lyrics = null;
        this._art?.destroy();
        this._art = null;
        this._settings = null;
    }

    _later(ms, callback) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._checkIds = this._checkIds.filter(item => item !== id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._checkIds.push(id);
        return id;
    }

    _cancelLater(id) {
        if (!this._checkIds.includes(id))
            return;
        this._checkIds = this._checkIds.filter(item => item !== id);
        GLib.source_remove(id);
    }

    _clearCheck() {
        this._checkCancellable?.cancel();
        this._checkCancellable = null;
        this._checkIds?.forEach(id => GLib.source_remove(id));
        this._checkIds = [];
    }

    /// Chỉ chạy một lần lúc vào Desktop: hiện thông báo, khởi động lại conky một lần.
    _checkWidgets() {
        const script = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'mactahoe-widgets']);
        if (!GLib.file_test(script, GLib.FileTest.IS_EXECUTABLE))
            return;

        this._island?.setNotice(CHECK_TEXT);
        this._later(CHECK_RESTART_AT_MS, () => this._restartWidgets(script));
    }

    /// Chỉ báo thành công khi lệnh restart thoát với mã 0.
    _restartWidgets(script) {
        const cancellable = new Gio.Cancellable();
        this._checkCancellable = cancellable;

        let settled = false;
        let timeoutId = 0;
        const finish = text => {
            if (settled || cancellable.is_cancelled())
                return;
            settled = true;
            this._cancelLater(timeoutId);
            this._island?.setNotice(text);
            this._later(CHECK_DONE_SHOW_MS, () => this._island?.setNotice(null));
        };
        const fail = e => {
            console.warn(`[Dind] mactahoe-widgets restart lỗi: ${e.message}`);
            finish(CHECK_FAILED_TEXT);
        };

        try {
            const proc = Gio.Subprocess.new([script, 'restart'], Gio.SubprocessFlags.NONE);
            timeoutId = this._later(CHECK_TIMEOUT_MS, () => finish(CHECK_UNKNOWN_TEXT));
            proc.wait_check_async(cancellable, (p, res) => {
                try {
                    p.wait_check_finish(res);
                    finish(CHECK_DONE_TEXT);
                } catch (e) {
                    if (!cancellable.is_cancelled())
                        fail(e);
                }
            });
        } catch (e) {
            fail(e);
        }
    }

    /// Gắn/gỡ blur tuỳ theo Blur My Shell có đang chạy hay không.
    async _syncBlur() {
        const token = ++this._blurToken;
        const island = this._island;
        if (!island)
            return;

        const bms = global.blur_my_shell;
        if (!bms?._pipelines_manager || !bms?._effects_manager) {
            island.detachBlur();
            return;
        }
        if (island.hasBlur)
            return;

        try {
            const uri = Main.extensionManager.lookup(BMS_UUID).dir.get_uri();
            const { DynamicPipeline } = await import(`${uri}/render/dynamic_surface.js`);
            if (token !== this._blurToken || !this._island || global.blur_my_shell !== bms)
                return;
            this._island.attachBlur(DynamicPipeline, bms, this._resolvePipelineId(bms));
        } catch (e) {
            console.warn(`[Dind] không gắn được blur của Blur My Shell: ${e.message}`);
            this._island?.detachBlur();
        }
    }

    _resolvePipelineId(bms) {
        const manager = bms._pipelines_manager;
        const saved = this._settings.get_string('pipeline-id');
        if (saved && Object.hasOwn(manager.pipelines, saved))
            return saved;

        const panelId = bms._settings?.panel?.PIPELINE;
        const base = manager.pipelines[panelId] ?? manager.pipelines['pipeline_default'];
        const id = manager.create_pipeline('Dind', base?.effects ?? []);
        if (id) {
            this._settings.set_string('pipeline-id', id);
            return id;
        }
        return Object.hasOwn(manager.pipelines, panelId) ? panelId : 'pipeline_default';
    }
}
