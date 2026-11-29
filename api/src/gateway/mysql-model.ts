import { getRepositoryToken } from '@nestjs/typeorm'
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
const GATEWAY_PERSISTENCE = Symbol('GATEWAY_PERSISTENCE')

type Filter = Record<string, any>
type Update = Record<string, any> | Record<string, any>[]
type OperationResult = {
  acknowledged: boolean
  matchedCount: number
  modifiedCount: number
  upsertedCount: number
}

type PopulateSpec = string | { path: string; select?: string }

// "Remove this field" marker, used by pipeline updates
const REMOVE = Symbol('$$REMOVE')

type SliceSpec = { position?: number; count: number }

type NormalizedProjection = {
  mode: 'all' | 'include' | 'exclude'
  include: Set<string>
  plus: Set<string>
  exclude: Set<string>
  slices: Map<string, SliceSpec>
}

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
  return (
    '$.' +
    path
      .split('.')
      .slice(1)
      .map((part) => `"${part.replace(/"/g, '\\"')}"`)
      .join('.')
  )
}

function sameValue(left: any, right: any): boolean {
  if (left === right) return true
  if (left instanceof Date || right instanceof Date) {
    const a = new Date(left).getTime()
    const b = new Date(right).getTime()
    return Number.isFinite(a) && Number.isFinite(b) && a === b
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameValue(item, right[index]))
    )
  }
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object'
  ) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key) =>
          Object.prototype.hasOwnProperty.call(right, key) &&
          sameValue(left[key], right[key]),
      )
    )
  }
  return false
}

function deepClone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T
  if (value && typeof value === 'object') {
    const copy: Record<string, any> = {}
    for (const [key, nested] of Object.entries(value as Record<string, any>)) {
      copy[key] = deepClone(nested)
    }
    return copy as T
  }
  return value
}

function parseProjection(
  projection?: string | Record<string, any> | null,
): NormalizedProjection | undefined {
  if (projection == null) return undefined

  const include = new Set<string>()
  const plus = new Set<string>()
  const exclude = new Set<string>()
  const slices = new Map<string, SliceSpec>()
  let plainInclude = false

  const addField = (rawField: string, value: any) => {
    const isPlus = rawField.startsWith('+')
    const isMinus = rawField.startsWith('-')
    const field = rawField.replace(/^[+-]/, '')
    if (!field) return

    if (isPlus) {
      plus.add(field)
      include.add(field)
      return
    }
    if (isMinus) {
      exclude.add(field)
      return
    }
    if (value === 0 || value === false) {
      exclude.add(field)
      return
    }
    if (value && typeof value === 'object' && '$slice' in value) {
      const slice = value.$slice
      if (Array.isArray(slice)) {
        slices.set(field, {
          position: Number(slice[0]),
          count: Number(slice[1]),
        })
      } else {
        slices.set(field, { count: Number(slice) })
      }
      // Additive: a sliced path joins the default selection rather than
      // narrowing the whole projection to it.
      include.add(field)
      plus.add(field)
      return
    }
    include.add(field)
    plainInclude = true
  }

  if (typeof projection === 'string') {
    for (const token of projection.split(/\s+/).filter(Boolean)) {
      addField(token, true)
    }
  } else {
    for (const [rawField, value] of Object.entries(projection)) {
      addField(rawField, value)
    }
  }

  if (plainInclude) {
    return { mode: 'include', include, plus, exclude, slices }
  }
  if (exclude.size > 0 || plus.size > 0) {
    return { mode: 'exclude', include, plus, exclude, slices }
  }
  return { mode: 'all', include, plus, exclude, slices }
}

