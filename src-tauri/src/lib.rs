//! Plinth desktop shell: Tauri setup, commands, events, app state.

pub mod ask;
pub mod backup;
pub mod cache;
pub mod claude;
pub mod commands;
pub mod devtools;
pub mod error;
pub mod events;
pub mod export;
pub mod extension;
pub mod files;
pub mod identify;
pub mod import;
pub mod indexing;
pub mod ipc;
pub mod keychain;
pub mod link;
pub mod lookup;
pub mod mac;
pub mod mcp;
pub mod moved;
pub mod paths;
pub mod pieces;
pub mod premium;
pub mod scheme;
pub mod settings;
pub mod state;
pub mod update;

use std::sync::atomic::AtomicU32;

use plinth_store::Store;
use tauri::Manager;

use crate::state::{AppState, DbHealth};

/// Start the desktop app.
pub fn run() {
    // Started by the user's Claude app, not by the user: no window, and no wait for an update.
    if std::env::args().nth(1).as_deref() == Some(mcp::ARG) {
        return mcp::serve();
    }
    let builder = ipc::specta_builder();
    // Started by the program an update replaced: wait for it to exit before anything else.
    update::settle_after_update();
    moved::adopt();

    let app = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let app = app.menu(mac::bar);
    app.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        // A second start with --apply-update asks this copy to restart into a staged update.
        if args.iter().any(|a| a == update::APPLY_ARG) && update::restart_into_update(app).is_ok() {
            return;
        }
        show_window(app);
    }))
    .plugin(tauri_plugin_updater::Builder::new().build())
    // After the single-instance check, before any window: apply an update staged while closed.
    .plugin(update::plugin())
    .plugin(tauri_plugin_window_state::Builder::default().build())
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_clipboard_manager::init())
    .register_asynchronous_uri_scheme_protocol(scheme::SCHEME, scheme::handle)
    .invoke_handler(builder.invoke_handler())
    .setup(move |app| {
        builder.mount_events(app);
        let paths = paths::AppPaths::resolve(app.handle())?;
        paths.ensure()?;
        let guard = init_logging(&paths);
        app.manage(LogGuard(parking_lot::Mutex::new(guard)));
        if let Some(window) = app.get_webview_window("main")
            && let Err(e) = bring_into_screen(&window)
        {
            tracing::warn!("the window could not be fitted to the screen: {e}");
        }
        if smoke::enabled() {
            smoke::arm_timeout();
        }
        let state = match tauri::async_runtime::block_on(open_library(paths)) {
            Ok(state) => state,
            Err(e) => {
                tracing::error!("the library could not be opened: {e}");
                // The app ends here: dropping the guard writes the line to the log first.
                drop(app.state::<LogGuard>().0.lock().take());
                return Err(e);
            }
        };
        // Before the scans: they ask it how many images the library takes.
        app.manage(premium::Premium::start());
        let settings = tauri::async_runtime::block_on(settings::load(&state.store));
        let svc = indexing::IndexService::start(
            app.handle().clone(),
            state.store.clone(),
            &state.paths,
            &settings,
        );
        state.index.set(svc);
        app.manage(state);
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            handle.state::<premium::Premium>().refresh_at_start().await;
        });
        tracing::info!(app = plinth_core::APP_NAME, "started");
        Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while running Plinth")
    .run(|_app, _event| {
        // A click on the icon in the Dock, with the window minimized into it.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            show_window(_app);
        }
    });
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The first start on a small screen, or a size kept from a larger one: part of the window would
/// be out of reach, and its buttons with it. A window that fits stays where the user put it.
fn bring_into_screen(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    if window.is_maximized()? || window.is_fullscreen()? {
        return Ok(());
    }
    let monitor = match window.current_monitor()? {
        Some(m) => Some(m),
        None => window.primary_monitor()?,
    };
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let area = monitor.work_area();
    let (at, outer, inner) = (
        window.outer_position()?,
        window.outer_size()?,
        window.inner_size()?,
    );
    // Windows counts the shadow as part of a window, so one snapped to an edge is a little larger.
    let shadow = (16.0 * monitor.scale_factor()) as u32;
    if outer.width <= area.size.width + shadow && outer.height <= area.size.height + shadow {
        return Ok(());
    }
    let (x, width) = fitted(at.x, outer.width, area.position.x, area.size.width);
    let (y, height) = fitted(at.y, outer.height, area.position.y, area.size.height);
    window.set_size(tauri::PhysicalSize::new(
        width - (outer.width - inner.width),
        height - (outer.height - inner.height),
    ))?;
    window.set_position(tauri::PhysicalPosition::new(x, y))
}

