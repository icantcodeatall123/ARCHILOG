//! What a Mac window has and the Windows one draws itself (D-177): the menu bar, and the three
//! round buttons, which macOS draws over the top bar.

use tauri::AppHandle;

/// Center the buttons of the window in a bar of this height, in points from the top: the top bar
/// and the strip over the viewer are not as high, and both grow with the interface size. Does
/// nothing on other systems.
#[tauri::command]
#[specta::specta]
pub fn place_window_buttons(app: AppHandle, height: f64) {
    #[cfg(target_os = "macos")]
    buttons::place(&app, height);
    #[cfg(not(target_os = "macos"))]
    let _ = (app, height);
}

#[cfg(target_os = "macos")]
pub use menu::bar;

#[cfg(target_os = "macos")]
mod menu {
    use archilog_core::APP_NAME;
    use tauri::menu::{
        AboutMetadata, HELP_SUBMENU_ID, Menu, MenuItem, PredefinedMenuItem as Item, Submenu,
        WINDOW_SUBMENU_ID,
    };
    use tauri::{AppHandle, Runtime};
    use tauri_specta::Event as _;

    use crate::events::{MenuChoice, MenuEvent};

    /// The menus every Mac app has, with the few commands of ours that people look for there.
    ///
    /// A key goes to the page first, and comes here only when the page leaves it alone. So undo in
    /// the library and undo in a text field stay apart, as on Windows.
    pub fn bar<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        let about = AboutMetadata {
            version: Some(app.package_info().version.to_string()),
            // macOS shows the build in brackets, and without one it says the version twice.
            short_version: Some(String::new()),
            ..Default::default()
        };
        let ours = |choice: MenuChoice, text: &str, keys: &str| {
            MenuItem::with_id(app, choice.id(), text, true, Some(keys))
        };
        let line = || Item::separator(app);
        let menu = Menu::with_items(
            app,
            &[
                &Submenu::with_items(
                    app,
                    APP_NAME,
                    true,
                    &[
                        &Item::about(app, None, Some(about))?,
                        &line()?,
                        &ours(MenuChoice::Settings, "Settings…", "Cmd+,")?,
                        &line()?,
                        &Item::services(app, None)?,
                        &line()?,
                        &Item::hide(app, None)?,
                        &Item::hide_others(app, None)?,
                        &Item::show_all(app, None)?,
                        &line()?,
                        &Item::quit(app, None)?,
                    ],
                )?,
                &Submenu::with_items(
                    app,
                    "File",
                    true,
                    &[
                        &ours(MenuChoice::Add, "Add Folders or Photos…", "Cmd+O")?,
                        &line()?,
                        &Item::close_window(app, None)?,
                    ],
                )?,
                &Submenu::with_items(
                    app,
                    "Edit",
                    true,
                    &[
                        &ours(MenuChoice::Undo, "Undo", "Cmd+Z")?,
                        &ours(MenuChoice::Redo, "Redo", "Cmd+Shift+Z")?,
                        &line()?,
                        &Item::cut(app, None)?,
                        &Item::copy(app, None)?,
                        &Item::paste(app, None)?,
                        &Item::select_all(app, None)?,
                    ],
                )?,
                &Submenu::with_items(app, "View", true, &[&Item::fullscreen(app, None)?])?,
                &Submenu::with_id_and_items(
                    app,
                    WINDOW_SUBMENU_ID,
                    "Window",
                    true,
                    &[&Item::minimize(app, None)?, &Item::maximize(app, None)?],
                )?,
                &Submenu::with_id_and_items(
                    app,
                    HELP_SUBMENU_ID,
                    "Help",
                    true,
                    &[&ours(MenuChoice::Shortcuts, "Keyboard Shortcuts", "Cmd+/")?],
                )?,
            ],
        )?;
        app.on_menu_event(|app, e| {
            if let Some(choice) = MenuChoice::from_id(e.id().as_ref())
                && let Err(e) = (MenuEvent { choice }).emit(app)
            {
                tracing::warn!("emit menu: {e}");
            }
        });
        Ok(menu)
    }
}