function applySlice(value: any, spec: SliceSpec): any {
  if (!Array.isArray(value)) return value
  const count = Math.trunc(spec.count)
  if (!Number.isFinite(count)) return value
  if (spec.position === undefined) {
    return count < 0 ? value.slice(count) : value.slice(0, count)
  }
  const position = Math.trunc(spec.position)
  if (position < 0) {
    return value.slice(Math.max(0, value.length + position), value.length + position + count)
  }
  return value.slice(position, position + count)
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
    private readonly model: MysqlModel<any>,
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
    const chosen =
      options.new || options.returnDocument === 'after' ? rows[0].after : rows[0].before
    return this.projectRow(chosen, parseProjection(options.projection))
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
    const saved = await this.repository.save(row)
    // Read back so column defaults (enabled, counters, __v, timestamps) are on
    // the object the API returns, the way the old document layer returned them.
    return (
      (await this.repository.findOneBy({
        _id: (saved as any)._id,
      } as any)) ?? saved
    )
  }

  async countDocuments(filter: Filter = {}): Promise<number> {
    return this.query(filter).getCount()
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

    const projection = parseProjection(options.projection)
    if (projection) this.applyProjection(query, projection)

    const rows = options.many ? await query.getMany() : await query.getOne()
    if (!rows) return null
    const result = Array.isArray(rows) ? rows : [rows]
    if (projection?.slices.size) {
      for (const row of result) this.applySlices(row, projection)
    }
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
      return expected.flags.includes('i')
        ? `REGEXP_LIKE(${expression}, :${name}, 'i')`
        : `REGEXP_LIKE(${expression}, :${name}, 'c')`
    }
    if (expected === null) return `${expression} IS NULL`
    if (Array.isArray(expected)) {
      if (!expected.length) return '1=0'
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
          if (!column) {
            conditions.push(value ? '1=0' : '1=1')
            continue
          }
          const json = `JSON_CONTAINS_PATH(row.${column.databaseName}, 'one', '${jsonPath(path)}')`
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
          continue
        }
        const name = this.parameter(parameters, values)
        const clause = `${expression} ${operator === '$nin' ? 'NOT ' : ''}IN (:...${name})`
        const hasNull = values.some((item) => item === null)
        conditions.push(
          hasNull
            ? `((${clause})${operator === '$in' ? ' OR ' : ' AND '}${expression} IS ${operator === '$in' ? '' : 'NOT '}NULL)`
            : clause,
        )
        continue
      }
      if (operator === '$not' && value && typeof value === 'object' && '$elemMatch' in value) {
        const param = this.parameter(parameters, JSON.stringify((value as any).$elemMatch))
        conditions.push(
          `COALESCE(JSON_CONTAINS(${this.jsonExpression(path)}, :${param}), 0) = 0`,
        )
        continue
      }
      if (operator === '$elemMatch') {
        const param = this.parameter(parameters, JSON.stringify(value))
        conditions.push(
          `COALESCE(JSON_CONTAINS(${this.jsonExpression(path)}, :${param}), 0) = 1`,
        )
        continue
      }
      if (operator === '$not' && value instanceof RegExp) {
        const name = this.parameter(parameters, value.source)
        const flags = value.flags.includes('i') ? 'i' : 'c'
        conditions.push(`NOT REGEXP_LIKE(${expression}, :${name}, '${flags}')`)
        continue
      }
      if (operator === '$regex') {
        const pattern = value instanceof RegExp ? value.source : String(value)
        const name = this.parameter(parameters, pattern)
        const flags =
          (value instanceof RegExp && value.flags.includes('i')) ||
          String((expected as any).$options ?? '').includes('i')
            ? 'i'
            : 'c'
        conditions.push(`REGEXP_LIKE(${expression}, :${name}, '${flags}')`)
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
        } else if (value === null && operator === '$eq') {
          conditions.push(`${expression} IS NULL`)
        } else {
          const name = this.parameter(parameters, sqlValue(value))
          conditions.push(`${expression} ${sqlOperator[operator]} :${name}`)
        }
      }
    }
    return conditions.length ? `(${conditions.join(' AND ')})` : '1=1'
  }

  private jsonExpression(path: string): string {
    const root = path.split('.')[0]
    const column = this.repository.metadata.findColumnWithPropertyName(root)
    if (!column) return 'NULL'
    return path.includes('.')
      ? `JSON_EXTRACT(row.${column.databaseName}, '${jsonPath(path)}')`
      : `row.${column.databaseName}`
  }

  private parameter(parameters: Record<string, any>, value: any): string {
    const name = `p${Object.keys(parameters).length}`
    parameters[name] = value
    return name
  }

  private applyProjection(query: any, projection: NormalizedProjection) {
    const columns = this.repository.metadata.columns
    const selected: string[] = []

    if (projection.mode === 'include') {
      const fields = new Set<string>(['_id', ...projection.include])
      for (const field of fields) {
        const root = field.split('.')[0]
        if (projection.exclude.has(root)) continue
        const column = this.repository.metadata.findColumnWithPropertyName(root)
        if (!column) continue
        selected.push(`row.${column.propertyName}`)
      }
    } else if (projection.mode === 'exclude') {
      for (const column of columns) {
        if (projection.exclude.has(column.propertyName)) continue
        if (column.isSelect === false && !projection.plus.has(column.propertyName)) {
          continue
        }
        selected.push(`row.${column.propertyName}`)
      }
    } else {
      return
    }

    const unique = [...new Set(selected)]
    query.select(unique.length ? unique : ['row._id'])
  }

  private applySlices(row: any, projection: NormalizedProjection) {
    for (const [field, spec] of projection.slices) {
      const current = getPath(row, field)
      if (current === undefined) continue
      setPath(row, field, applySlice(current, spec))
    }
  }

  private projectRow(row: any, projection?: NormalizedProjection): any {
    if (!row || !projection) return row
    let result: any
    if (projection.mode === 'include') {
      result = {}
      const fields = new Set<string>(['_id', ...projection.include])
      for (const field of fields) {
        const root = field.split('.')[0]
        if (projection.exclude.has(root)) continue
        const value = getPath(row, root)
        if (value !== undefined) result[root] = value
      }
    } else if (projection.mode === 'exclude') {
      result = deepClone(row)
      for (const field of projection.exclude) delete result[field]
    } else {
      result = deepClone(row)
    }
    if (projection.slices.size) this.applySlices(result, projection)
    return result
  }

  private async populate(rows: any[], spec: PopulateSpec) {
    const { path, select } = typeof spec === 'string' ? { path: spec } : spec
    const repository = path === 'user' ? this.userRepository : this.relations[path]
    if (!repository) return
    const ids = [...new Set(rows.map((row) => idOf(row[path])).filter(Boolean))]
    if (!ids.length) return
    const found = await repository.find({
      where: { _id: In(ids) },
      ...(select ? { select: this.relationSelect(select) } : {}),
    })
    const byId = new Map(found.map((row: any) => [String(row._id), row]))
    for (const row of rows) {
      const ref = idOf(row[path])
      const populated = byId.get(String(ref))
      if (populated) row[path] = populated
    }
  }

  private relationSelect(select: string): Record<string, boolean> {
    const fields: Record<string, boolean> = {}
    for (const token of select.split(/\s+/).filter(Boolean)) {
      if (token.startsWith('-')) {
        fields[token.slice(1)] = false
      } else {
        fields[token.replace(/^\+/, '')] = true
      }
    }
    // _id is included unless it is explicitly excluded
    if (!('_id' in fields) && !select.split(/\s+/).includes('-_id')) fields._id = true
    return fields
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
      // Updates need the whole row, including columns excluded from default reads
      query.select(
        this.repository.metadata.columns.map((column) => `row.${column.propertyName}`),
      )
      query.setLock('pessimistic_write')
      const rows = await query.getMany()
      const selected = many ? rows : rows.slice(0, 1)

      if (!selected.length && options?.upsert) {
        const created = this.repository.create({
          ...this.upsertValues(filter),
          _id: idOf(filter?._id) ?? createDatabaseId(),
        } as any) as unknown as T
        const after = this.applyUpdate(created, update, true)
        const saved = await repository.save(after)
        return [{ before: saved, after: saved }]
      }

      const result: Array<{ before: T; after: T }> = []
      for (const row of selected) {
        const before = deepClone(row)
        if (options?.delete) {
          await repository.delete(idOf((row as any)._id))
          result.push({ before, after: before })
          continue
        }
        const after = this.applyUpdate(row, update, false)
        const saved = await repository.save(after)
        if (options?.timestamps === false) {
          await this.restoreUpdatedAt(manager, saved, before)
          ;(saved as any).updatedAt = before.updatedAt
        }
        result.push({ before, after: saved })
      }
      return result
    })
  }

  private upsertValues(filter: Filter): Record<string, any> {
    const values: Record<string, any> = {}
    for (const [field, value] of Object.entries(filter ?? {})) {
      if (field.startsWith('$')) continue
      if (field === '_id') continue
      if (value && typeof value === 'object' && !(value instanceof Date)) continue
      setPath(values, field, sqlValue(value))
    }
    return values
  }

  private async restoreUpdatedAt(manager: any, saved: any, before: any) {
    const column = this.repository.metadata.findColumnWithPropertyName('updatedAt')
    const idColumn = this.repository.metadata.primaryColumns[0]
    if (!column || !idColumn || before?.updatedAt === undefined) return
    await manager.query(
      `UPDATE \`${this.repository.metadata.tableName}\` SET \`${column.databaseName}\` = ? WHERE \`${idColumn.databaseName}\` = ?`,
      [before.updatedAt, (saved as any)._id],
    )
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
          const next = this.evaluate(value, row)
          if (next === REMOVE) unsetPath(row, field)
          else setPath(row, field, next)
        }
        for (const [field, value] of Object.entries(stage.$inc ?? {})) {
          setPath(row, field, Number(getPath(row, field) ?? 0) + Number(value))
        }
        for (const field of this.unsetFields(stage.$unset)) unsetPath(row, field)
        continue
      }
      const operators = Object.keys(stage).some((key) => key.startsWith('$'))
      const set = operators ? stage.$set ?? {} : stage
      for (const [field, value] of Object.entries(set)) {
        if (value === undefined) continue
        if (value === REMOVE) unsetPath(row, field)
        else setPath(row, field, value)
      }
      if (inserting) {
        for (const [field, value] of Object.entries(stage.$setOnInsert ?? {})) {
          if (value === undefined) continue
          if (value === REMOVE) unsetPath(row, field)
          else setPath(row, field, value)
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
        const list = Array.isArray(existing) ? existing : []
        if (value && typeof value === 'object' && '$each' in value) {
          const pushed = [
            ...list,
            ...((value as any).$each as any[]).map((item) => item),
          ]
          const slice = (value as any).$slice
          setPath(
            row,
            field,
            slice === undefined
              ? pushed
              : slice < 0
                ? pushed.slice(slice)
                : pushed.slice(0, Number(slice)),
          )
        } else {
          setPath(row, field, [...list, value])
        }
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
      if (value === '$$REMOVE') return REMOVE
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
      return result == null || result === REMOVE
        ? this.evaluate(fallback, row, variables)
        : result
    }
    if ('$isArray' in value) return Array.isArray(this.evaluate(value.$isArray, row, variables))
    if ('$concatArrays' in value) {
      return value.$concatArrays.flatMap((part: any) => {
        const evaluated = this.evaluate(part, row, variables)
        return Array.isArray(evaluated) ? evaluated : []
      })
    }
    if ('$sortArray' in value) {
      const input = this.evaluate(value.$sortArray.input, row, variables) ?? []
      const [field, direction] = Object.entries(value.$sortArray.sortBy)[0] as [
        string,
        number,
      ]
      return [...input].sort(
        (a, b) =>
          Number(direction) *
          (new Date(a?.[field]).getTime() - new Date(b?.[field]).getTime()),
      )
    }
    if ('$map' in value) {
      const input = this.evaluate(value.$map.input, row, variables) ?? []
      const vars = { ...variables }
      return (Array.isArray(input) ? input : []).map((item: any) => {
        vars[value.$map.as] = item
        return this.evaluate(value.$map.in, row, vars)
      })
    }
    if ('$range' in value) {
      const [start, end, step] = value.$range.map((part: any) =>
        Number(this.evaluate(part, row, variables)),
      )
      const stride = step === undefined ? 1 : step
      const items: number[] = []
      if (stride > 0) for (let i = start; i < end; i += stride) items.push(i)
      else if (stride < 0) for (let i = start; i > end; i += stride) items.push(i)
      return items
    }
    if ('$mergeObjects' in value) {
      const merged: Record<string, any> = {}
      for (const part of value.$mergeObjects) {
        const evaluated = this.evaluate(part, row, variables)
        if (!evaluated || typeof evaluated !== 'object') continue
        for (const [key, nested] of Object.entries(evaluated)) {
          if (nested === REMOVE) continue
          merged[key] = nested
        }
      }
      return merged
    }
    if ('$arrayElemAt' in value) {
      const [array, index] = value.$arrayElemAt.map((part: any) =>
        this.evaluate(part, row, variables),
      )
      if (!Array.isArray(array)) return undefined
      const at = Number(index)
      return at < 0 ? array[array.length + at] : array[at]
    }
    if ('$eq' in value) {
      const [left, right] = value.$eq.map((part: any) =>
        this.evaluate(part, row, variables),
      )
      return sameValue(left, right)
    }
    if ('$slice' in value) {
      const [array, ...rest] = value.$slice.map((part: any) =>
        this.evaluate(part, row, variables),
      )
      if (!Array.isArray(array)) return array
      if (rest.length >= 2) {
        const [position, count] = rest.map((part: any) => Number(part))
        return applySlice(array, { position, count })
      }
      return applySlice(array, { count: Number(rest[0]) })
    }
    if ('$size' in value) return (this.evaluate(value.$size, row, variables) ?? []).length
    if ('$lte' in value) {
      const [a, b] = value.$lte.map((part: any) => this.evaluate(part, row, variables))
      return a <= b
    }
    if ('$firstN' in value) {
      return (this.evaluate(value.$firstN.input, row, variables) ?? []).slice(
        0,
        value.$firstN.n,
      )
    }
    if ('$lastN' in value) {
      return (this.evaluate(value.$lastN.input, row, variables) ?? []).slice(
        -value.$lastN.n,
      )
    }
    if ('$add' in value) {
      const [left, right] = value.$add.map((part: any) =>
        this.evaluate(part, row, variables),
      )
      return left instanceof Date
        ? new Date(left.getTime() + Number(right))
        : Number(left) + Number(right)
    }
    if ('$subtract' in value) {
      const [left, right] = value.$subtract.map((part: any) =>
        this.evaluate(part, row, variables),
      )
      return left instanceof Date
        ? new Date(left.getTime() - Number(right))
        : Number(left) - Number(right)
    }
    if ('$max' in value) {
      return value.$max
        .map((part: any) => this.evaluate(part, row, variables))
        .reduce((a: any, b: any) => (a > b ? a : b))
    }
    if ('$min' in value) {
      return value.$min
        .map((part: any) => this.evaluate(part, row, variables))
        .reduce((a: any, b: any) => (a < b ? a : b))
    }
    const result: Record<string, any> = {}
    for (const [key, nested] of Object.entries(value)) {
      const evaluated = this.evaluate(nested, row, variables)
      if (evaluated === REMOVE) continue
      result[key] = evaluated
    }
    return result
  }
}

