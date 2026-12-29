use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let local_migrations = vec![
        Migration {
            version: 1,
            description: "create_offline_sync_store",
            sql: include_str!("../migrations/001_offline_sync_store.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "index_party_cache_and_sync_queue",
            sql: include_str!("../migrations/002_party_cache_indexes.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "create_local_document_drafts",
            sql: include_str!("../migrations/003_local_document_drafts.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "expand_local_document_draft_types",
            sql: include_str!("../migrations/004_expand_local_document_draft_types.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:hisaab.db", local_migrations)
                .build(),
        )
        .run(tauri::generate_context!())
        .expect("error while running HISAAB");
}
