import { In, Repository } from 'typeorm'
import { createDatabaseId } from '../database/id'
import {
  DeviceEntity,
  DeviceTombstoneEntity,
  SmsBatchEntity,
  SmsEntity,
  SmsPartReportEntity,
} from '../database/entities/gateway.entity'
import { UserEntity } from '../database/entities/user.entity'

export const GATEWAY_DEVICE_MODEL = Symbol('GATEWAY_DEVICE_MODEL')
export const GATEWAY_TOMBSTONE_MODEL = Symbol('GATEWAY_TOMBSTONE_MODEL')
export const GATEWAY_SMS_MODEL = Symbol('GATEWAY_SMS_MODEL')
export const GATEWAY_BATCH_MODEL = Symbol('GATEWAY_BATCH_MODEL')
export const GATEWAY_PART_REPORT_MODEL = Symbol('GATEWAY_PART_REPORT_MODEL')

type Filter = Record<string, any>
type Update = Record<string, any> | Record<string, any>[]
type OperationResult = {
  acknowledged: boolean
  matchedCount: number
  modifiedCount: number
  upsertedCount: number
}

type PopulateSpec = string | { path: string; select?: string }

const getPath = (value: any, path: string): any =>
  path.split('.').reduce((result, part) => result?.[part], value)

function setPath(value: any, path: string, next: any) {
  const parts = path.split('.')
  let current = value
  for (const part of parts.slice(0, -1)) {
    current[part] ??= {}
    current = current[part]
  }
  current[parts[parts.length - 1]] = next
}

function unsetPath(value: any, path: string) {
  const parts = path.split('.')
  let current = value
  for (const part of parts.slice(0, -1)) {
    current = current?.[part]
    if (!current) return
  }
  delete current[parts[parts.length - 1]]
}

function idOf(value: any): any {
  if (value && typeof value === 'object' && '_id' in value) return value._id
  return value == null ? value : String(value)
}

function sqlValue(value: any): any {
  if (Array.isArray(value)) return value.map(idOf)
  return idOf(value)
}

function jsonPath(path: string) {
  return '$.' + path.split('.').slice(1).map((part) => `"${part.replace(/"/g, '\\"')}"`).join('.')
}

export class MysqlModelQuery<T> implements PromiseLike<any> {
  private sortSpec?: Record<string, any>
  private projection?: string | Record<string, any>
  private rowLimit?: number
  private rowSkip?: number
  private populates: PopulateSpec[] = []
  private leanResult = false
  private operation?: { filter: Filter; update: Update; options?: any }

  constructor(
    private readonly model: MysqlModel<T>,
    private readonly filter: Filter,
    private readonly many = false,
  ) {}

  sort(value: Record<string, any>) {
    this.sortSpec = value
    return this
  }

  select(value: string | Record<string, any>) {
    this.projection = value
    return this
  }

  limit(value: number) {
    this.rowLimit = value
    return this
  }

  skip(value: number) {
    this.rowSkip = value
    return this
  }

  populate(value: PopulateSpec) {
    this.populates.push(value)
    return this
  }

  lean<R = T[]>() {
    this.leanResult = true
    return this as unknown as MysqlModelQuery<R>
  }

  findOneAndUpdate(filter: Filter, update: Update, options?: any) {
    this.operation = { filter, update, options }
    return this
  }

  exec(): Promise<any> {
    if (this.operation) {
      return this.model.runFindOneAndUpdate(
        this.operation.filter,
        this.operation.update,
        this.operation.options,
      )
    }
    return this.model.runFind({
      filter: this.filter,
      many: this.many,
      sort: this.sortSpec,
      projection: this.projection,
      limit: this.rowLimit,
      skip: this.rowSkip,
      populates: this.populates,
      lean: this.leanResult,
    })
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.exec().then(onfulfilled, onrejected)
  }
}

