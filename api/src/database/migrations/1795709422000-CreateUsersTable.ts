import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateUsersTable1795709422000 implements MigrationInterface {
  name = 'CreateUsersTable1795709422000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE users (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        name VARCHAR(255) NULL,
        email VARCHAR(320) NOT NULL,
        google_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
        avatar VARCHAR(2048) NULL,
        phone VARCHAR(64) NULL,
        password VARCHAR(255) NULL,
        role VARCHAR(16) NOT NULL DEFAULT 'REGULAR',
        last_login_at DATETIME(3) NULL,
        email_verified_at DATETIME(3) NULL,
        email_verification_waived_at DATETIME(3) NULL,
        email_verification_waived_reason TEXT NULL,
        is_banned TINYINT(1) NOT NULL DEFAULT 0,
        account_deletion_requested_at DATETIME(3) NULL,
        account_deletion_reason TEXT NULL,
        meta JSON NULL,
        signup_source VARCHAR(100) NULL,
        signup_device VARCHAR(32) NULL,
        client JSON NULL,
        signup_country CHAR(2) NULL,
        signup_location JSON NULL,
        access JSON NULL,
        attribution JSON NULL,
        marketing_opt_in TINYINT(1) NULL,
        email_preferences JSON NULL,
        milestones JSON NULL,
        rollup JSON NULL,
        onboarding JSON NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_users_email (email),
        UNIQUE KEY UQ_users_google_id (google_id),
        KEY IDX_users_signup_source_created_at (signup_source, created_at),
        KEY IDX_users_signup_country_created_at (signup_country, created_at),
        KEY IDX_users_signup_device_created_at (signup_device, created_at),
        KEY IDX_users_email_verified_at (email_verified_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE users')
  }
}
