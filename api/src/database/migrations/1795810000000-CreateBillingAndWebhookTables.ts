import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateBillingAndWebhookTables1795810000000
  implements MigrationInterface
{
  name = 'CreateBillingAndWebhookTables1795810000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE plans (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        name VARCHAR(100) NOT NULL,
        daily_limit INT NOT NULL,
        monthly_limit INT NOT NULL,
        bulk_send_limit INT NOT NULL,
        device_limit INT NOT NULL DEFAULT -1,
        webhook_limit INT NULL,
        monthly_price INT NOT NULL,
        yearly_price INT NULL,
        polar_product_id VARCHAR(255) NULL,
        polar_monthly_product_id VARCHAR(255) NULL,
        polar_yearly_product_id VARCHAR(255) NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_plans_name (name),
        UNIQUE KEY UQ_plans_polar_product_id (polar_product_id),
        UNIQUE KEY UQ_plans_polar_monthly_product_id (polar_monthly_product_id),
        UNIQUE KEY UQ_plans_polar_yearly_product_id (polar_yearly_product_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      INSERT INTO plans (
        id, name, daily_limit, monthly_limit, bulk_send_limit, device_limit,
        monthly_price, yearly_price, is_active
      ) VALUES (
        '000000000000000000000001', 'free', 50, 300, 50, 1, 0, 0, 1
      )
    `)
    await queryRunner.query(`
      CREATE TABLE subscriptions (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        plan_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        polar_subscription_id VARCHAR(255) NULL,
        polar_customer_id VARCHAR(255) NULL,
        cancel_at_period_end TINYINT(1) NULL,
        recurring_interval VARCHAR(32) NULL,
        subscription_start_date DATETIME(3) NULL,
        amount INT NULL,
        currency VARCHAR(8) NULL,
        subscription_end_date DATETIME(3) NULL,
        current_period_start DATETIME(3) NULL,
        current_period_end DATETIME(3) NULL,
        status VARCHAR(32) NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        custom_daily_limit INT NULL,
        custom_monthly_limit INT NULL,
        custom_bulk_send_limit INT NULL,
        custom_device_limit INT NULL,
        custom_webhook_limit INT NULL,
        past_due_at DATETIME(3) NULL,
        status_event_at DATETIME(3) NULL,
        churn_cause VARCHAR(32) NULL,
        polar_product_id VARCHAR(255) NULL,
        polar_event_at DATETIME(3) NULL,
        polar_ended_at DATETIME(3) NULL,
        discount_id VARCHAR(255) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_subscriptions_polar_plan (polar_subscription_id, plan_id),
        KEY IDX_subscriptions_user_active (user_id, is_active),
        KEY IDX_subscriptions_end_date (subscription_end_date),
        KEY IDX_subscriptions_polar_id (polar_subscription_id),
        KEY IDX_subscriptions_user_plan_active (user_id, plan_id, is_active)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE checkout_sessions (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        checkout_session_id VARCHAR(255) NOT NULL,
        checkout_url TEXT NOT NULL,
        plan_name VARCHAR(100) NULL,
        billing_interval VARCHAR(16) NULL,
        expires_at DATETIME(3) NOT NULL,
        payload JSON NOT NULL,
        is_completed TINYINT(1) NOT NULL DEFAULT 0,
        is_abandoned TINYINT(1) NOT NULL DEFAULT 0,
        completed_at DATETIME(3) NULL,
        session_started_at DATETIME(3) NULL,
        discount_id VARCHAR(255) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_checkout_sessions_user (user_id),
        UNIQUE KEY UQ_checkout_sessions_provider_id (checkout_session_id),
        KEY IDX_checkout_sessions_reuse (user_id, is_completed, is_abandoned, expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE checkout_attempts (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        kind VARCHAR(16) NOT NULL,
        plan_name VARCHAR(100) NULL,
        billing_interval VARCHAR(16) NULL,
        \`from\` VARCHAR(255) NULL,
        ref VARCHAR(255) NULL,
        prior_from VARCHAR(255) NULL,
        prior_ref VARCHAR(255) NULL,
        from_cookie TINYINT(1) NULL,
        checkout_session_id VARCHAR(255) NULL,
        reused_checkout TINYINT(1) NULL,
        discount_id VARCHAR(255) NULL,
        completed_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_checkout_attempts_user_created_at (user_id, created_at),
        KEY IDX_checkout_attempts_session_id (checkout_session_id),
        KEY IDX_checkout_attempts_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE billing_notifications (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        type VARCHAR(64) NOT NULL,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        meta JSON NOT NULL,
        read_at DATETIME(3) NULL,
        is_dismissed TINYINT(1) NOT NULL DEFAULT 0,
        sent_email_count INT NOT NULL DEFAULT 0,
        last_email_sent_at DATETIME(3) NULL,
        last_email_key VARCHAR(64) NULL,
        last_email_attempt_at DATETIME(3) NULL,
        last_email_result VARCHAR(16) NULL,
        hit_days JSON NULL,
        last_hit_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_billing_notifications_user_type (user_id, type),
        KEY IDX_billing_notifications_user_created_at (user_id, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE billing_settings (
        \`key\` VARCHAR(100) NOT NULL,
        checkout_discount_id VARCHAR(255) NULL,
        checkout_discount_active_from DATETIME(3) NULL,
        updated_at DATETIME(3) NULL,
        updated_by VARCHAR(255) NULL,
        PRIMARY KEY (\`key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE polar_webhook_payloads (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id VARCHAR(255) NULL,
        event_type VARCHAR(255) NULL,
        name VARCHAR(255) NULL,
        email VARCHAR(320) NULL,
        payload JSON NOT NULL,
        product_id VARCHAR(255) NULL,
        product_name VARCHAR(255) NULL,
        polar_subscription_id VARCHAR(255) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_polar_webhook_payload_subscription_created_at (polar_subscription_id, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE webhook_subscriptions (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        name VARCHAR(64) NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        events JSON NOT NULL,
        delivery_url TEXT NOT NULL,
        signing_secret TEXT NOT NULL,
        successful_delivery_count INT NOT NULL DEFAULT 0,
        delivery_failure_count INT NOT NULL DEFAULT 0,
        delivery_attempt_count INT NOT NULL DEFAULT 0,
        last_delivery_attempt_at DATETIME(3) NULL,
        last_delivery_success_at DATETIME(3) NULL,
        last_delivery_failure_at DATETIME(3) NULL,
        last_enabled_at DATETIME(3) NULL,
        notes JSON NOT NULL,
        deleted_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_webhook_subscriptions_user_active (user_id, is_active),
        KEY IDX_webhook_subscriptions_user_deleted_at (user_id, deleted_at),
        KEY IDX_webhook_subscriptions_active_deleted (is_active, deleted_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
    await queryRunner.query(`
      CREATE TABLE webhook_notifications (
        id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        webhook_subscription_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        event VARCHAR(64) NOT NULL,
        payload JSON NOT NULL,
        sms_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
        delivered_at DATETIME(3) NULL,
        last_delivery_attempt_at DATETIME(3) NULL,
        next_delivery_attempt_at DATETIME(3) NULL,
        delivery_attempt_count INT NOT NULL DEFAULT 0,
        delivery_attempt_aborted_at DATETIME(3) NULL,
        idempotency_key VARCHAR(64) NULL,
        error_type VARCHAR(32) NULL,
        http_status_code INT NULL,
        response_body VARCHAR(1000) NULL,
        delivery_url TEXT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        KEY IDX_webhook_notifications_sms_event_subscription (sms_id, event, webhook_subscription_id),
        KEY IDX_webhook_notifications_subscription_created (webhook_subscription_id, created_at, id),
        KEY IDX_webhook_notifications_due (next_delivery_attempt_at, delivered_at, delivery_attempt_aborted_at),
        KEY IDX_webhook_notifications_failure (delivered_at, delivery_attempt_aborted_at, delivery_attempt_count, last_delivery_attempt_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE webhook_notifications')
    await queryRunner.query('DROP TABLE webhook_subscriptions')
    await queryRunner.query('DROP TABLE polar_webhook_payloads')
    await queryRunner.query('DROP TABLE billing_settings')
    await queryRunner.query('DROP TABLE billing_notifications')
    await queryRunner.query('DROP TABLE checkout_attempts')
    await queryRunner.query('DROP TABLE checkout_sessions')
    await queryRunner.query('DROP TABLE subscriptions')
    await queryRunner.query('DROP TABLE plans')
  }
}
