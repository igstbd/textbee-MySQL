import { MigrationInterface, QueryRunner } from 'typeorm'

export class CreateEmailCorrectionAttemptsTable1795760000000 implements MigrationInterface {
  name = 'CreateEmailCorrectionAttemptsTable1795760000000'

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE email_correction_attempts (
        user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        attempts INT UNSIGNED NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        PRIMARY KEY (user_id),
        KEY IDX_email_correction_attempts_expires_at (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE email_correction_attempts')
  }
}
