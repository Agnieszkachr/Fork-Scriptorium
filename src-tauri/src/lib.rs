use std::path::PathBuf;
use std::collections::HashSet;
use std::sync::Mutex;
use tauri::{path::BaseDirectory, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Pliki, które użytkownik sam wskazał w oknie dialogowym. Polecenia plikowe tego programu działają
/// tylko na nich. Nie dotyczy to wtyczki SQL: przez nią strona ma pełny dostęp do bazy i może dołączyć
/// (ATTACH) inny istniejący plik SQLite, dlatego wszystkie zapytania muszą przekazywać dane jako parametry.
#[derive(Default)]
struct Allowed(Mutex<HashSet<String>>);

impl Allowed {
    fn add(&self, p: &str) {
        if let Ok(mut s) = self.0.lock() {
            s.insert(p.to_string());
        }
    }
    fn check(&self, p: &str) -> Result<(), String> {
        let ok = self.0.lock().map(|s| s.contains(p)).unwrap_or(false);
        if ok {
            Ok(())
        } else {
            Err("Brak dostępu: plik trzeba najpierw wskazać w oknie wyboru pliku.".to_string())
        }
    }
}

// Baza używana podczas pracy nad programem (npm run tauri dev), jeśli istnieje na tym komputerze
const DEV_DB: &str = r"D:\projekty\Biblia_data\biblia.db";

/// Wersja bazy zapisana w nagłówku pliku SQLite (PRAGMA user_version, bajty 60-63). Nie wymaga biblioteki SQLite.
fn db_version(p: &PathBuf) -> u32 {
    use std::io::Read;
    let mut buf = [0u8; 64];
    match std::fs::File::open(p).and_then(|mut f| f.read_exact(&mut buf)) {
        Ok(()) => u32::from_be_bytes([buf[60], buf[61], buf[62], buf[63]]),
        Err(_) => 0,
    }
}

fn copy_base(src: &PathBuf, dir: &PathBuf, target: &PathBuf) -> Result<(), String> {
    let tmp = dir.join("biblia.db.part");
    let _ = std::fs::remove_file(&tmp); // niedokończona kopia z poprzedniej próby
    if let Err(e) = std::fs::copy(src, &tmp) {
        let _ = std::fs::remove_file(&tmp); // nie zostawiaj połowy pliku zajmującej miejsce
        return Err(format!(
            "Nie udało się skopiować bazy podstawowej do folderu programu. Sprawdź, czy na dysku jest co najmniej 2 GB wolnego miejsca, i uruchom program ponownie. (Szczegóły: {}: {})",
            src.display(),
            e
        ));
    }
    std::fs::rename(&tmp, target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Ścieżka do bazy użytkownika. Przy pierwszym uruchomieniu zainstalowanego programu kopiuje bazę
/// podstawową (dołączoną do instalatora) do folderu danych programu. Gdy program został zaktualizowany
/// i niesie nowszą bazę podstawową, stara baza użytkownika jest odkładana jako biblia.old.db,
/// a program (przy starcie) przenosi z niej to, co użytkownik sam doinstalował.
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
    let old = dir.join("biblia.old.db");
    let src = app
        .path()
        .resolve("resources/biblia_base.db", BaseDirectory::Resource)
        .map_err(|e| e.to_string())?;
    let (d, t) = (dir.clone(), target.clone());
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if !t.exists() {
            return copy_base(&src, &d, &t);
        }
        // Nowsza baza w instalatorze niż w folderze użytkownika?
        if src.exists() && db_version(&src) > db_version(&t) && !old.exists() {
            std::fs::rename(&t, &old).map_err(|e| format!("Nie można odłożyć starej bazy: {}", e))?;
            if let Err(e) = copy_base(&src, &d, &t) {
                let _ = std::fs::rename(&old, &t); // wycofaj: stara baza wraca na miejsce
                return Err(e);
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(target.to_string_lossy().to_string())
}

/// Ścieżka do odłożonej starej bazy, jeśli czeka na przeniesienie danych użytkownika.
#[tauri::command]
async fn pending_migration(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let old = dir.join("biblia.old.db");
    Ok(if old.exists() && !cfg!(debug_assertions) { Some(old.to_string_lossy().to_string()) } else { None })
}

/// Usuwa starą bazę po udanym przeniesieniu danych.
#[tauri::command]
async fn finish_migration(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    for n in ["biblia.old.db", "biblia.old.db-wal", "biblia.old.db-shm", "biblia.old.db-journal"] {
        let _ = std::fs::remove_file(dir.join(n));
    }
    Ok(())
}

/// Usuwa wszystkie dane programu (bazę, ustawienia) i zamyka program. Folder jest kasowany już po
/// zakończeniu procesu, bo na Windows nie da się usunąć plików, które program ma jeszcze otwarte.
#[tauri::command]
async fn delete_app_data(app: AppHandle) -> Result<(), String> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for d in [app.path().app_data_dir(), app.path().app_local_data_dir()].into_iter().flatten() {
        // zabezpieczenie: kasujemy wyłącznie folder nazwany identyfikatorem programu (z tauri.conf.json)
        let ok = d.file_name().map(|n| n.to_string_lossy() == app.config().identifier.as_str()).unwrap_or(false);
        if ok && d.exists() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // raw_arg: cmd.exe nie rozumie cudzysłowów, które Rust sam dokłada do zwykłych argumentów
        let rm = dirs.iter().map(|d| format!("rmdir /S /Q \"{}\"", d.display())).collect::<Vec<_>>().join(" & ");
        let line = format!("/C \"ping -n 4 127.0.0.1 >nul & {rm} & ping -n 5 127.0.0.1 >nul & {rm}\"");
        let _ = std::process::Command::new("cmd")
            .raw_arg(line)
            .creation_flags(0x08000000) // bez okna konsoli
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let list = dirs.iter().map(|d| format!("rm -rf '{}'", d.display())).collect::<Vec<_>>().join("; ");
        let _ = std::process::Command::new("sh").args(["-c", &format!("sleep 3; {list}; sleep 4; {list}")]).spawn();
    }
    app.exit(0);
    Ok(())
}

/// Okno wyboru pliku paczki (.scrmod). Zwraca ścieżkę albo None, gdy użytkownik anulował.
#[tauri::command]
async fn pick_scrmod(app: AppHandle, allowed: State<'_, Allowed>) -> Result<Option<String>, String> {
    let file = app
        .dialog()
        .file()
        .add_filter("Paczka przekładów Scriptorium", &["scrmod"])
        .blocking_pick_file();
    let path = file.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string());
    if let Some(p) = &path {
        allowed.add(p);
    }
    Ok(path)
}

/// Okno wyboru pliku słownika (.scrdict).
#[tauri::command]
async fn pick_scrdict(app: AppHandle, allowed: State<'_, Allowed>) -> Result<Option<String>, String> {
    let file = app
        .dialog()
        .file()
        .add_filter("Słownik Scriptorium", &["scrdict"])
        .blocking_pick_file();
    let path = file.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string());
    if let Some(p) = &path {
        allowed.add(p);
    }
    Ok(path)
}

/// Okno wyboru plików RTF (wielokrotny wybór).
#[tauri::command]
async fn pick_rtf(app: AppHandle, allowed: State<'_, Allowed>) -> Result<Vec<String>, String> {
    let list: Vec<String> = app
        .dialog()
        .file()
        .add_filter("Pliki RTF", &["rtf"])
        .blocking_pick_files()
        .map(|v| v.into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    for p in &list {
        allowed.add(p);
    }
    Ok(list)
}

/// Okno zapisu paczki .scrmod.
#[tauri::command]
async fn pick_save_scrmod(app: AppHandle, name: String, allowed: State<'_, Allowed>) -> Result<Option<String>, String> {
    let f = app
        .dialog()
        .file()
        .add_filter("Paczka przekładów Scriptorium", &["scrmod"])
        .set_file_name(&name)
        .blocking_save_file();
    let path = f.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string());
    if let Some(p) = &path {
        allowed.add(p);
    }
    Ok(path)
}

/// Surowe bajty pliku (np. RTF).
#[tauri::command]
async fn read_bytes(path: String, allowed: State<'_, Allowed>) -> Result<tauri::ipc::Response, String> {
    allowed.check(&path)?;
    let b = std::fs::read(&path).map_err(|e| format!("Nie można odczytać pliku: {}", e))?;
    Ok(tauri::ipc::Response::new(b))
}

/// Zapis bajtów do pliku; ścieżka w nagłówku "path" (zapis szesnastkowy UTF-8), dane w treści żądania.
#[tauri::command]
async fn write_file(request: tauri::ipc::Request<'_>, allowed: State<'_, Allowed>) -> Result<(), String> {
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
    allowed.check(&path)?;
    std::fs::write(&path, data).map_err(|e| format!("Nie można zapisać pliku: {}", e))
}

/// Wczytuje paczkę (gzip) i zwraca jej zawartość (JSON, UTF-8) jako bajty.
#[tauri::command]
async fn read_scrmod(path: String, allowed: State<'_, Allowed>) -> Result<tauri::ipc::Response, String> {
    allowed.check(&path)?;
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
        .manage(Allowed::default())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![get_db_path, pending_migration, finish_migration, delete_app_data, pick_scrmod, pick_scrdict, read_scrmod, pick_rtf, pick_save_scrmod, read_bytes, write_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
