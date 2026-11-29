'use client'

import { useEffect, useState } from 'react'
import { Pencil, Plus, RefreshCw, Shield, Trash2, UserCog } from 'lucide-react'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { useCurrentUser } from '@/lib/api'
import { ApiEndpoints } from '@/config/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

type Plan = {
  _id: string
  name: string
  dailyLimit: number
  monthlyLimit: number
  bulkSendLimit: number
  deviceLimit: number
  webhookLimit: number | null
  monthlyPrice: number
  yearlyPrice: number | null
  polarProductId: string | null
  polarMonthlyProductId: string | null
  polarYearlyProductId: string | null
  isActive: boolean
}

type AdminUser = {
  _id: string
  name?: string | null
  email: string
  role: string
  createdAt: string
  subscription: {
    _id: string
    planId: string
    planName: string
    status: string
    isActive: boolean
  } | null
}

type PlanForm = {
  name: string
  dailyLimit: string
  monthlyLimit: string
  bulkSendLimit: string
  deviceLimit: string
  webhookLimit: string
  monthlyPrice: string
  yearlyPrice: string
  polarProductId: string
  polarMonthlyProductId: string
  polarYearlyProductId: string
  isActive: boolean
}

const emptyForm: PlanForm = {
  name: '',
  dailyLimit: '100',
  monthlyLimit: '3000',
  bulkSendLimit: '100',
  deviceLimit: '1',
  webhookLimit: '',
  monthlyPrice: '900',
  yearlyPrice: '',
  polarProductId: '',
  polarMonthlyProductId: '',
  polarYearlyProductId: '',
  isActive: true,
}

const numberOr = (value: string, fallback: number) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.trunc(number) : fallback
}

const optionalNumber = (value: string) =>
  value.trim() === '' ? null : numberOr(value, 0)

const optionalText = (value: string) => value.trim() || null