type FindOptions = {
  filter: Filter
  many: boolean
  sort?: Record<string, any>
  projection?: string | Record<string, any>
  limit?: number
  skip?: number
  populates: PopulateSpec[]
  lean: boolean
}

export class MysqlModel<T extends Record<string, any>> {
  constructor(
    private readonly repository: Repository<T>,
    private readonly userRepository: Repository<UserEntity>,
    private readonly relations: Record<string, Repository<any>>,
  ) {}

  find(filter: Filter = {}, projection?: string | Record<string, any>, options?: any) {
    const query = new MysqlModelQuery<T[]>(this, filter, true)
    if (projection) query.select(projection)
    if (options?.sort) query.sort(options.sort)
    if (options?.limit) query.limit(options.limit)
    if (options?.skip) query.skip(options.skip)
    return query
  }

  findOne(filter: Filter = {}, projection?: string | Record<string, any>) {
    const query = new MysqlModelQuery<T>(this, filter, false)
    if (projection) query.select(projection)
    return query
  }

  findById(id: any, projection?: string | Record<string, any>) {
    return this.findOne({ _id: idOf(id) }, projection)
  }

  findByIdAndUpdate(id: any, update: Update, options?: any) {
    return this.findOneAndUpdate({ _id: idOf(id) }, update, options)
  }

  findOneAndUpdate(filter: Filter, update: Update, options: any = {}) {
    const query = new MysqlModelQuery<T>(this, {})
    return query.findOneAndUpdate(filter, update, options)
  }

  async runFindOneAndUpdate(filter: Filter, update: Update, options: any = {}) {
    const rows = await this.changeRows(filter, update, false, options)
    if (!rows.length) return null
    return options.new || options.returnDocument === 'after' ? rows[0].after : rows[0].before
  }

  async updateOne(filter: Filter, update: Update, options: any = {}): Promise<OperationResult> {
    return this.result(await this.changeRows(filter, update, false, options))
  }

  async updateMany(filter: Filter, update: Update, options: any = {}): Promise<OperationResult> {
    return this.result(await this.changeRows(filter, update, true, options))
  }

  async bulkWrite(operations: any[], options: { ordered?: boolean } = {}) {
    let matchedCount = 0
    let modifiedCount = 0
    for (const operation of operations) {
      try {
        let result: any
        if (operation.updateOne) {
          result = await this.updateOne(
            operation.updateOne.filter,
            operation.updateOne.update,
            { upsert: operation.updateOne.upsert },
          )
        } else if (operation.updateMany) {
          result = await this.updateMany(
            operation.updateMany.filter,
            operation.updateMany.update,
          )
        } else if (operation.deleteOne) {
          result = await this.deleteOne(operation.deleteOne.filter)
        } else if (operation.insertOne) {
          await this.create(operation.insertOne.document)
          result = { matchedCount: 0, modifiedCount: 1 }
        } else {
          throw new Error('Unsupported gateway bulk operation')
        }
        matchedCount += result.matchedCount ?? 0
        modifiedCount += result.modifiedCount ?? 0
      } catch (error) {
        if (options.ordered !== false) throw error
      }
    }
    return {
      acknowledged: true,
      matchedCount,
      modifiedCount,
      insertedCount: 0,
      deletedCount: 0,
      upsertedCount: 0,
    }
  }

  async create(value: any): Promise<any> {
    const row = this.repository.create({
      ...this.references(value),
      _id: idOf(value?._id) ?? createDatabaseId(),
    } as any)
    return this.repository.save(row)
  }

  async countDocuments(filter: Filter = {}): Promise<number> {
    const query = this.query(filter)
    return query.getCount()
  }

  async exists(filter: Filter): Promise<{ _id: string } | null> {
    const row = await this.query(filter).select(['row._id']).getOne()
    return row ? { _id: (row as any)._id } : null
  }

  async findByIdAndDelete(id: any) {
    const row = await this.findById(id)
    if (row) await this.repository.delete(idOf(id))
    return row
  }