#[cfg(target_os = "macos")]
mod buttons {
    use std::cell::Cell;
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSWindow, NSWindowButton, NSWindowDidExitFullScreenNotification,
        NSWindowDidResizeNotification, NSWindowDidUpdateNotification, NSWindowStyleMask,
        NSWindowWillEnterFullScreenNotification, NSWindowWillExitFullScreenNotification,
    };
    use objc2_foundation::{
        MainThreadMarker, NSNotification, NSNotificationCenter, NSNotificationName, NSPoint,
    };
    use tauri::{AppHandle, Manager};
    use tauri_specta::Event as _;

    use crate::events::FullScreenEvent;

    /// From the left edge to the first button, as macOS has it in a window with a toolbar. The
    /// frontend keeps `--al-lights-w` of the bar free for them.
    const LEFT: f64 = 20.0;

    thread_local! {
        /// The height of the bar, on the main thread. 0 until the page has told it.
        static BAR: Cell<f64> = const { Cell::new(0.0) };
        static WATCHING: Cell<bool> = const { Cell::new(false) };
    }

    pub fn place(app: &AppHandle, height: f64) {
        let for_main = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(window) = main_window(&for_main) else {
                return;
            };
            BAR.set(height);
            arrange(&window);
            if !WATCHING.replace(true) {
                watch(&window, for_main);
            }
        });
    }

    fn main_window(app: &AppHandle) -> Option<Retained<NSWindow>> {
        MainThreadMarker::new()?;
        let window = app.get_webview_window("main")?.ns_window().ok()?;
        // SAFETY: Tauri gives the NSWindow of a window that is open, and this is its thread.
        unsafe { Retained::retain(window.cast::<NSWindow>()) }
    }

    fn watch(window: &Retained<NSWindow>, app: AppHandle) {
        // SAFETY: constants of the framework.
        let (resized, updated, entering, leaving, left) = unsafe {
            (
                NSWindowDidResizeNotification,
                NSWindowDidUpdateNotification,
                NSWindowWillEnterFullScreenNotification,
                NSWindowWillExitFullScreenNotification,
                NSWindowDidExitFullScreenNotification,
            )
        };
        // AppKit puts the buttons back whenever it lays out the title bar: on every step of a
        // resize, when the window leaves full screen, when the appearance changes. Each of these
        // ends in one of these notifications before the window is drawn, so the buttons never show
        // in the wrong place.
        for name in [resized, updated, left] {
            let buttons = window.clone();
            on(window, name, move || arrange(&buttons));
        }
        for (name, full) in [(entering, true), (leaving, false)] {
            let app = app.clone();
            on(window, name, move || {
                if let Err(e) = (FullScreenEvent { full }).emit(&app) {
                    tracing::warn!("emit full screen: {e}");
                }
            });
        }
    }

    fn on(window: &NSWindow, name: &NSNotificationName, then: impl Fn() + 'static) {
        let then = RcBlock::new(move |_: NonNull<NSNotification>| then());
        // SAFETY: a window posts on the main thread, where the block was made and is kept.
        let observer = unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(name),
                Some(window),
                None,
                &then,
            )
        };
        // The one window of the app lives as long as the app.
        std::mem::forget(observer);
    }

    fn arrange(window: &NSWindow) {
        let height = BAR.get();
        // In full screen the buttons are in a bar of the system, which comes down with the menu.
        if height <= 0.0 || window.styleMask().contains(NSWindowStyleMask::FullScreen) {
            return;
        }
        let buttons = [
            NSWindowButton::CloseButton,
            NSWindowButton::MiniaturizeButton,
            NSWindowButton::ZoomButton,
        ]
        .map(|b| window.standardWindowButton(b));
        let [Some(close), Some(minimize), Some(zoom)] = buttons else {
            return;
        };
        // SAFETY: reading the views around a view, on the main thread.
        let Some(bar) = (unsafe { close.superview().and_then(|v| v.superview()) }) else {
            return;
        };
        let mut frame = bar.frame();
        let bottom = window.frame().size.height - height;
        if frame.size.height != height || frame.origin.y != bottom {
            frame.size.height = height;
            frame.origin.y = bottom;
            bar.setFrame(frame);
        }
        let step = minimize.frame().origin.x - close.frame().origin.x;
        for (i, button) in [close, minimize, zoom].into_iter().enumerate() {
            let now = button.frame();
            let at = NSPoint::new(
                LEFT + step * i as f64,
                ((height - now.size.height) / 2.0).round(),
            );
            if now.origin != at {
                button.setFrameOrigin(at);
            }
        }
    }
}
