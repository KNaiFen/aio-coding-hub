//! Usage: SQLite migration v56->v57 - detach archived Codex profiles from provider models.

use rusqlite::Connection;

pub(super) fn migrate_v56_to_v57(conn: &mut Connection) -> crate::shared::error::AppResult<()> {
    let tx = conn
        .transaction()
        .map_err(|error| format!("failed to start v56->v57 transaction: {error}"))?;
    if super::ensure::table_exists(&tx, "codex_managed_profiles")? {
        tx.execute_batch(
            r#"
CREATE TABLE codex_managed_profiles_v57 (
  profile_uuid TEXT PRIMARY KEY,
  profile_name TEXT NOT NULL,
  profile_name_key TEXT NOT NULL UNIQUE,
  model_uuid TEXT NOT NULL,
  codex_home_path TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO codex_managed_profiles_v57 (
  profile_uuid, profile_name, profile_name_key, model_uuid, codex_home_path,
  content_sha256, created_at, updated_at
)
SELECT profile_uuid, profile_name, profile_name_key, model_uuid, codex_home_path,
       content_sha256, created_at, updated_at
  FROM codex_managed_profiles;
DROP TABLE codex_managed_profiles;
ALTER TABLE codex_managed_profiles_v57 RENAME TO codex_managed_profiles;
CREATE INDEX idx_codex_managed_profiles_model_uuid
  ON codex_managed_profiles(model_uuid);
"#,
        )
        .map_err(|error| format!("failed to detach archived Codex profiles: {error}"))?;
    }
    super::set_user_version(&tx, 57)?;
    tx.commit()
        .map_err(|error| format!("failed to commit v56->v57 migration: {error}"))?;
    Ok(())
}
