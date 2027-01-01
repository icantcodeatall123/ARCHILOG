//! Background priority for scan and thumbnail threads, so the UI stays responsive.

#[cfg(windows)]
pub fn lower_current_thread() {
    use windows::Win32::System::Threading::{
        GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN,
    };
    // SAFETY: GetCurrentThread returns a pseudo-handle valid for this thread.
    unsafe {
        // Background mode lowers CPU, IO, and memory priority together.
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
    }
}

#[cfg(not(windows))]
pub fn lower_current_thread() {}
