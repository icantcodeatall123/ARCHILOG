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

#[cfg(target_os = "macos")]
pub fn lower_current_thread() {
    /// `QOS_CLASS_UTILITY` of sys/qos.h: behind what the user does, and still on the fast cores
    /// when they are free. The class below it (background) keeps to the slow ones, and a first
    /// scan would take hours.
    const UTILITY: u32 = 0x11;
    unsafe extern "C" {
        fn pthread_set_qos_class_self_np(class: u32, relative: i32) -> i32;
    }
    // SAFETY: only changes how this thread is scheduled.
    unsafe { pthread_set_qos_class_self_np(UTILITY, 0) };
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn lower_current_thread() {}
