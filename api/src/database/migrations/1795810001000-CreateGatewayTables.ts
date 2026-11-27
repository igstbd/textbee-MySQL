import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateGatewayTables1795810001000 implements MigrationInterface {
  name = 'CreateGatewayTables1795810001000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE devices (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 0,
        is_default TINYINT(1) NOT NULL DEFAULT 0,
        fcm_token TEXT NULL,
        fcm_token_updated_at DATETIME(3) NULL,
        fcm_token_invalidated_at DATETIME(3) NULL,
        fcm_token_invalid_reason VARCHAR(255) NULL,
        brand VARCHAR(255) NULL,
        manufacturer VARCHAR(255) NULL,
        model VARCHAR(255) NULL,
        name VARCHAR(255) NULL,
        serial VARCHAR(255) NULL,
        build_id VARCHAR(255) NULL,
        os VARCHAR(100) NULL,
        os_version VARCHAR(100) NULL,
        os_api_level INT NULL,
        os_version_source VARCHAR(24) NULL,
        os_build_fingerprint TEXT NULL,
        app_version_name VARCHAR(100) NULL,
        app_version_code INT NULL,
        sent_sms_count INT NOT NULL DEFAULT 0,
        received_sms_count INT NOT NULL DEFAULT 0,
        heartbeat_enabled TINYINT(1) NOT NULL DEFAULT 1,
        heartbeat_interval_minutes INT NOT NULL DEFAULT 30,
        receive_sms_enabled TINYINT(1) NOT NULL DEFAULT 0,
        sms_send_delay_seconds INT NOT NULL DEFAULT 5,
        last_heartbeat DATETIME(3) NULL,
        battery_info JSON NULL,
        network_info JSON NULL,
        app_version_info JSON NULL,
        device_uptime_info JSON NULL,
        memory_info JSON NULL,
        storage_info JSON NULL,
        system_info JSON NULL,
        sim_info JSON NULL,
        sim_numbers JSON NULL,
        power_info JSON NULL,
        app_state_info JSON NULL,
        config_overrides JSON NULL,
        last_pending_poll_at DATETIME(3) NULL,
        install_id VARCHAR(255) NULL,
        push_install_id VARCHAR(255) NULL,
        pull_info JSON NULL,
        last_claim_at DATETIME(3) NULL,
        dispatch_busy_until DATETIME(3) NULL,
        dispatch_priority_busy_until DATETIME(3) NULL,
        api_key_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        install_source VARCHAR(32) NULL,
        installer_package VARCHAR(255) NULL,
        initiating_package VARCHAR(255) NULL,
        app_version_history JSON NULL,
        app_version_key TEXT NULL,
        app_version_last_seen_at DATETIME(3) NULL,
        app_version_flap_count INT NULL,
        closed_notice_ids JSON NULL,
        __v INT NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_devices_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE device_tombstones (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        device_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        deleted_at DATETIME(3) NOT NULL,
        device JSON NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        __v INT NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_device_tombstones_device (device_id),
        KEY IDX_device_tombstones_user_deleted (user_id, deleted_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE sms_batches (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        device_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        message TEXT NULL,
        encrypted TINYINT(1) NOT NULL DEFAULT 0,
        encrypted_message TEXT NULL,
        recipient_count INT NULL,
        recipient_preview TEXT NULL,
        success_count INT NOT NULL DEFAULT 0,
        failure_count INT NOT NULL DEFAULT 0,
        pending_count INT NULL,
        dispatched_count INT NULL,
        sent_count INT NULL,
        delivered_count INT NULL,
        unknown_count INT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'pending',
        error TEXT NULL,
        completed_at DATETIME(3) NULL,
        status_checked_at DATETIME(3) NULL,
        metadata JSON NULL,
        source VARCHAR(64) NULL,
        client VARCHAR(64) NULL,
        client_version VARCHAR(64) NULL,
        api_key_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        __v INT NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_sms_batches_user_created (user_id, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE sms (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        device_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        sms_batch_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        message TEXT NULL,
        encrypted TINYINT(1) NOT NULL DEFAULT 0,
        encrypted_message TEXT NULL,
        type VARCHAR(24) NOT NULL,
        sender VARCHAR(255) NULL,
        received_at DATETIME(3) NULL,
        recipient VARCHAR(255) NULL,
        requested_at DATETIME(3) NULL,
        dispatch_due_at DATETIME(3) NULL,
        dispatched_at DATETIME(3) NULL,
        dispatch_attempts INT NULL,
        push_received_at DATETIME(3) NULL,
        send_attempted_at DATETIME(3) NULL,
        sent_at DATETIME(3) NULL,
        delivered_at DATETIME(3) NULL,
        failed_at DATETIME(3) NULL,
        error_code VARCHAR(255) NULL,
        error_message TEXT NULL,
        issue_history JSON NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'pending',
        sim_subscription_id INT NULL,
        sim_slot_index INT NULL,
        sim_used JSON NULL,
        metadata JSON NULL,
        over_limit TINYINT(1) NULL,
        original_created_at DATETIME(3) NULL,
        __v INT NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_sms_device_type_received (device_id, type, received_at),
        KEY IDX_sms_user_created_type (user_id, created_at, type),
        KEY IDX_sms_user_created_id (user_id, created_at, id),
        KEY IDX_sms_device_status_requested (device_id, status, requested_at),
        KEY IDX_sms_batch (sms_batch_id),
        KEY IDX_sms_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE appconfigs (
        id VARCHAR(64) NOT NULL,
        \`values\` JSON NULL,
        updated_at DATETIME(3) NULL,
        updated_by JSON NULL,
        env JSON NULL,
        env_updated_at DATETIME(3) NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE sms_part_reports (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        sms_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        device_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        \`key\` VARCHAR(128) NOT NULL,
        part_index INT NOT NULL,
        part_count INT NOT NULL,
        status VARCHAR(64) NOT NULL,
        at DATETIME(3) NULL,
        result_code INT NULL,
        radio_error_code INT NULL,
        delivery_report JSON NULL,
        received_at DATETIME(3) NOT NULL,
        __v INT NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        UNIQUE KEY UQ_sms_part_reports_sms_key (sms_id, \`key\`),
        KEY IDX_sms_part_reports_received_at (received_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE sms_part_reports')
    await queryRunner.query('DROP TABLE appconfigs')
    await queryRunner.query('DROP TABLE sms')
    await queryRunner.query('DROP TABLE sms_batches')
    await queryRunner.query('DROP TABLE device_tombstones')
    await queryRunner.query('DROP TABLE devices')
  }
}
