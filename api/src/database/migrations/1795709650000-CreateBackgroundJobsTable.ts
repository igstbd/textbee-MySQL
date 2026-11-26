import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateBackgroundJobsTable1795709650000
  implements MigrationInterface
{
  name = 'CreateBackgroundJobsTable1795709650000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE background_jobs (
        id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        queue VARCHAR(60) NOT NULL,
        name VARCHAR(100) NOT NULL,
        job_id VARCHAR(190) NULL,
        payload JSON NOT NULL,
        state VARCHAR(16) NOT NULL DEFAULT 'waiting',
        priority INT NOT NULL DEFAULT 0,
        available_at DATETIME(3) NOT NULL,
        attempts INT UNSIGNED NOT NULL DEFAULT 0,
        max_attempts INT UNSIGNED NOT NULL DEFAULT 1,
        backoff_ms INT UNSIGNED NULL,
        locked_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
        locked_until DATETIME(3) NULL,
        last_error TEXT NULL,
        finished_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY UQ_background_jobs_queue_job_id (queue, job_id),
        KEY IDX_background_jobs_ready (queue, state, available_at, priority),
        KEY IDX_background_jobs_expired_lease (state, locked_until)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE background_jobs')
  }
}