  async deleteOne(filter: Filter) {
    const rows = await this.changeRows(filter, {}, false, { delete: true })
    return { acknowledged: true, deletedCount: rows.length }
  }

  async deleteMany(filter: Filter) {
    const rows = await this.changeRows(filter, {}, true, { delete: true })
    return { acknowledged: true, deletedCount: rows.length }
  }

  async deleteOneByFilter(filter: Filter) {
    return this.deleteOne(filter)
  }

  async runFind(options: FindOptions): Promise<any> {
    const query = this.query(options.filter)
    if (options.sort) {
      for (const [field, direction] of Object.entries(options.sort)) {
        query.addOrderBy(this.field(field), Number(direction) < 0 ? 'DESC' : 'ASC')
      }
    }
    if (options.limit != null) query.take(options.limit)
    if (options.skip != null) query.skip(options.skip)
    if (options.projection) this.applyProjection(query, options.projection)
    const rows = options.many ? await query.getMany() : await query.getOne()
    if (!rows) return null
    const result = Array.isArray(rows) ? rows : [rows]
    for (const populate of options.populates) await this.populate(result, populate)
    return options.many ? result : result[0]
  }

  private query(filter: Filter) {
    const query = this.repository.createQueryBuilder('row')
    const parameters: Record<string, any> = {}
    const conditions = this.compile(filter, parameters)
    if (conditions) query.where(conditions, parameters)
    return query
  }

  private field(path: string): string {
    const [field, ...nested] = path.split('.')
    const column = this.repository.metadata.findColumnWithPropertyName(field)
    if (!column) throw new Error(`Unknown gateway field: ${field}`)
    if (nested.length) {
      return `JSON_UNQUOTE(JSON_EXTRACT(row.${column.databaseName}, '${jsonPath(path)}'))`
    }
    return `row.${column.databaseName}`
  }

  private compile(filter: Filter, parameters: Record<string, any>): string {
    const clauses: string[] = []
    for (const [field, expected] of Object.entries(filter ?? {})) {
      if (field === '$and' || field === '$or') {
        const parts = (expected as Filter[]).map((part) => this.compile(part, parameters))
        clauses.push(
          parts.length
            ? `(${parts.map((part) => `(${part})`).join(field === '$and' ? ' AND ' : ' OR ')})`
            : field === '$and'
              ? '1=1'
              : '1=0',
        )
        continue
      }
      if (field.startsWith('$')) continue
      const expression = this.field(field)
      clauses.push(this.compileValue(expression, expected, parameters, field))
    }
    return clauses.join(' AND ')
  }

