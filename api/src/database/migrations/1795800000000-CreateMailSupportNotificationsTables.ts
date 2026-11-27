import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateMailSupportNotificationsTables1795800000000 implements MigrationInterface {
  name = 'CreateMailSupportNotificationsTables1795800000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE sent_emails (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        source VARCHAR(16) NOT NULL,
        category VARCHAR(100) NULL,
        type VARCHAR(100) NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        \`to\` JSON NOT NULL,
        cc JSON NOT NULL,
        \`from\` VARCHAR(320) NULL,
        reply_to VARCHAR(320) NULL,
        subject VARCHAR(998) NULL,
        html LONGTEXT NULL,
        status VARCHAR(16) NOT NULL,
        error TEXT NULL,
        provider_message_id VARCHAR(255) NULL,
        provider_response TEXT NULL,
        meta JSON NOT NULL,
        sent_at DATETIME(3) NOT NULL,
        backfill_key VARCHAR(190) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_sent_emails_backfill_key (backfill_key),
        KEY IDX_sent_emails_user_sent_at (user_id, sent_at),
        KEY IDX_sent_emails_sent_at (sent_at),
        KEY IDX_sent_emails_type_sent_at (type, sent_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE email_templates (
        \`key\` VARCHAR(100) NOT NULL,
        subject TEXT NULL,
        preheader TEXT NULL,
        body LONGTEXT NULL,
        base_subject TEXT NULL,
        base_preheader TEXT NULL,
        base_body LONGTEXT NULL,
        enabled TINYINT(1) NULL,
        version INT NOT NULL DEFAULT 1,
        updated_by VARCHAR(255) NULL,
        history JSON NOT NULL,
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE email_suppressions (
        email VARCHAR(320) NOT NULL,
        reason VARCHAR(16) NOT NULL,
        source VARCHAR(32) NOT NULL DEFAULT 'ses',
        at DATETIME(3) NOT NULL,
        detail VARCHAR(200) NULL,
        PRIMARY KEY (email)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE support_messages (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(320) NOT NULL,
        phone VARCHAR(64) NULL,
        category VARCHAR(64) NOT NULL,
        message TEXT NOT NULL,
        ip VARCHAR(45) NULL,
        user_agent TEXT NULL,
        type VARCHAR(32) NOT NULL DEFAULT 'RECEIVED',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_support_messages_user_created_at (user_id, created_at),
        KEY IDX_support_messages_user_category (user_id, category)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE dashboard_notifications (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        \`key\` VARCHAR(120) NOT NULL,
        kind VARCHAR(16) NOT NULL DEFAULT 'campaign',
        placement VARCHAR(16) NOT NULL DEFAULT 'tile',
        tone VARCHAR(16) NOT NULL DEFAULT 'info',
        renderer VARCHAR(80) NOT NULL DEFAULT 'standard',
        variants JSON NOT NULL,
        audience JSON NULL,
        schedule JSON NULL,
        priority INT NOT NULL DEFAULT 0,
        weight FLOAT NOT NULL DEFAULT 1,
        \`group\` VARCHAR(120) NULL,
        dismiss JSON NOT NULL,
        frequency JSON NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'draft',
        stats JSON NOT NULL,
        source JSON NOT NULL,
        audience_schema_version INT NOT NULL DEFAULT 1,
        notes TEXT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_dashboard_notifications_key (\`key\`),
        KEY IDX_dashboard_notifications_status_priority_created (status, priority, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE dashboard_notification_settings (
        scope VARCHAR(32) NOT NULL DEFAULT 'default',
        engine_enabled TINYINT(1) NOT NULL DEFAULT 0,
        engine_enabled_for_user_ids JSON NOT NULL,
        global_enabled TINYINT(1) NOT NULL DEFAULT 1,
        max_tiles_at_once INT NOT NULL DEFAULT 2,
        max_modals_per_load INT NOT NULL DEFAULT 1,
        modal_min_interval_hours INT NOT NULL DEFAULT 24,
        system_bypasses_cap TINYINT(1) NOT NULL DEFAULT 1,
        latest_app_version_code INT NOT NULL DEFAULT 20,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (scope)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE dashboard_notification_states (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        notification_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        impressions INT NOT NULL DEFAULT 0,
        first_seen_at DATETIME(3) NULL,
        last_seen_at DATETIME(3) NULL,
        clicked_at DATETIME(3) NULL,
        dismissed_at DATETIME(3) NULL,
        snoozed_until DATETIME(3) NULL,
        last_variant_id VARCHAR(40) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_dashboard_notification_state_user_notification (user_id, notification_id),
        KEY IDX_dashboard_notification_states_user_last_seen (user_id, last_seen_at),
        KEY IDX_dashboard_notification_states_notification_last_seen (notification_id, last_seen_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE dashboard_notification_states')
    await queryRunner.query('DROP TABLE dashboard_notification_settings')
    await queryRunner.query('DROP TABLE dashboard_notifications')
    await queryRunner.query('DROP TABLE support_messages')
    await queryRunner.query('DROP TABLE email_suppressions')
    await queryRunner.query('DROP TABLE email_templates')
    await queryRunner.query('DROP TABLE sent_emails')
  }
}
