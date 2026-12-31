"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const mysql = require("mysql2/promise");

const driver = (process.env.DB_DRIVER || "sqlite").trim().toLowerCase();
if (!["sqlite", "mysql"].includes(driver)) {
  throw new Error("DB_DRIVER must be either sqlite or mysql.");
}

let sqlite;
let pool;
let sqliteQueue = Promise.resolve();

if (driver === "sqlite") {
  const filename = path.resolve(__dirname, process.env.DATABASE_PATH || "data/moviex.sqlite");
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  sqlite = new Database(filename);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.function("moviex_filename_contains", (filename, term) =>
    Number(filename.toLocaleLowerCase("hu").includes(term.toLocaleLowerCase("hu"))));
}

function serializeSqlite(task) {
  const result = sqliteQueue.then(task);
  sqliteQueue = result.then(() => undefined, () => undefined);
  return result;
}

function sqliteMethods(connection) {
  return {
    get: async (sql, parameters = []) => connection.prepare(sql).get(...parameters),
    all: async (sql, parameters = []) => connection.prepare(sql).all(...parameters),
    run: async (sql, parameters = []) => {
      const result = connection.prepare(sql).run(...parameters);
      return { changes: result.changes, insertId: Number(result.lastInsertRowid) };
    }
  };
}

function mysqlMethods(connection) {
  return {
    get: async (sql, parameters = []) => {
      const [rows] = await connection.execute(sql, parameters);
      return rows[0];
    },
    all: async (sql, parameters = []) => {
      const [rows] = await connection.execute(sql, parameters);
      return rows;
    },
    run: async (sql, parameters = []) => {
      const [result] = await connection.execute(sql, parameters);
      return { changes: result.affectedRows, insertId: Number(result.insertId) };
    }
  };
}