  private compileValue(
    expression: string,
    expected: any,
    parameters: Record<string, any>,
    path: string,
  ): string {
    if (expected instanceof RegExp) {
      const name = this.parameter(parameters, expected.source)
      return `${expression} REGEXP :${name}`
    }
    if (expected === null) return `${expression} IS NULL`
    if (Array.isArray(expected)) {
      const name = this.parameter(parameters, sqlValue(expected))
      return `${expression} IN (:...${name})`
    }
    if (!expected || typeof expected !== 'object' || expected instanceof Date) {
      const name = this.parameter(parameters, sqlValue(expected))
      return `${expression} = :${name}`
    }

    const conditions: string[] = []
    for (const [operator, value] of Object.entries(expected)) {
      if (operator === '$options') continue
      if (operator === '$exists') {
        if (path.includes('.')) {
          const root = path.split('.')[0]
          const column = this.repository.metadata.findColumnWithPropertyName(root)
          const json = `JSON_CONTAINS_PATH(row.${column?.databaseName}, 'one', '${jsonPath(path)}')`
          conditions.push(value ? `${json} = 1` : `COALESCE(${json}, 0) = 0`)
        } else {
          conditions.push(`${expression} IS ${value ? 'NOT ' : ''}NULL`)
        }
        continue
      }
      if (operator === '$in' || operator === '$nin') {
        const values = (value as any[]).map(idOf)
        if (!values.length) {
          conditions.push(operator === '$in' ? '1=0' : '1=1')
        } else {
          const name = this.parameter(parameters, values)
          conditions.push(
            `${expression} ${operator === '$nin' ? 'NOT ' : ''}IN (:...${name})`,
          )
        }
        continue
      }
      if (operator === '$not' && value?.$elemMatch) {
        const name = this.parameter(parameters, JSON.stringify(value.$elemMatch))
        const root = this.repository.metadata.findColumnWithPropertyName(path)
        conditions.push(
          `NOT JSON_CONTAINS(row.${root?.databaseName}, :${name})`,
        )
        continue
      }
      if (operator === '$regex') {
        const pattern = value instanceof RegExp ? value.source : String(value)
        const name = this.parameter(parameters, pattern)
        conditions.push(`${expression} REGEXP :${name}`)
        continue
      }
      const sqlOperator: Record<string, string> = {
        $eq: '=',
        $ne: '<>',
        $gt: '>',
        $gte: '>=',
        $lt: '<',
        $lte: '<=',
      }
      if (sqlOperator[operator]) {
        if (value === null && operator === '$ne') {
          conditions.push(`${expression} IS NOT NULL`)
        } else {
          const name = this.parameter(parameters, sqlValue(value))
          conditions.push(`${expression} ${sqlOperator[operator]} :${name}`)
        }
      }
    }
    return conditions.length ? `(${conditions.join(' AND ')})` : '1=1'
  }

  private parameter(parameters: Record<string, any>, value: any): string {
    const name = `p${Object.keys(parameters).length}`
    parameters[name] = value
    return name
  }

  private applyProjection(query: any, projection: string | Record<string, any>) {
    const entries =
      typeof projection === 'string'
        ? projection
            .split(/\s+/)
            .filter(Boolean)
            .map((field) => [field.replace(/^[+-]/, ''), field[0] !== '-'])
        : Object.entries(projection).map(([field, include]) => [
            field.replace(/^\+/, ''),
            Boolean(include),
          ])
    const includes = entries.filter(([, include]) => include).map(([field]) => field)
    if (includes.length) {
      query.select(includes.map((field) => `row.${this.repository.metadata.findColumnWithPropertyName(field)?.propertyName ?? field}`))
    } else {
      const excludes = new Set(entries.filter(([, include]) => !include).map(([field]) => field))
      query.select(
        this.repository.metadata.columns
          .filter((column) => !excludes.has(column.propertyName))
          .map((column) => `row.${column.propertyName}`),
      )
    }
  }

  private async populate(rows: any[], spec: PopulateSpec) {
    const { path, select } = typeof spec === 'string' ? { path: spec } : spec
    const repository =
      path === 'user'
        ? this.userRepository
        : this.relations[path]
    if (!repository) return
    const ids = [...new Set(rows.map((row) => idOf(row[path])).filter(Boolean))]
    if (!ids.length) return
    const found = await repository.find({ where: { _id: In(ids) } })
    const byId = new Map(found.map((row: any) => [String(row._id), row]))
    for (const row of rows) {
      const ref = idOf(row[path])
      const populated = byId.get(String(ref))
      if (populated) row[path] = populated
    }
  }

