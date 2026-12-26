#![cfg_attr(
    all(
        not(debug_assertions),
        not(any(target_os = "android", target_os = "ios"))
    ),
    windows_subsystem = "windows"
)]

fn main() {
    moviex_connect_lib::run();
}
