// Biblioteca do app desktop — a janela carrega o cliente em `dist/` (embutido no binário).
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("erro ao arrancar O Livro Vivo");
}