  private async changeRows(
    filter: Filter,
    update: Update,
    many: boolean,
    options: any,
  ): Promise<Array<{ before: T; after: T }>> {
    return this.repository.manager.transaction(async (manager) => {
      const repository = manager.getRepository(this.repository.target)
      const query = repository.createQueryBuilder('row')
      const parameters: Record<string, any> = {}
      const conditions = this.compile(filter, parameters)
      if (conditions) query.where(conditions, parameters)
      query.setLock('pessimistic_write')
      const rows = await query.getMany()
      const selected = many ? rows : rows.slice(0, 1)
      if (!selected.length && options?.upsert) {
        const created = this.repository.create({
          _id: idOf(filter?._id) ?? createDatabaseId(),
        } as any)
        const after = this.applyUpdate(created, update, true)
        const saved = await repository.save(after)
        return [{ before: saved, after: saved }]
      }
      const result: Array<{ before: T; after: T }> = []
      for (const row of selected) {
        const before = Object.assign(
          Object.create(Object.getPrototypeOf(row)),
          row,
        ) as T
        if (options?.delete) {
          await repository.delete(idOf((row as any)._id))
          result.push({ before, after: before })
          continue
        }
        const after = this.applyUpdate(row, update, false)
        await repository.save(after)
        result.push({ before, after })
      }
      return result
    })
  }

  private result(rows: Array<{ before: T; after: T }>): OperationResult {
    return {
      acknowledged: true,
      matchedCount: rows.length,
      modifiedCount: rows.length,
      upsertedCount: 0,
    }
  }

  private references(value: any) {
    const row = { ...value }
    for (const path of ['user', 'device', 'smsBatch', 'apiKey', 'sms']) {
      if (path in row) row[path] = idOf(row[path])
    }
    return row
  }

  private applyUpdate(row: T, update: Update, inserting: boolean): T {
    const stages = Array.isArray(update) ? update : [update]
    for (const stage of stages) {
      if (!stage || typeof stage !== 'object') continue
      if (Array.isArray(update)) {
        for (const [field, value] of Object.entries(stage.$set ?? {})) {
          setPath(row, field, this.evaluate(value, row))
        }
        for (const field of this.unsetFields(stage.$unset)) unsetPath(row, field)
        continue
      }
      const operators = Object.keys(stage).some((key) => key.startsWith('$'))
      const set = operators ? stage.$set ?? {} : stage
      for (const [field, value] of Object.entries(set)) setPath(row, field, value)
      if (inserting) {
        for (const [field, value] of Object.entries(stage.$setOnInsert ?? {})) {
          setPath(row, field, value)
        }
      }
      for (const field of this.unsetFields(stage.$unset)) unsetPath(row, field)
      for (const [field, amount] of Object.entries(stage.$inc ?? {})) {
        setPath(row, field, Number(getPath(row, field) ?? 0) + Number(amount))
      }
      for (const [field, value] of Object.entries(stage.$max ?? {})) {
        if (getPath(row, field) == null || getPath(row, field) < (value as any)) {
          setPath(row, field, value)
        }
      }
      for (const [field, value] of Object.entries(stage.$min ?? {})) {
        if (getPath(row, field) == null || getPath(row, field) > (value as any)) {
          setPath(row, field, value)
        }
      }
      for (const [field, value] of Object.entries(stage.$push ?? {})) {
        const existing = getPath(row, field)
        setPath(row, field, [...(Array.isArray(existing) ? existing : []), value])
      }
    }
    return row
  }

  private unsetFields(value: any): string[] {
    if (Array.isArray(value)) return value
    return value && typeof value === 'object' ? Object.keys(value) : []
  }

