use std::path::PathBuf;
use tauri::{path::BaseDirectory, AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

// Baza używana podczas pracy nad programem (npm run tauri dev), jeśli istnieje na tym komputerze
const DEV_DB: &str = r"D:\projekty\Biblia_data\biblia.db";

/// Ścieżka do bazy użytkownika. Przy pierwszym uruchomieniu zainstalowanego programu
/// kopiuje bazę podstawową (dołączoną do instalatora) do folderu danych programu.
#[tauri::command]
async fn get_db_path(app: AppHandle) -> Result<String, String> {
    if let Ok(p) = std::env::var("SCRIPTORIUM_DB") {
        return Ok(p);
    }
    if cfg!(debug_assertions) && PathBuf::from(DEV_DB).exists() {
        return Ok(DEV_DB.to_string());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join("biblia.db");
    if !target.exists() {
        let src = app
            .path()
            .resolve("resources/biblia_base.db", BaseDirectory::Resource)
            .map_err(|e| e.to_string())?;
        let tmp = dir.join("biblia.db.part");
        let (s, t, tg) = (src.clone(), tmp.clone(), target.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            std::fs::copy(&s, &t)
                .map_err(|e| format!("Nie udało się skopiować bazy podstawowej ({}): {}", s.display(), e))?;
            std::fs::rename(&t, &tg).map_err(|e| e.to_string())?;
            Ok(())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    Ok(target.to_string_lossy().to_string())
}

/// Okno wyboru pliku paczki (.scrmod). Zwraca ścieżkę albo None, gdy użytkownik anulował.
#[tauri::command]
async fn pick_scrmod(app: AppHandle) -> Option<String> {
    let file = app
        .dialog()
        .file()
        .add_filter("Paczka przekładów Scriptorium", &["scrmod"])
        .blocking_pick_file()?;
    file.into_path().ok().map(|p| p.to_string_lossy().to_string())
}

/// Okno wyboru pliku słownika (.scrdict).
#[tauri::command]
async fn pick_scrdict(app: AppHandle) -> Option<String> {
    let file = app
        .dialog()
        .file()
        .add_filter("Słownik Scriptorium", &["scrdict"])
        .blocking_pick_file()?;
    file.into_path().ok().map(|p| p.to_string_lossy().to_string())
}

/// Okno wyboru plików RTF (wielokrotny wybór).
#[tauri::command]
async fn pick_rtf(app: AppHandle) -> Vec<String> {
    app.dialog()
        .file()
        .add_filter("Pliki RTF", &["rtf"])
        .blocking_pick_files()
        .map(|v| v.into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string()).collect())
        .unwrap_or_default()
}

/// Okno zapisu paczki .scrmod.
#[tauri::command]
async fn pick_save_scrmod(app: AppHandle, name: String) -> Option<String> {
    let f = app
        .dialog()
        .file()
        .add_filter("Paczka przekładów Scriptorium", &["scrmod"])
        .set_file_name(&name)
        .blocking_save_file()?;
    f.into_path().ok().map(|p| p.to_string_lossy().to_string())
}

/// Surowe bajty pliku (np. RTF).
#[tauri::command]
async fn read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let b = std::fs::read(&path).map_err(|e| format!("Nie można odczytać pliku: {}", e))?;
    Ok(tauri::ipc::Response::new(b))
}

/// Zapis bajtów do pliku; ścieżka w nagłówku "path" (zapis szesnastkowy UTF-8), dane w treści żądania.
#[tauri::command]
async fn write_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("Brak danych".into());
    };
    let enc = request
        .headers()
        .get("path")
        .and_then(|v| v.to_str().ok())
        .ok_or("Brak ścieżki")?;
    let raw: Vec<u8> = (0..enc.len() / 2)
        .filter_map(|i| u8::from_str_radix(&enc[2 * i..2 * i + 2], 16).ok())
        .collect();
    let path = String::from_utf8_lossy(&raw).to_string();
    std::fs::write(&path, data).map_err(|e| format!("Nie można zapisać pliku: {}", e))
}

/// Wczytuje paczkę (gzip) i zwraca jej zawartość (JSON, UTF-8) jako bajty.
#[tauri::command]
async fn read_scrmod(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        use std::io::Read;
        let f = std::fs::File::open(&path).map_err(|e| format!("Nie można otworzyć pliku: {}", e))?;
        let mut d = flate2::read::GzDecoder::new(f);
        let mut out = Vec::new();
        d.read_to_end(&mut out)
            .map_err(|e| format!("To nie jest prawidłowa paczka .scrmod: {}", e))?;
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![get_db_path, pick_scrmod, pick_scrdict, read_scrmod, pick_rtf, pick_save_scrmod, read_bytes, write_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
