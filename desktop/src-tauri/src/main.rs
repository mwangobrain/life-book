// O Livro Vivo v2 — entrada do executável desktop (Tauri v2).
// Pré-definir o subsistema Windows GUI para não abrir consola.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    livro_vivo_lib::run()
}