  private evaluate(value: any, row: any, variables: Record<string, any> = {}): any {
    if (Array.isArray(value)) return value.map((part) => this.evaluate(part, row, variables))
    if (typeof value === 'string') {
      if (value.startsWith('$$')) return variables[value.slice(2)]
      if (value.startsWith('$')) return getPath(row, value.slice(1))
      return value
    }
    if (!value || typeof value !== 'object' || value instanceof Date) return value
    if ('$literal' in value) return value.$literal
    if ('$let' in value) {
      const vars = { ...variables }
      for (const [name, expression] of Object.entries(value.$let.vars ?? {})) {
        vars[name] = this.evaluate(expression, row, variables)
      }
      return this.evaluate(value.$let.in, row, vars)
    }
    if ('$cond' in value) {
      const [condition, yes, no] = value.$cond
      return this.evaluate(condition, row, variables)
        ? this.evaluate(yes, row, variables)
        : this.evaluate(no, row, variables)
    }
    if ('$ifNull' in value) {
      const [first, fallback] = value.$ifNull
      const result = this.evaluate(first, row, variables)
      return result == null ? this.evaluate(fallback, row, variables) : result
    }
    if ('$isArray' in value) return Array.isArray(this.evaluate(value.$isArray, row, variables))
    if ('$concatArrays' in value) {
      return value.$concatArrays.flatMap((part: any) => this.evaluate(part, row, variables) ?? [])
    }
    if ('$sortArray' in value) {
      const input = this.evaluate(value.$sortArray.input, row, variables) ?? []
      const [field, direction] = Object.entries(value.$sortArray.sortBy)[0] as [string, number]
      return [...input].sort((a, b) => direction * (new Date(a[field]).getTime() - new Date(b[field]).getTime()))
    }
    if ('$size' in value) return (this.evaluate(value.$size, row, variables) ?? []).length
    if ('$lte' in value) {
      const [a, b] = value.$lte.map((part: any) => this.evaluate(part, row, variables))
      return a <= b
    }
    if ('$firstN' in value) return (this.evaluate(value.$firstN.input, row, variables) ?? []).slice(0, value.$firstN.n)
    if ('$lastN' in value) return (this.evaluate(value.$lastN.input, row, variables) ?? []).slice(-value.$lastN.n)
    if ('$add' in value) {
      const [left, right] = value.$add.map((part: any) => this.evaluate(part, row, variables))
      return left instanceof Date ? new Date(left.getTime() + Number(right)) : Number(left) + Number(right)
    }
    if ('$subtract' in value) {
      const [left, right] = value.$subtract.map((part: any) => this.evaluate(part, row, variables))
      return left instanceof Date ? new Date(left.getTime() - Number(right)) : Number(left) - Number(right)
    }
    if ('$max' in value) return value.$max.map((part: any) => this.evaluate(part, row, variables)).reduce((a: any, b: any) => a > b ? a : b)
    if ('$min' in value) return value.$min.map((part: any) => this.evaluate(part, row, variables)).reduce((a: any, b: any) => a < b ? a : b)
    const result: Record<string, any> = {}
    for (const [key, nested] of Object.entries(value)) result[key] = this.evaluate(nested, row, variables)
    return result
  }
}

export function gatewayPersistenceProviders() {
  return [
    { provide: GATEWAY_DEVICE_MODEL, inject: [], useValue: undefined },
    { provide: GATEWAY_TOMBSTONE_MODEL, inject: [], useValue: undefined },
    { provide: GATEWAY_SMS_MODEL, inject: [], useValue: undefined },
    { provide: GATEWAY_BATCH_MODEL, inject: [], useValue: undefined },
    { provide: GATEWAY_PART_REPORT_MODEL, inject: [], useValue: undefined },
  ]
}

export type GatewayEntityRepositories = {
  device: Repository<DeviceEntity>
  tombstone: Repository<DeviceTombstoneEntity>
  sms: Repository<SmsEntity>
  batch: Repository<SmsBatchEntity>
  partReport: Repository<SmsPartReportEntity>
  user: Repository<UserEntity>
}

export function createGatewayModels(repositories: GatewayEntityRepositories) {
  const relations = {
    device: repositories.device,
    smsBatch: repositories.batch,
    sms: repositories.sms,
    smsPartReport: repositories.partReport,
  }
  return {
    deviceModel: new MysqlModel(repositories.device, repositories.user, relations),
    deviceTombstoneModel: new MysqlModel(repositories.tombstone, repositories.user, relations),
    smsModel: new MysqlModel(repositories.sms, repositories.user, relations),
    smsBatchModel: new MysqlModel(repositories.batch, repositories.user, relations),
    smsPartReportModel: new MysqlModel(repositories.partReport, repositories.user, relations),
  }
}
