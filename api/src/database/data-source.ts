import { config as loadEnv } from 'dotenv'
import { DataSource } from 'typeorm'

loadEnv()

const mysqlUrl = process.env.MYSQL_URL
if (!mysqlUrl) {
  throw new Error('MYSQL_URL is required to run database migrations')
}

export default new DataSource({
  type: 'mysql',
  url: mysqlUrl,
  charset: 'utf8mb4',
  timezone: 'Z',
  entities: [__dirname + '/entities/*{.js,.ts}'],
  migrations: [__dirname + '/migrations/*{.js,.ts}'],
  synchronize: false,
})
