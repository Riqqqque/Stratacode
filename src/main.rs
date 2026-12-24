#![cfg_attr(
    all(windows, feature = "desktop", not(test)),
    windows_subsystem = "windows"
)]
#[cfg(feature = "desktop")]
mod accounts;
#[cfg(feature = "desktop")]
mod acp;
mod checks;
#[cfg(feature = "desktop")]
mod companions;
#[cfg(all(windows, feature = "desktop"))]
mod controls;
mod engine;
#[cfg(all(windows, feature = "desktop"))]
mod pilot;
mod providers;
mod router;
mod store;
#[cfg(windows)]
mod system_usage;
mod team;
mod workspace;

#[cfg(feature = "desktop")]
mod background;
#[cfg(feature = "desktop")]
mod desktop;
#[cfg(feature = "desktop")]
fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--due")) {
        let Some(data) = args.next() else {
            std::process::exit(2)
        };
        if background::due(std::path::Path::new(&data)).is_err() {
            std::process::exit(1);
        }
        return;
    }
    desktop::run(None)
}
#[cfg(not(feature = "desktop"))]
fn main() {
    eprintln!("Run with the desktop feature to open Stratacode.");
}