/// Where a side of `size` that begins at `start` goes in a screen of `room` from `edge`.
fn fitted(start: i32, size: u32, edge: i32, room: u32) -> (i32, u32) {
    let size = size.min(room);
    (start.clamp(edge, edge + (room - size) as i32), size)
}

/// Open the library: back up (launch and pre-migration), migrate, check integrity, load settings.
async fn open_library(paths: paths::AppPaths) -> Result<AppState, Box<dyn std::error::Error>> {
    let db = paths.library_db();
    // A restore chosen in Settings is applied here, before the database opens.
    if let Some(name) = backup::apply_pending_restore(&paths) {
        tracing::info!("library restored from {name}");
    }
    let store = Store::open(&db).await?;
    let health = match plinth_store::backup::integrity_check(&store).await {
        Ok(()) => DbHealth::Ok,
        Err(e) => {
            tracing::error!("integrity check failed: {e}");
            DbHealth::Damaged {
                message: e.to_string(),
            }
        }
    };
    if matches!(health, DbHealth::Ok) {
        match plinth_store::backup::create(&store, &paths.backups, "launch").await {
            Ok(_) => {
                let _ = plinth_store::backup::prune(
                    &paths.backups,
                    "launch",
                    plinth_store::backup::KEEP_LAUNCH_BACKUPS,
                );
            }
            Err(e) => tracing::warn!("launch backup failed: {e}"),
        }
    }
    let settings = settings::load(&store).await;
    Ok(AppState {
        store,
        paths,
        undo: Default::default(),
        dev_latency_ms: AtomicU32::new(settings.dev_latency_ms),
        health,
        index: Default::default(),
        cards: Default::default(),
    })
}

struct LogGuard(
    #[allow(dead_code)] parking_lot::Mutex<Option<tracing_appender::non_blocking::WorkerGuard>>,
);

fn init_logging(paths: &paths::AppPaths) -> Option<tracing_appender::non_blocking::WorkerGuard> {
    use tracing_subscriber::{EnvFilter, fmt, prelude::*};
    let appender = tracing_appender::rolling::daily(&paths.logs, "plinth.log");
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let filter =
        EnvFilter::try_from_env("PLINTH_LOG").unwrap_or_else(|_| EnvFilter::new("info,sqlx=warn"));
    let result = tracing_subscriber::registry()
        .with(filter)
        .with(fmt::layer().with_writer(writer).with_ansi(false))
        .with(fmt::layer().with_writer(std::io::stderr))
        .try_init();
    result.ok().map(|()| guard)
}

/// Smoke mode: `pnpm check` launches the built app with `PLINTH_SMOKE=1`. The frontend calls
/// `app_ready` once it has rendered, which exits with code 0. A timeout exits with code 1.
pub(crate) mod smoke {
    pub fn arm_timeout() {
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(90));
            tracing::error!("smoke: frontend never reported ready");
            std::process::exit(1);
        });
    }

    pub fn enabled() -> bool {
        std::env::var_os("PLINTH_SMOKE").is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::fitted;

    #[test]
    fn a_window_larger_than_its_screen_is_brought_into_it() {
        // 1440 wide and centered on a screen of 1024.
        assert_eq!(fitted(-208, 1440, 0, 1024), (0, 1024));
        // The other side fits, and only moves as far as it must.
        assert_eq!(fitted(100, 600, 25, 700), (100, 600));
        assert_eq!(fitted(300, 600, 25, 700), (125, 600));
        // A screen to the left of the first one.
        assert_eq!(fitted(-1900, 2400, -1920, 1920), (-1920, 1920));
    }
}
