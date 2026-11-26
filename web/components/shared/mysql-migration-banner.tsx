import { ArrowRight, Database, Sparkles } from 'lucide-react'

export default function MysqlMigrationBanner() {
  return (
    <section
      aria-labelledby='mysql-migration-title'
      className='mx-4 mt-4 overflow-hidden rounded-xl border border-primary/20 bg-gradient-to-r from-primary/[0.08] via-card to-sky-500/[0.06] shadow-sm sm:mx-6'
    >
      <div className='flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5'>
        <div className='flex items-start gap-3'>
          <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary'>
            <Database className='h-5 w-5' aria-hidden='true' />
          </div>
          <div className='min-w-0'>
            <div className='mb-1 flex flex-wrap items-center gap-2'>
              <h2
                id='mysql-migration-title'
                className='text-sm font-semibold text-foreground sm:text-base'
              >
                This fork is moving to MySQL
              </h2>
              <span className='inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300'>
                <Sparkles className='h-3 w-3' aria-hidden='true' />
                Work in progress
              </span>
            </div>
            <p className='max-w-3xl text-sm leading-relaxed text-muted-foreground'>
              We’re adapting the backend and setup flow to run on MySQL, with a
              first-run installer planned. This transition is not complete yet:
              MongoDB and Redis are still used by parts of the app. Firebase
              push notifications are staying as they are.
            </p>
          </div>
        </div>
        <div className='flex shrink-0 items-center gap-2 pl-[3.25rem] text-xs font-medium text-primary sm:pl-0'>
          <span>Migration updates are in the repository</span>
          <ArrowRight className='h-3.5 w-3.5' aria-hidden='true' />
        </div>
      </div>
    </section>
  )
}
