//! Usage: SQLite migration v57->v58 - named proxy presets and routing.

use rusqlite::Connection;

pub(super) fn migrate_v57_to_v58(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v57->v58 transaction: {error}"))?;
    tx.execute_batch(
        r#"
CREATE TABLE IF NOT EXISTS proxy_presets (
  preset_uuid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  proxy_url TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL DEFAULT '',
  bypass_rules_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS proxy_routing_defaults (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_upstream_proxy_uuid TEXT REFERENCES proxy_presets(preset_uuid) ON DELETE RESTRICT,
  app_self_proxy_mode TEXT NOT NULL DEFAULT 'direct'
    CHECK (app_self_proxy_mode IN ('direct', 'follow_default', 'preset')),
  app_self_proxy_preset_uuid TEXT REFERENCES proxy_presets(preset_uuid) ON DELETE RESTRICT,
  legacy_migrated INTEGER NOT NULL DEFAULT 0 CHECK (legacy_migrated IN (0, 1)),
  updated_at INTEGER NOT NULL,
  CHECK (
    (app_self_proxy_mode = 'preset' AND app_self_proxy_preset_uuid IS NOT NULL) OR
    (app_self_proxy_mode != 'preset' AND app_self_proxy_preset_uuid IS NULL)
  )
);
INSERT OR IGNORE INTO proxy_routing_defaults (id, updated_at) VALUES (1, unixepoch());
"#,
    )
    .map_err(|error| format!("failed to add proxy presets and routing: {error}"))?;
    if super::ensure::table_exists(&tx, "providers")? {
        if !super::ensure::column_exists(&tx, "providers", "proxy_mode")? {
            tx.execute_batch(
                r#"
ALTER TABLE providers ADD COLUMN proxy_mode TEXT NOT NULL DEFAULT 'follow_default'
  CHECK (proxy_mode IN ('follow_default', 'direct', 'preset'));
"#,
            )
            .map_err(|error| format!("failed to add providers.proxy_mode: {error}"))?;
        }
        if !super::ensure::column_exists(&tx, "providers", "proxy_preset_uuid")? {
            tx.execute_batch(
                r#"
ALTER TABLE providers ADD COLUMN proxy_preset_uuid TEXT
  REFERENCES proxy_presets(preset_uuid) ON DELETE RESTRICT
  CHECK (
    (proxy_mode = 'preset' AND proxy_preset_uuid IS NOT NULL) OR
    (proxy_mode != 'preset' AND proxy_preset_uuid IS NULL)
  );
"#,
            )
            .map_err(|error| format!("failed to add providers.proxy_preset_uuid: {error}"))?;
        }
    }
    super::set_user_version(&tx, 58)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v57->v58 migration: {error}"))?;
    Ok(())
}