export function createGatewayModels(repositories: {
  device: Repository<DeviceEntity>
  tombstone: Repository<DeviceTombstoneEntity>
  sms: Repository<SmsEntity>
  batch: Repository<SmsBatchEntity>
  partReport: Repository<SmsPartReportEntity>
  user: Repository<UserEntity>
}) {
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
    smsPartReportModel: new MysqlModel(
      repositories.partReport,
      repositories.user,
      relations,
    ),
  }
}

type GatewayModels = ReturnType<typeof createGatewayModels>

export function gatewayModelProviders() {
  return [
    {
      provide: GATEWAY_PERSISTENCE,
      inject: [
        getRepositoryToken(DeviceEntity),
        getRepositoryToken(DeviceTombstoneEntity),
        getRepositoryToken(SmsEntity),
        getRepositoryToken(SmsBatchEntity),
        getRepositoryToken(SmsPartReportEntity),
        getRepositoryToken(UserEntity),
      ],
      useFactory: (
        device: Repository<DeviceEntity>,
        tombstone: Repository<DeviceTombstoneEntity>,
        sms: Repository<SmsEntity>,
        batch: Repository<SmsBatchEntity>,
        partReport: Repository<SmsPartReportEntity>,
        user: Repository<UserEntity>,
      ) =>
        createGatewayModels({
          device,
          tombstone,
          sms,
          batch,
          partReport,
          user,
        }),
    },
    {
      provide: GATEWAY_DEVICE_MODEL,
      inject: [GATEWAY_PERSISTENCE],
      useFactory: (models: GatewayModels) => models.deviceModel,
    },
    {
      provide: GATEWAY_TOMBSTONE_MODEL,
      inject: [GATEWAY_PERSISTENCE],
      useFactory: (models: GatewayModels) => models.deviceTombstoneModel,
    },
    {
      provide: GATEWAY_SMS_MODEL,
      inject: [GATEWAY_PERSISTENCE],
      useFactory: (models: GatewayModels) => models.smsModel,
    },
    {
      provide: GATEWAY_BATCH_MODEL,
      inject: [GATEWAY_PERSISTENCE],
      useFactory: (models: GatewayModels) => models.smsBatchModel,
    },
    {
      provide: GATEWAY_PART_REPORT_MODEL,
      inject: [GATEWAY_PERSISTENCE],
      useFactory: (models: GatewayModels) => models.smsPartReportModel,
    },
  ]
}
