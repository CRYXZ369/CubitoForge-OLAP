#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Evita bloqueos del compositor Wayland/DMA-BUF con WebKitGTK 2.54 + WebGL en Linux.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    cubitoforge_olap_lib::run()
}