const db = {
  driver,

  async initialize() {
    if (driver === "sqlite") {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
          display_name TEXT NOT NULL DEFAULT '',
          email_notifications INTEGER NOT NULL DEFAULT 1 CHECK (email_notifications IN (0, 1)),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS passkey_challenges (
          challenge_id TEXT PRIMARY KEY,
          challenge TEXT NOT NULL,
          purpose TEXT NOT NULL CHECK (purpose IN ('login', 'register')),
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS passkey_credentials (
          credential_id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          public_key TEXT NOT NULL,
          counter INTEGER NOT NULL DEFAULT 0,
          transports TEXT NOT NULL DEFAULT '[]',
          device_type TEXT NOT NULL DEFAULT 'singleDevice',
          backed_up INTEGER NOT NULL DEFAULT 0 CHECK (backed_up IN (0, 1)),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_password_resets (
          token_hash TEXT PRIMARY KEY,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS password_resets (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS favorites (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          tmdb_id INTEGER NOT NULL,
          record_json TEXT NOT NULL,
          saved_at TEXT NOT NULL,
          PRIMARY KEY (user_id, media_type, tmdb_id)
        );

        CREATE TABLE IF NOT EXISTS catalog_titles (
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          tmdb_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          record_json TEXT NOT NULL,
          added_at TEXT NOT NULL,
          added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          PRIMARY KEY (media_type, tmdb_id)
        );

        CREATE TABLE IF NOT EXISTS watch_progress (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          tmdb_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          season_number INTEGER,
          episode_number INTEGER,
          position_seconds INTEGER NOT NULL DEFAULT 0,
          record_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, media_type, tmdb_id)
        );

        CREATE TABLE IF NOT EXISTS watched_episodes (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          media_type TEXT NOT NULL CHECK (media_type = 'tv'),
          tmdb_id INTEGER NOT NULL,
          season_number INTEGER NOT NULL,
          episode_number INTEGER NOT NULL,
          watched_at TEXT NOT NULL,
          PRIMARY KEY (user_id, media_type, tmdb_id, season_number, episode_number)
        );

        CREATE TABLE IF NOT EXISTS active_playbacks (
          playback_id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          tmdb_id INTEGER NOT NULL,
          last_seen INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS device_pairings (
          poll_token_hash TEXT PRIMARY KEY,
          code_hash TEXT NOT NULL UNIQUE,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          device_id TEXT,
          claimed_by INTEGER REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS paired_devices (
          device_id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          device_name TEXT NOT NULL,
          session_token_hash TEXT NOT NULL,
          last_seen INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS device_commands (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          device_id TEXT NOT NULL REFERENCES paired_devices(device_id) ON DELETE CASCADE,
          command_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS uploaded_videos (
          id TEXT PRIMARY KEY,
          filename TEXT NOT NULL,
          extension TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS folder_videos (
          video_id TEXT PRIMARY KEY REFERENCES uploaded_videos(id) ON DELETE CASCADE,
          path_hash TEXT NOT NULL UNIQUE,
          relative_path TEXT NOT NULL,
          mtime_ms INTEGER NOT NULL,
          status TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS media_links (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          tmdb_id INTEGER NOT NULL,
          season_number INTEGER,
          episode_number INTEGER,
          title TEXT NOT NULL,
          label TEXT NOT NULL,
          url TEXT NOT NULL,
          player_type TEXT NOT NULL CHECK (player_type IN ('video', 'youtube', 'iframe')),
          adblock_mode TEXT NOT NULL DEFAULT 'auto' CHECK (adblock_mode IN ('auto', 'on', 'off')),
          url_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          UNIQUE (media_type, tmdb_id, url_hash)
        );

        CREATE TABLE IF NOT EXISTS media_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          note TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'approved', 'rejected', 'available')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reviews (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
          tmdb_id INTEGER NOT NULL,
          title TEXT NOT NULL,
          rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 10),
          comment TEXT NOT NULL DEFAULT '',
          record_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, media_type, tmdb_id)
        );

        CREATE TABLE IF NOT EXISTS shared_lists (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          token TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS direct_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id INTEGER NOT NULL,
          recipient_id INTEGER NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL,
          read_at TEXT
        );
        CREATE INDEX IF NOT EXISTS direct_messages_sender_idx ON direct_messages(sender_id, id);
        CREATE INDEX IF NOT EXISTS direct_messages_recipient_idx ON direct_messages(recipient_id, id);

        CREATE TABLE IF NOT EXISTS activity_preferences (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
        );
        CREATE TABLE IF NOT EXISTS screen_share_preferences (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
          auto_accept INTEGER NOT NULL DEFAULT 1 CHECK (auto_accept IN (0, 1)),
          auto_hide_indicator INTEGER NOT NULL DEFAULT 1 CHECK (auto_hide_indicator IN (0, 1)),
          indicator_hide_seconds INTEGER NOT NULL DEFAULT 4,
          auto_content_only INTEGER NOT NULL DEFAULT 1 CHECK (auto_content_only IN (0, 1)),
          auto_fullscreen INTEGER NOT NULL DEFAULT 1 CHECK (auto_fullscreen IN (0, 1))
        );
        CREATE TABLE IF NOT EXISTS activity_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          detail TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS activity_events_user_idx ON activity_events(user_id, id);
        CREATE TABLE IF NOT EXISTS activity_playbacks (
          playback_id TEXT PRIMARY KEY REFERENCES active_playbacks(playback_id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          detail TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS email_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          recipient TEXT NOT NULL,
          subject TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
          error TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          actor_email TEXT NOT NULL DEFAULT '',
          action TEXT NOT NULL,
          target TEXT NOT NULL DEFAULT '',
          details TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
        CREATE INDEX IF NOT EXISTS passkey_challenges_expiry_idx ON passkey_challenges(expires_at);
        CREATE INDEX IF NOT EXISTS passkey_credentials_user_idx ON passkey_credentials(user_id);
        CREATE INDEX IF NOT EXISTS users_created_idx ON users(created_at);
        CREATE INDEX IF NOT EXISTS catalog_titles_added_idx ON catalog_titles(added_at);
        CREATE INDEX IF NOT EXISTS watch_progress_user_idx ON watch_progress(user_id, updated_at);
        CREATE INDEX IF NOT EXISTS active_playbacks_user_idx ON active_playbacks(user_id, last_seen);
        CREATE INDEX IF NOT EXISTS device_pairings_expiry_idx ON device_pairings(expires_at);
        CREATE INDEX IF NOT EXISTS paired_devices_user_idx ON paired_devices(user_id, last_seen);
        CREATE INDEX IF NOT EXISTS device_commands_target_idx ON device_commands(device_id, expires_at);
        CREATE INDEX IF NOT EXISTS media_links_title_idx ON media_links(media_type, tmdb_id);
        CREATE INDEX IF NOT EXISTS media_requests_user_idx ON media_requests(user_id, created_at);
        CREATE INDEX IF NOT EXISTS media_requests_status_idx ON media_requests(status, created_at);
        CREATE INDEX IF NOT EXISTS reviews_title_idx ON reviews(media_type, tmdb_id, updated_at);
        CREATE INDEX IF NOT EXISTS reviews_user_idx ON reviews(user_id, updated_at);
        CREATE INDEX IF NOT EXISTS shared_lists_token_idx ON shared_lists(token);
        CREATE INDEX IF NOT EXISTS email_log_created_idx ON email_log(created_at);
        CREATE INDEX IF NOT EXISTS email_log_user_idx ON email_log(user_id, created_at);
        CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit_log(created_at);
      `);
      const userColumns = new Set(sqlite.pragma("table_info(users)").map((column) => column.name));
      if (!userColumns.has("display_name")) {
        sqlite.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
      }
      if (!userColumns.has("email_notifications")) {
        sqlite.exec("ALTER TABLE users ADD COLUMN email_notifications INTEGER NOT NULL DEFAULT 1");
      }
      const screenShareColumns = new Set(sqlite.pragma("table_info(screen_share_preferences)").map((column) => column.name));
      if (!screenShareColumns.has("auto_accept")) {
        sqlite.exec("ALTER TABLE screen_share_preferences ADD COLUMN auto_accept INTEGER NOT NULL DEFAULT 1");
      }
      if (!screenShareColumns.has("auto_hide_indicator")) {
        sqlite.exec("ALTER TABLE screen_share_preferences ADD COLUMN auto_hide_indicator INTEGER NOT NULL DEFAULT 1");
      }
      if (!screenShareColumns.has("indicator_hide_seconds")) {
        sqlite.exec("ALTER TABLE screen_share_preferences ADD COLUMN indicator_hide_seconds INTEGER NOT NULL DEFAULT 4");
      }
      if (!screenShareColumns.has("auto_content_only")) {
        sqlite.exec("ALTER TABLE screen_share_preferences ADD COLUMN auto_content_only INTEGER NOT NULL DEFAULT 1");
      }
      if (!screenShareColumns.has("auto_fullscreen")) {
        sqlite.exec("ALTER TABLE screen_share_preferences ADD COLUMN auto_fullscreen INTEGER NOT NULL DEFAULT 1");
      }
      const pairingColumns = new Set(sqlite.pragma("table_info(device_pairings)").map((column) => column.name));
      if (!pairingColumns.has("device_id")) {
        sqlite.exec("ALTER TABLE device_pairings ADD COLUMN device_id TEXT");
      }
      const mediaLinksSchema = sqlite.prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'media_links'"
      ).get().sql;
      if (!mediaLinksSchema.includes("'iframe'")) {
        sqlite.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE media_links_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
            tmdb_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            label TEXT NOT NULL,
            url TEXT NOT NULL,
            player_type TEXT NOT NULL CHECK (player_type IN ('video', 'youtube', 'iframe')),
            url_hash TEXT NOT NULL,
            created_at TEXT NOT NULL,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            UNIQUE (media_type, tmdb_id, url_hash)
          );
          INSERT INTO media_links_new
            (id, media_type, tmdb_id, title, label, url, player_type, url_hash, created_at, created_by)
          SELECT id, media_type, tmdb_id, title, label, url, player_type, url_hash, created_at, created_by
          FROM media_links;
          DROP TABLE media_links;
          ALTER TABLE media_links_new RENAME TO media_links;
          CREATE INDEX media_links_title_idx ON media_links(media_type, tmdb_id);
          COMMIT;
        `);
      }
      const mediaLinkColumns = new Set(sqlite.pragma("table_info(media_links)").map((column) => column.name));
      if (!mediaLinkColumns.has("season_number")) {
        sqlite.exec("ALTER TABLE media_links ADD COLUMN season_number INTEGER");
      }
      if (!mediaLinkColumns.has("episode_number")) {
        sqlite.exec("ALTER TABLE media_links ADD COLUMN episode_number INTEGER");
      }
      if (!mediaLinkColumns.has("adblock_mode")) {
        sqlite.exec("ALTER TABLE media_links ADD COLUMN adblock_mode TEXT NOT NULL DEFAULT 'auto'");
      }
      sqlite.exec(`
        CREATE INDEX IF NOT EXISTS media_links_episode_idx
        ON media_links(media_type, tmdb_id, season_number, episode_number)
      `);
      return;
    }

    const port = Number(process.env.MYSQL_PORT || 3306);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("MYSQL_PORT must be a valid TCP port between 1 and 65535.");
    }
    if (!process.env.MYSQL_DATABASE || !process.env.MYSQL_USER) {
      throw new Error("Set MYSQL_DATABASE and MYSQL_USER in .env when DB_DRIVER=mysql.");
    }

    pool = mysql.createPool({
      host: process.env.MYSQL_HOST || "127.0.0.1",
      port,
      user: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD || "",
      database: process.env.MYSQL_DATABASE,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      charset: "utf8mb4"
    });

    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        email VARCHAR(254) NOT NULL,
        password_salt CHAR(32) NOT NULL,
        password_hash CHAR(128) NOT NULL,
        role ENUM('user', 'admin') NOT NULL DEFAULT 'user',
        display_name VARCHAR(40) NOT NULL DEFAULT '',
        email_notifications TINYINT UNSIGNED NOT NULL DEFAULT 1,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY users_email_unique (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [existingUserColumns] = await pool.query("SHOW COLUMNS FROM users");
    if (!existingUserColumns.some((column) => column.Field === "display_name")) {
      await pool.query("ALTER TABLE users ADD COLUMN display_name VARCHAR(40) NOT NULL DEFAULT '' AFTER role");
    }
    if (!existingUserColumns.some((column) => column.Field === "email_notifications")) {
      await pool.query("ALTER TABLE users ADD COLUMN email_notifications TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER display_name");
    }
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash CHAR(64) NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        expires_at BIGINT UNSIGNED NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (token_hash),
        KEY sessions_expiry_idx (expires_at),
        CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS passkey_challenges (
        challenge_id CHAR(64) NOT NULL,
        challenge VARCHAR(255) NOT NULL,
        purpose ENUM('login', 'register') NOT NULL,
        user_id BIGINT UNSIGNED NULL,
        expires_at BIGINT UNSIGNED NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (challenge_id),
        KEY passkey_challenges_expiry_idx (expires_at),
        CONSTRAINT passkey_challenges_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS passkey_credentials (
        credential_id VARCHAR(512) NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        public_key TEXT NOT NULL,
        counter BIGINT UNSIGNED NOT NULL DEFAULT 0,
        transports TEXT NOT NULL,
        device_type VARCHAR(32) NOT NULL DEFAULT 'singleDevice',
        backed_up TINYINT UNSIGNED NOT NULL DEFAULT 0,
        created_at VARCHAR(32) NOT NULL,
        updated_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (credential_id),
        KEY passkey_credentials_user_idx (user_id),
        CONSTRAINT passkey_credentials_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS admin_password_resets (
        token_hash CHAR(64) NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (token_hash)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS password_resets (
        token_hash CHAR(64) NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        expires_at BIGINT UNSIGNED NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (token_hash),
        KEY password_resets_expiry_idx (expires_at),
        CONSTRAINT password_resets_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS favorites (
        user_id BIGINT UNSIGNED NOT NULL,
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        record_json LONGTEXT NOT NULL,
        saved_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (user_id, media_type, tmdb_id),
        CONSTRAINT favorites_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS catalog_titles (
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        title VARCHAR(300) NOT NULL,
        record_json LONGTEXT NOT NULL,
        added_at VARCHAR(32) NOT NULL,
        added_by BIGINT UNSIGNED NULL,
        PRIMARY KEY (media_type, tmdb_id),
        KEY catalog_titles_added_idx (added_at),
        CONSTRAINT catalog_titles_added_by_fk FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS watch_progress (
        user_id BIGINT UNSIGNED NOT NULL,
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        title VARCHAR(300) NOT NULL,
        season_number SMALLINT UNSIGNED NULL,
        episode_number SMALLINT UNSIGNED NULL,
        position_seconds INT UNSIGNED NOT NULL DEFAULT 0,
        record_json LONGTEXT NOT NULL,
        updated_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (user_id, media_type, tmdb_id),
        KEY watch_progress_user_idx (user_id, updated_at),
        CONSTRAINT watch_progress_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS watched_episodes (
        user_id BIGINT UNSIGNED NOT NULL,
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        season_number SMALLINT UNSIGNED NOT NULL,
        episode_number SMALLINT UNSIGNED NOT NULL,
        watched_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (user_id, media_type, tmdb_id, season_number, episode_number),
        CONSTRAINT watched_episodes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS active_playbacks (
        playback_id CHAR(36) NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        last_seen BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (playback_id),
        KEY active_playbacks_user_idx (user_id, last_seen),
        CONSTRAINT active_playbacks_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS device_pairings (
        poll_token_hash CHAR(64) NOT NULL,
        code_hash CHAR(64) NOT NULL,
        created_at BIGINT UNSIGNED NOT NULL,
        expires_at BIGINT UNSIGNED NOT NULL,
        device_id CHAR(64) NULL,
        claimed_by BIGINT UNSIGNED NULL,
        PRIMARY KEY (poll_token_hash),
        UNIQUE KEY device_pairings_code_unique (code_hash),
        KEY device_pairings_expiry_idx (expires_at),
        CONSTRAINT device_pairings_user_fk FOREIGN KEY (claimed_by) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [pairingColumns] = await pool.query("SHOW COLUMNS FROM device_pairings");
    if (!pairingColumns.some((column) => column.Field === "device_id")) {
      await pool.query("ALTER TABLE device_pairings ADD COLUMN device_id CHAR(64) NULL");
    }
    await pool.query(`
      CREATE TABLE IF NOT EXISTS paired_devices (
        device_id CHAR(64) NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        device_name VARCHAR(100) NOT NULL,
        session_token_hash CHAR(64) NOT NULL,
        last_seen BIGINT UNSIGNED NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (device_id),
        KEY paired_devices_user_idx (user_id, last_seen),
        CONSTRAINT paired_devices_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS device_commands (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        device_id CHAR(64) NOT NULL,
        command_json LONGTEXT NOT NULL,
        created_at BIGINT UNSIGNED NOT NULL,
        expires_at BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY device_commands_target_idx (device_id, expires_at),
        CONSTRAINT device_commands_device_fk FOREIGN KEY (device_id) REFERENCES paired_devices(device_id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS uploaded_videos (
        id CHAR(36) NOT NULL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL,
        extension VARCHAR(8) NOT NULL,
        size_bytes BIGINT UNSIGNED NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        created_by BIGINT UNSIGNED NULL,
        CONSTRAINT uploaded_videos_created_by_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS folder_videos (
        video_id CHAR(36) NOT NULL PRIMARY KEY,
        path_hash CHAR(64) NOT NULL UNIQUE,
        relative_path TEXT NOT NULL,
        mtime_ms BIGINT NOT NULL,
        status VARCHAR(16) NOT NULL,
        CONSTRAINT folder_videos_video_fk FOREIGN KEY (video_id) REFERENCES uploaded_videos(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS media_links (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        season_number SMALLINT UNSIGNED NULL,
        episode_number SMALLINT UNSIGNED NULL,
        title VARCHAR(300) NOT NULL,
        label VARCHAR(100) NOT NULL,
        url VARCHAR(2048) NOT NULL,
        player_type ENUM('video', 'youtube', 'iframe') NOT NULL,
        adblock_mode ENUM('auto', 'on', 'off') NOT NULL DEFAULT 'auto',
        url_hash CHAR(64) NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        created_by BIGINT UNSIGNED NULL,
        PRIMARY KEY (id),
        UNIQUE KEY media_links_title_url_unique (media_type, tmdb_id, url_hash),
        KEY media_links_title_idx (media_type, tmdb_id),
        KEY media_links_episode_idx (media_type, tmdb_id, season_number, episode_number),
        CONSTRAINT media_links_created_by_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [mediaLinkColumns] = await pool.query("SHOW COLUMNS FROM media_links");
    const columnNames = new Set(mediaLinkColumns.map((column) => column.Field));
    if (!columnNames.has("season_number")) {
      await pool.query("ALTER TABLE media_links ADD COLUMN season_number SMALLINT UNSIGNED NULL");
    }
    if (!columnNames.has("episode_number")) {
      await pool.query("ALTER TABLE media_links ADD COLUMN episode_number SMALLINT UNSIGNED NULL");
    }
    if (!columnNames.has("adblock_mode")) {
      await pool.query("ALTER TABLE media_links ADD COLUMN adblock_mode ENUM('auto', 'on', 'off') NOT NULL DEFAULT 'auto'");
    }
    const [mediaLinkIndexes] = await pool.query("SHOW INDEX FROM media_links");
    if (!mediaLinkIndexes.some((index) => index.Key_name === "media_links_episode_idx")) {
      await pool.query("CREATE INDEX media_links_episode_idx ON media_links(media_type, tmdb_id, season_number, episode_number)");
    }
    await pool.query(
      "ALTER TABLE media_links MODIFY player_type ENUM('video', 'youtube', 'iframe') NOT NULL"
    );
    await pool.query(`
      CREATE TABLE IF NOT EXISTS media_requests (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id BIGINT UNSIGNED NOT NULL,
        title VARCHAR(120) NOT NULL,
        media_type VARCHAR(8) NOT NULL,
        note VARCHAR(500) NOT NULL DEFAULT '',
        status ENUM('pending', 'approved', 'rejected', 'available') NOT NULL DEFAULT 'pending',
        created_at VARCHAR(32) NOT NULL,
        updated_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (id),
        KEY media_requests_user_idx (user_id, created_at),
        KEY media_requests_status_idx (status, created_at),
        CONSTRAINT media_requests_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS reviews (
        user_id BIGINT UNSIGNED NOT NULL,
        media_type VARCHAR(8) NOT NULL,
        tmdb_id BIGINT UNSIGNED NOT NULL,
        title VARCHAR(300) NOT NULL,
        rating TINYINT UNSIGNED NOT NULL,
        comment TEXT NOT NULL,
        record_json LONGTEXT NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        updated_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (user_id, media_type, tmdb_id),
        KEY reviews_title_idx (media_type, tmdb_id, updated_at),
        KEY reviews_user_idx (user_id, updated_at),
        CONSTRAINT reviews_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS shared_lists (
        user_id BIGINT UNSIGNED NOT NULL,
        token CHAR(32) NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (user_id),
        UNIQUE KEY shared_lists_token_unique (token),
        CONSTRAINT shared_lists_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS direct_messages (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        sender_id BIGINT UNSIGNED NOT NULL,
        recipient_id BIGINT UNSIGNED NOT NULL,
        body TEXT NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        read_at VARCHAR(32) NULL,
        PRIMARY KEY (id),
        KEY direct_messages_sender_idx (sender_id, id),
        KEY direct_messages_recipient_idx (recipient_id, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS activity_preferences (
        user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        enabled TINYINT UNSIGNED NOT NULL DEFAULT 1,
        CONSTRAINT activity_preferences_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS screen_share_preferences (
        user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        enabled TINYINT UNSIGNED NOT NULL DEFAULT 1,
        auto_accept TINYINT UNSIGNED NOT NULL DEFAULT 1,
        auto_hide_indicator TINYINT UNSIGNED NOT NULL DEFAULT 1,
        indicator_hide_seconds SMALLINT UNSIGNED NOT NULL DEFAULT 4,
        auto_content_only TINYINT UNSIGNED NOT NULL DEFAULT 1,
        auto_fullscreen TINYINT UNSIGNED NOT NULL DEFAULT 1,
        CONSTRAINT screen_share_preferences_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [screenShareColumns] = await pool.query("SHOW COLUMNS FROM screen_share_preferences");
    const screenShareColumnNames = new Set(screenShareColumns.map((column) => column.Field));
    if (!screenShareColumnNames.has("auto_accept")) {
      await pool.query("ALTER TABLE screen_share_preferences ADD COLUMN auto_accept TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER enabled");
    }
    if (!screenShareColumnNames.has("auto_hide_indicator")) {
      await pool.query("ALTER TABLE screen_share_preferences ADD COLUMN auto_hide_indicator TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER auto_accept");
    }
    if (!screenShareColumnNames.has("indicator_hide_seconds")) {
      await pool.query("ALTER TABLE screen_share_preferences ADD COLUMN indicator_hide_seconds SMALLINT UNSIGNED NOT NULL DEFAULT 4 AFTER auto_hide_indicator");
    }
    if (!screenShareColumnNames.has("auto_content_only")) {
      await pool.query("ALTER TABLE screen_share_preferences ADD COLUMN auto_content_only TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER indicator_hide_seconds");
    }
    if (!screenShareColumnNames.has("auto_fullscreen")) {
      await pool.query("ALTER TABLE screen_share_preferences ADD COLUMN auto_fullscreen TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER auto_content_only");
    }
    await pool.query(`
      CREATE TABLE IF NOT EXISTS activity_events (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        kind VARCHAR(32) NOT NULL,
        detail TEXT NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        KEY activity_events_user_idx (user_id, id),
        CONSTRAINT activity_events_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS activity_playbacks (
        playback_id CHAR(36) NOT NULL PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        detail TEXT NOT NULL,
        CONSTRAINT activity_playbacks_lease_fk FOREIGN KEY (playback_id) REFERENCES active_playbacks(playback_id) ON DELETE CASCADE,
        CONSTRAINT activity_playbacks_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS email_log (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id BIGINT UNSIGNED NULL,
        recipient VARCHAR(254) NOT NULL,
        subject VARCHAR(200) NOT NULL,
        kind VARCHAR(40) NOT NULL,
        status ENUM('sent', 'failed', 'skipped') NOT NULL,
        error VARCHAR(500) NOT NULL DEFAULT '',
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (id),
        KEY email_log_created_idx (created_at),
        KEY email_log_user_idx (user_id, created_at),
        CONSTRAINT email_log_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS admin_audit_log (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        actor_id BIGINT UNSIGNED NULL,
        actor_email VARCHAR(254) NOT NULL DEFAULT '',
        action VARCHAR(60) NOT NULL,
        target VARCHAR(254) NOT NULL DEFAULT '',
        details VARCHAR(500) NOT NULL DEFAULT '',
        created_at VARCHAR(32) NOT NULL,
        PRIMARY KEY (id),
        KEY admin_audit_created_idx (created_at),
        CONSTRAINT admin_audit_actor_fk FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  },

  get(sql, parameters = []) {
    return driver === "sqlite"
      ? serializeSqlite(() => sqliteMethods(sqlite).get(sql, parameters))
      : mysqlMethods(pool).get(sql, parameters);
  },

  all(sql, parameters = []) {
    return driver === "sqlite"
      ? serializeSqlite(() => sqliteMethods(sqlite).all(sql, parameters))
      : mysqlMethods(pool).all(sql, parameters);
  },

  run(sql, parameters = []) {
    return driver === "sqlite"
      ? serializeSqlite(() => sqliteMethods(sqlite).run(sql, parameters))
      : mysqlMethods(pool).run(sql, parameters);
  },

  transaction(work) {
    if (driver === "sqlite") {
      return serializeSqlite(async () => {
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          const result = await work(sqliteMethods(sqlite));
          sqlite.exec("COMMIT");
          return result;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      });
    }
    return (async () => {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const result = await work(mysqlMethods(connection));
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    })();
  },

  async close() {
    if (driver === "sqlite") {
      await sqliteQueue;
      sqlite.close();
    } else if (pool) {
      await pool.end();
    }
  }
};

module.exports = db;