export default function AdminPage() {
  const { data: currentUser, isLoading: userLoading } = useCurrentUser()
  const isAdmin = currentUser?.role === 'ADMIN'

  const [plans, setPlans] = useState<Plan[]>([])
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<PlanForm>(emptyForm)
  const [selectedPlan, setSelectedPlan] = useState<Record<string, string>>({})
  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    phone: '',
    role: 'REGULAR',
    emailVerified: true,
    planId: '',
  })

  const loadPlans = async () => {
    const response = await httpBrowserClient.get(ApiEndpoints.admin.plans())
    setPlans(response.data)
  }

  const loadUsers = async (term = search) => {
    const response = await httpBrowserClient.get(
      ApiEndpoints.admin.users(term.trim() || undefined)
    )
    setUsers(response.data)
    setSelectedPlan((current) => {
      const next = { ...current }
      for (const user of response.data as AdminUser[]) {
        if (next[user._id] === undefined) {
          next[user._id] = user.subscription?.planId ?? ''
        }
      }
      return next
    })
  }

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      await Promise.all([loadPlans(), loadUsers()])
    } catch (loadError: any) {
      setError(
        loadError?.response?.data?.error ||
          loadError?.message ||
          'Could not load admin data'
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (isAdmin) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin])

  const resetForm = () => {
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(false)
  }

  const editPlan = (plan: Plan) => {
    setEditingId(plan._id)
    setShowForm(true)
    setForm({
      name: plan.name,
      dailyLimit: String(plan.dailyLimit),
      monthlyLimit: String(plan.monthlyLimit),
      bulkSendLimit: String(plan.bulkSendLimit),
      deviceLimit: String(plan.deviceLimit),
      webhookLimit: plan.webhookLimit == null ? '' : String(plan.webhookLimit),
      monthlyPrice: String(plan.monthlyPrice),
      yearlyPrice: plan.yearlyPrice == null ? '' : String(plan.yearlyPrice),
      polarProductId: plan.polarProductId ?? '',
      polarMonthlyProductId: plan.polarMonthlyProductId ?? '',
      polarYearlyProductId: plan.polarYearlyProductId ?? '',
      isActive: plan.isActive,
    })
  }

  const savePlan = async () => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const payload = {
        name: form.name,
        dailyLimit: numberOr(form.dailyLimit, 0),
        monthlyLimit: numberOr(form.monthlyLimit, 0),
        bulkSendLimit: numberOr(form.bulkSendLimit, 0),
        deviceLimit: numberOr(form.deviceLimit, -1),
        webhookLimit: optionalNumber(form.webhookLimit),
        monthlyPrice: numberOr(form.monthlyPrice, 0),
        yearlyPrice: optionalNumber(form.yearlyPrice),
        polarProductId: optionalText(form.polarProductId),
        polarMonthlyProductId: optionalText(form.polarMonthlyProductId),
        polarYearlyProductId: optionalText(form.polarYearlyProductId),
        isActive: form.isActive,
      }
      if (editingId) {
        await httpBrowserClient.patch(ApiEndpoints.admin.plan(editingId), payload)
      } else {
        await httpBrowserClient.post(ApiEndpoints.admin.plans(), payload)
      }
      setMessage(editingId ? 'Plan updated' : 'Plan created')
      resetForm()
      await loadPlans()
    } catch (saveError: any) {
      setError(
        saveError?.response?.data?.error ||
          saveError?.message ||
          'Could not save plan'
      )
    } finally {
      setBusy(false)
    }
  }

  const deletePlan = async (plan: Plan) => {
    if (!window.confirm(`Delete the "${plan.name}" plan?`)) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await httpBrowserClient.delete(ApiEndpoints.admin.plan(plan._id))
      setMessage('Plan deleted')
      await loadPlans()
    } catch (deleteError: any) {
      setError(
        deleteError?.response?.data?.error ||
          deleteError?.message ||
          'Could not delete plan'
      )
    } finally {
      setBusy(false)
    }
  }

  const applyPlan = async (user: AdminUser, planId: string | null) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const response = await httpBrowserClient.put(
        ApiEndpoints.admin.userPlan(user._id),
        { planId }
      )
      setUsers((current) =>
        current.map((entry) => (entry._id === user._id ? response.data : entry))
      )
      setMessage(
        planId
          ? `Plan updated for ${user.email}`
          : `Paid plan removed for ${user.email}`
      )
    } catch (applyError: any) {
      setError(
        applyError?.response?.data?.error ||
          applyError?.message ||
          'Could not update the user plan'
      )
    } finally {
      setBusy(false)
    }
  }

  const createUser = async () => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const response = await httpBrowserClient.post(
        ApiEndpoints.admin.createUser(),
        {
          name: newUser.name,
          email: newUser.email,
          password: newUser.password,
          phone: newUser.phone.trim() || null,
          role: newUser.role,
          emailVerified: newUser.emailVerified,
          planId: newUser.planId || null,
        }
      )
      const created = response.data as AdminUser
      setUsers((current) => [created, ...current])
      setSelectedPlan((current) => ({
        ...current,
        [created._id]: created.subscription?.planId ?? '',
      }))
      setMessage(`Account created for ${created.email}`)
      setNewUser({
        name: '',
        email: '',
        password: '',
        phone: '',
        role: 'REGULAR',
        emailVerified: true,
        planId: '',
      })
    } catch (createError: any) {
      setError(
        createError?.response?.data?.error ||
          createError?.message ||
          'Could not create the account'
      )
    } finally {
      setBusy(false)
    }
  }

  if (userLoading) {
    return (
      <div className='mx-auto max-w-6xl px-4 py-10 text-sm text-muted-foreground'>
        Loading…
      </div>
    )
  }

  if (!isAdmin) {
    return (
      <div className='mx-auto max-w-3xl px-4 py-10'>
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2'>
              <Shield className='h-5 w-5' /> Admins only
            </CardTitle>
            <CardDescription>
              Your account does not have the ADMIN role.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  return (
    <div className='mx-auto max-w-6xl space-y-8 px-4 py-8'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div>
          <h1 className='flex items-center gap-2 text-2xl font-semibold tracking-tight'>
            <UserCog className='h-6 w-6 text-primary' /> Admin
          </h1>
          <p className='mt-1 text-sm text-muted-foreground'>
            Manage plans and assign a plan to any account.
          </p>
        </div>
        <Button variant='outline' onClick={() => void load()} disabled={busy}>
          <RefreshCw className='mr-2 h-4 w-4' /> Refresh
        </Button>
      </div>

      {message && (
        <div className='rounded-lg border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-foreground'>
          {message}
        </div>
      )}
      {error && (
        <div className='rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
          {error}
        </div>
      )}

      <Card>
        <CardHeader className='flex flex-row items-start justify-between gap-3'>
          <div>
            <CardTitle>Plans</CardTitle>
            <CardDescription>
              Prices are in cents. Limits use -1 for unlimited.
            </CardDescription>
          </div>
          <Button
            onClick={() => {
              setEditingId(null)
              setForm(emptyForm)
              setShowForm((open) => !open)
            }}
          >
            <Plus className='mr-2 h-4 w-4' /> New plan
          </Button>
        </CardHeader>
        <CardContent className='space-y-4'>
          {showForm && (
            <div className='rounded-xl border bg-muted/20 p-4'>
              <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
                <Field label='Name'>
                  <Input
                    value={form.name}
                    onChange={(event) =>
                      setForm({ ...form, name: event.target.value })
                    }
                    placeholder='pro'
                  />
                </Field>
                <Field label='Daily limit'>
                  <Input
                    type='number'
                    value={form.dailyLimit}
                    onChange={(event) =>
                      setForm({ ...form, dailyLimit: event.target.value })
                    }
                  />
                </Field>
                <Field label='Monthly limit'>
                  <Input
                    type='number'
                    value={form.monthlyLimit}
                    onChange={(event) =>
                      setForm({ ...form, monthlyLimit: event.target.value })
                    }
                  />
                </Field>
                <Field label='Bulk limit'>
                  <Input
                    type='number'
                    value={form.bulkSendLimit}
                    onChange={(event) =>
                      setForm({ ...form, bulkSendLimit: event.target.value })
                    }
                  />
                </Field>
                <Field label='Device limit'>
                  <Input
                    type='number'
                    value={form.deviceLimit}
                    onChange={(event) =>
                      setForm({ ...form, deviceLimit: event.target.value })
                    }
                  />
                </Field>
                <Field label='Webhook limit'>
                  <Input
                    type='number'
                    value={form.webhookLimit}
                    onChange={(event) =>
                      setForm({ ...form, webhookLimit: event.target.value })
                    }
                    placeholder='empty = default'
                  />
                </Field>
                <Field label='Monthly price (cents)'>
                  <Input
                    type='number'
                    value={form.monthlyPrice}
                    onChange={(event) =>
                      setForm({ ...form, monthlyPrice: event.target.value })
                    }
                  />
                </Field>
                <Field label='Yearly price (cents)'>
                  <Input
                    type='number'
                    value={form.yearlyPrice}
                    onChange={(event) =>
                      setForm({ ...form, yearlyPrice: event.target.value })
                    }
                    placeholder='optional'
                  />
                </Field>
                <Field label='Polar product id'>
                  <Input
                    value={form.polarProductId}
                    onChange={(event) =>
                      setForm({ ...form, polarProductId: event.target.value })
                    }
                    placeholder='optional'
                  />
                </Field>
                <Field label='Polar monthly product id'>
                  <Input
                    value={form.polarMonthlyProductId}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        polarMonthlyProductId: event.target.value,
                      })
                    }
                    placeholder='optional'
                  />
                </Field>
                <Field label='Polar yearly product id'>
                  <Input
                    value={form.polarYearlyProductId}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        polarYearlyProductId: event.target.value,
                      })
                    }
                    placeholder='optional'
                  />
                </Field>
                <div className='flex items-end gap-2'>
                  <Switch
                    checked={form.isActive}
                    onCheckedChange={(checked) =>
                      setForm({ ...form, isActive: checked })
                    }
                  />
                  <span className='pb-2 text-sm'>Active</span>
                </div>
              </div>
              <div className='mt-4 flex gap-2'>
                <Button onClick={() => void savePlan()} disabled={busy}>
                  {editingId ? 'Save changes' : 'Create plan'}
                </Button>
                <Button variant='outline' onClick={resetForm} disabled={busy}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Limits</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className='text-right'>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className='text-muted-foreground'>
                    Loading plans…
                  </TableCell>
                </TableRow>
              ) : (
                plans.map((plan) => (
                  <TableRow key={plan._id}>
                    <TableCell className='font-medium'>{plan.name}</TableCell>
                    <TableCell className='text-xs text-muted-foreground'>
                      {plan.dailyLimit}/day · {plan.monthlyLimit}/month ·{' '}
                      {plan.bulkSendLimit} bulk · {plan.deviceLimit} device
                      {plan.webhookLimit != null
                        ? ` · ${plan.webhookLimit} webhook`
                        : ''}
                    </TableCell>
                    <TableCell>
                      ${(plan.monthlyPrice / 100).toFixed(2)}/mo
                      {plan.yearlyPrice != null
                        ? ` · $${(plan.yearlyPrice / 100).toFixed(2)}/yr`
                        : ''}
                    </TableCell>
                    <TableCell>
                      <Badge variant={plan.isActive ? 'default' : 'secondary'}>
                        {plan.isActive ? 'active' : 'inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-right'>
                      <div className='flex justify-end gap-1'>
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => editPlan(plan)}
                        >
                          <Pencil className='h-4 w-4' />
                        </Button>
                        <Button
                          size='sm'
                          variant='ghost'
                          className='text-destructive'
                          onClick={() => void deletePlan(plan)}
                          disabled={busy}
                        >
                          <Trash2 className='h-4 w-4' />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Create user</CardTitle>
          <CardDescription>
            Adds an account that can sign in with email and password right
            away. Leave the plan empty to start on free.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
            <Field label='Name'>
              <Input
                value={newUser.name}
                onChange={(event) =>
                  setNewUser({ ...newUser, name: event.target.value })
                }
                placeholder='Karim Rahman'
              />
            </Field>
            <Field label='Email'>
              <Input
                type='email'
                value={newUser.email}
                onChange={(event) =>
                  setNewUser({ ...newUser, email: event.target.value })
                }
                placeholder='karim@example.com'
              />
            </Field>
            <Field label='Password'>
              <Input
                type='password'
                value={newUser.password}
                onChange={(event) =>
                  setNewUser({ ...newUser, password: event.target.value })
                }
                placeholder='At least 6 characters'
              />
            </Field>
            <Field label='Phone (optional)'>
              <Input
                value={newUser.phone}
                onChange={(event) =>
                  setNewUser({ ...newUser, phone: event.target.value })
                }
                placeholder='+8801...'
              />
            </Field>
            <Field label='Role'>
              <select
                value={newUser.role}
                onChange={(event) =>
                  setNewUser({ ...newUser, role: event.target.value })
                }
                className='h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
              >
                <option value='REGULAR'>REGULAR</option>
                <option value='ADMIN'>ADMIN</option>
              </select>
            </Field>
            <Field label='Plan (optional)'>
              <select
                value={newUser.planId}
                onChange={(event) =>
                  setNewUser({ ...newUser, planId: event.target.value })
                }
                className='h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
              >
                <option value=''>Free / no paid plan</option>
                {plans.map((plan) => (
                  <option key={plan._id} value={plan._id}>
                    {plan.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className='flex items-center gap-2 pt-6'>
              <Switch
                checked={newUser.emailVerified}
                onCheckedChange={(checked) =>
                  setNewUser({ ...newUser, emailVerified: checked })
                }
              />
              <span className='text-sm'>Email verified</span>
            </div>
          </div>
          <div className='mt-4'>
            <Button onClick={() => void createUser()} disabled={busy}>
              Create user
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>User plans</CardTitle>
          <CardDescription>
            Assign a plan by hand or remove the paid plan. Removing it returns
            the account to the free plan.
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          <div className='flex flex-wrap gap-2'>
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder='Search by email or name'
              className='max-w-sm'
              onKeyDown={(event) => {
                if (event.key === 'Enter') void loadUsers()
              }}
            />
            <Button variant='outline' onClick={() => void loadUsers()}>
              Search
            </Button>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Current plan</TableHead>
                <TableHead>Set plan</TableHead>
                <TableHead className='text-right'>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className='text-muted-foreground'>
                    No users found.
                  </TableCell>
                </TableRow>
              ) : (
                users.map((user) => (
                  <TableRow key={user._id}>
                    <TableCell>
                      <div className='font-medium'>
                        {user.name || 'Unnamed user'}
                      </div>
                      <div className='text-xs text-muted-foreground'>
                        {user.email}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant='secondary'>{user.role}</Badge>
                    </TableCell>
                    <TableCell>
                      {user.subscription ? (
                        <Badge>{user.subscription.planName}</Badge>
                      ) : (
                        <span className='text-sm text-muted-foreground'>
                          free
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <select
                        value={selectedPlan[user._id] ?? ''}
                        onChange={(event) =>
                          setSelectedPlan({
                            ...selectedPlan,
                            [user._id]: event.target.value,
                          })
                        }
                        className='h-9 w-full min-w-[140px] rounded-md border border-input bg-background px-2 text-sm'
                      >
                        <option value=''>Free / no paid plan</option>
                        {plans.map((plan) => (
                          <option key={plan._id} value={plan._id}>
                            {plan.name}
                          </option>
                        ))}
                      </select>
                    </TableCell>
                    <TableCell className='text-right'>
                      <div className='flex justify-end gap-2'>
                        <Button
                          size='sm'
                          onClick={() =>
                            void applyPlan(
                              user,
                              selectedPlan[user._id] || null
                            )
                          }
                          disabled={busy}
                        >
                          Apply
                        </Button>
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => void applyPlan(user, null)}
                          disabled={busy || !user.subscription}
                        >
                          Deactivate
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className='space-y-1.5'>
      <Label>{label}</Label>
      {children}
    </div>
  )
}
