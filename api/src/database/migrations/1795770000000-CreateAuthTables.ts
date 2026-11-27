import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateAuthTables1795770000000 implements MigrationInterface {
  name = 'CreateAuthTables1795770000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    const id = 'CHAR(24) CHARACTER SET ascii COLLATE ascii_bin'
    await queryRunner.query(`
      CREATE TABLE api_keys (
        id ${id} NOT NULL,
        api_key VARCHAR(64) NOT NULL,
        name VARCHAR(255) NOT NULL DEFAULT 'API Key',
        hashed_api_key VARCHAR(255) NOT NULL,
        hashed_api_key_sha256 CHAR(64) NULL,
        user ${id} NOT NULL,
        usage_count INT UNSIGNED NOT NULL DEFAULT 0,
        last_used_at DATETIME(3) NULL,
        revoked_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_api_keys_sha256 (hashed_api_key_sha256),
        KEY IDX_api_keys_masked_key (api_key),
        KEY IDX_api_keys_user_created_at (user, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE api_key_tombstones (
        api_key_id ${id} NOT NULL,
        user_id ${id} NOT NULL,
        deleted_at DATETIME(3) NOT NULL,
        api_key JSON NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (api_key_id),
        KEY IDX_api_key_tombstones_user_deleted_at (user_id, deleted_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE password_resets (
        id ${id} NOT NULL,
        user ${id} NOT NULL,
        otp VARCHAR(255) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        attempts INT UNSIGNED NOT NULL DEFAULT 0,
        email VARCHAR(320) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_password_resets_user_created_at (user, created_at),
        KEY IDX_password_resets_user_expires_at (user, expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE email_verifications (
        id ${id} NOT NULL,
        user ${id} NOT NULL,
        verification_code VARCHAR(255) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        email VARCHAR(320) NULL,
        source VARCHAR(32) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_email_verifications_user_created_at (user, created_at),
        KEY IDX_email_verifications_user_expires_at (user, expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE email_history (
        id ${id} NOT NULL,
        user ${id} NOT NULL,
        old_email VARCHAR(320) NOT NULL,
        new_email VARCHAR(320) NOT NULL,
        source VARCHAR(16) NOT NULL,
        reason VARCHAR(255) NULL,
        old_email_verified_at DATETIME(3) NULL,
        changed_at DATETIME(3) NOT NULL,
        actor JSON NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_email_history_user_changed_at (user, changed_at),
        KEY IDX_email_history_user_source_changed_at (user, source, changed_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE access_footprints (
        id ${id} NOT NULL,
        user ${id} NOT NULL,
        channel VARCHAR(16) NOT NULL,
        ip VARCHAR(64) NOT NULL,
        country VARCHAR(2) NULL,
        region VARCHAR(128) NULL,
        region_code VARCHAR(32) NULL,
        city VARCHAR(128) NULL,
        timezone VARCHAR(128) NULL,
        asn INT UNSIGNED NULL,
        client VARCHAR(64) NULL,
        api_key ${id} NULL,
        first_seen_at DATETIME(3) NOT NULL,
        last_seen_at DATETIME(3) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_access_footprints_origin (user, channel, ip),
        KEY IDX_access_footprints_last_seen_at (last_seen_at),
        KEY IDX_access_footprints_user_channel (user, channel)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE access_footprints')
    await queryRunner.query('DROP TABLE email_history')
    await queryRunner.query('DROP TABLE email_verifications')
    await queryRunner.query('DROP TABLE password_resets')
    await queryRunner.query('DROP TABLE api_key_tombstones')
    await queryRunner.query('DROP TABLE api_keys')
  }
}
