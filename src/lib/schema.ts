/**
 * Database schema (MariaDB / MySQL). The app creates missing tables itself on
 * its first access. The column lists also act as a whitelist: the query builder
 * in db.ts refuses every table or column that is not listed here.
 */
export type ColumnType = 'text' | 'int' | 'bool' | 'date';

interface Table {
  columns: Record<string, ColumnType>;
  /** Column used to find a row again after inserting it. */
  uuid?: boolean;
  ddl: string;
}

const ID = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const BIN = 'CHARACTER SET utf8mb4 COLLATE utf8mb4_bin';
const NOW = 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)';

/** In dependency order: a table only refers to tables listed before it. */
export const TABLES: Record<string, Table> = {
  settings: {
    columns: {
      id: 'int', app_name: 'text', primary_color: 'text', accent_color: 'text', logo_url: 'text', qr_base_url: 'text',
      label_headline: 'text', label_subtext: 'text', oidc_enabled: 'bool', oidc_issuer: 'text', oidc_client_id: 'text',
      oidc_client_secret: 'text', oidc_scopes: 'text', oidc_button_label: 'text', oidc_auto_create: 'bool',
      oidc_allowed_domains: 'text', smtp_host: 'text', smtp_port: 'int', smtp_secure: 'bool', smtp_user: 'text',
      smtp_password: 'text', smtp_from: 'text', updated_at: 'date',
    },
    ddl: `
      id SMALLINT NOT NULL PRIMARY KEY DEFAULT 1,
      app_name VARCHAR(255) NOT NULL DEFAULT 'Fuhrpark QR',
      primary_color VARCHAR(20) NOT NULL DEFAULT '#e2001a',
      accent_color VARCHAR(20) NOT NULL DEFAULT '#222222',
      logo_url TEXT,
      qr_base_url TEXT,
      label_headline VARCHAR(255) NOT NULL DEFAULT 'Fahrzeug-Service',
      label_subtext VARCHAR(255) NOT NULL DEFAULT 'Hier scannen',
      oidc_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      oidc_issuer TEXT,
      oidc_client_id TEXT,
      oidc_client_secret TEXT,
      oidc_scopes VARCHAR(500) NOT NULL DEFAULT 'openid email profile',
      oidc_button_label VARCHAR(255) NOT NULL DEFAULT 'Anmelden mit BRK.id',
      oidc_auto_create BOOLEAN NOT NULL DEFAULT FALSE,
      oidc_allowed_domains TEXT,
      smtp_host TEXT,
      smtp_port INT NOT NULL DEFAULT 587,
      smtp_secure BOOLEAN NOT NULL DEFAULT FALSE,
      smtp_user TEXT,
      smtp_password TEXT,
      smtp_from TEXT,
      updated_at ${NOW}`,
  },
  admin_users: {
    uuid: true,
    columns: {
      id: 'text', email: 'text', name: 'text', role: 'text', password_hash: 'text', password_salt: 'text', provider: 'text',
      oidc_sub: 'text', active: 'bool', created_at: 'date', last_login: 'date', reset_token_hash: 'text', reset_expires: 'date',
    },
    ddl: `
      id ${ID} NOT NULL PRIMARY KEY,
      email VARCHAR(320) ${BIN} NOT NULL UNIQUE,
      name VARCHAR(255) NOT NULL DEFAULT '',
      role ENUM('admin','editor') NOT NULL DEFAULT 'editor',
      password_hash VARCHAR(255),
      password_salt VARCHAR(255),
      provider ENUM('local','oidc') NOT NULL DEFAULT 'local',
      oidc_sub VARCHAR(255) ${BIN} UNIQUE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at ${NOW},
      last_login DATETIME(3) NULL,
      reset_token_hash VARCHAR(128) ${BIN},
      reset_expires DATETIME(3) NULL,
      KEY admin_users_reset_idx (reset_token_hash)`,
  },
  groups: {
    uuid: true,
    columns: { id: 'text', name: 'text', description: 'text', color: 'text', created_at: 'date' },
    ddl: `
      id ${ID} NOT NULL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      description VARCHAR(4000) NOT NULL DEFAULT '',
      color VARCHAR(20) NOT NULL DEFAULT '#888888',
      created_at ${NOW}`,
  },
  vehicles: {
    uuid: true,
    columns: {
      id: 'text', public_id: 'text', license_plate: 'text', name: 'text', group_id: 'text', vin: 'text', notes: 'text',
      label_headline: 'text', active: 'bool', created_at: 'date',
    },
    ddl: `
      id ${ID} NOT NULL PRIMARY KEY,
      public_id VARCHAR(64) ${BIN} NOT NULL UNIQUE,
      license_plate VARCHAR(255) NOT NULL DEFAULT '',
      name VARCHAR(255) NOT NULL DEFAULT '',
      group_id ${ID},
      vin VARCHAR(255) NOT NULL DEFAULT '',
      notes VARCHAR(8000) NOT NULL DEFAULT '',
      label_headline VARCHAR(255),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at ${NOW},
      CONSTRAINT vehicles_group_fk FOREIGN KEY (group_id) REFERENCES \`groups\`(id) ON DELETE SET NULL`,
  },
  links: {
    uuid: true,
    columns: {
      id: 'text', type: 'text', label: 'text', url: 'text', value: 'text', body: 'text', storage_path: 'text', mime: 'text',
      description: 'text', icon: 'text', sort_order: 'int', created_at: 'date', updated_at: 'date',
    },
    ddl: `
      id ${ID} NOT NULL PRIMARY KEY,
      type ENUM('link','pdf','phone','email','address','text','image') NOT NULL DEFAULT 'link',
      label VARCHAR(500) NOT NULL,
      url TEXT,
      value TEXT,
      body MEDIUMTEXT,
      storage_path VARCHAR(255),
      mime VARCHAR(100),
      description VARCHAR(4000) NOT NULL DEFAULT '',
      icon VARCHAR(255) NOT NULL DEFAULT 'lucide:Link',
      sort_order INT NOT NULL DEFAULT 0,
      created_at ${NOW},
      updated_at ${NOW}`,
  },
  link_placements: {
    uuid: true,
    columns: {
      id: 'text', link_id: 'text', scope: 'text', group_id: 'text', vehicle_id: 'text', position: 'int', enabled: 'bool',
      created_at: 'date',
    },
    ddl: `
      id ${ID} NOT NULL PRIMARY KEY,
      link_id ${ID} NOT NULL,
      scope ENUM('global','group','vehicle') NOT NULL,
      group_id ${ID},
      vehicle_id ${ID},
      position INT NOT NULL DEFAULT 0,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at ${NOW},
      CONSTRAINT placements_link_fk FOREIGN KEY (link_id) REFERENCES links(id) ON DELETE CASCADE,
      CONSTRAINT placements_group_fk FOREIGN KEY (group_id) REFERENCES \`groups\`(id) ON DELETE CASCADE,
      CONSTRAINT placements_vehicle_fk FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE`,
  },
  group_link_order: {
    columns: { group_id: 'text', link_id: 'text', position: 'int' },
    ddl: `
      group_id ${ID} NOT NULL,
      link_id ${ID} NOT NULL,
      position INT NOT NULL DEFAULT 0,
      PRIMARY KEY (group_id, link_id),
      CONSTRAINT order_group_fk FOREIGN KEY (group_id) REFERENCES \`groups\`(id) ON DELETE CASCADE,
      CONSTRAINT order_link_fk FOREIGN KEY (link_id) REFERENCES links(id) ON DELETE CASCADE`,
  },
  icons: {
    uuid: true,
    columns: { id: 'text', name: 'text', storage_path: 'text', created_at: 'date' },
    ddl: `
      id ${ID} NOT NULL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      storage_path VARCHAR(255) NOT NULL,
      created_at ${NOW}`,
  },
  scans: {
    columns: { id: 'int', vehicle_id: 'text', created_at: 'date', user_agent: 'text', referrer: 'text', ip_hash: 'text' },
    ddl: `
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      vehicle_id ${ID} NOT NULL,
      created_at ${NOW},
      user_agent TEXT,
      referrer TEXT,
      ip_hash VARCHAR(64),
      KEY scans_created_idx (created_at),
      CONSTRAINT scans_vehicle_fk FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE`,
  },
};

/** Uploaded files, in pieces that stay below the server's packet size limit. */
const FILES_DDL = `
  bucket VARCHAR(32) ${BIN} NOT NULL,
  path VARCHAR(200) ${BIN} NOT NULL,
  seq INT NOT NULL,
  mime VARCHAR(100) NOT NULL,
  data MEDIUMBLOB NOT NULL,
  PRIMARY KEY (bucket, path, seq)`;

export const SCHEMA_SQL = [
  ...Object.entries(TABLES).map(([name, t]) => [name, t.ddl]),
  ['files', FILES_DDL],
].map(
  ([name, ddl]) =>
    `CREATE TABLE IF NOT EXISTS \`${name}\` (${ddl}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
);
