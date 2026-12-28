import { useState, type FormEvent } from 'react'
import type { Account } from '../../shared/models'
import { api, messageOf } from './api'
import logo from './assets/wordmark.png'

type Errors = { email?: string; password?: string }

export function Login({ onSuccess }: { onSuccess: (account: Account) => void }) {
  const [errors, setErrors] = useState<Errors>({})
  const [submitting, setSubmitting] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const form = event.currentTarget
    const data = new FormData(form)
    const email = String(data.get('email')).trim()
    const password = String(data.get('password'))
    const issues: Errors = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.email = 'Please enter a valid email address'
    if (!password) issues.password = 'Please enter your password'
    setErrors(issues)
    if (issues.email || issues.password) {
      form.querySelector<HTMLInputElement>(issues.email ? '#email' : '#password')?.focus()
      return
    }
    setSubmitting(true)
    try {
      const { user } = await api.login(email, password)
      onSuccess(user)
    } catch (cause) {
      setErrors({ password: messageOf(cause) })
      form.querySelector<HTMLInputElement>('#password')?.focus()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="login-screen flex min-h-dvh items-center justify-center bg-cover bg-center p-6">
      <form noValidate onSubmit={submit}
        className="login-card flex w-full max-w-[400px] flex-col gap-12 rounded-2xl bg-white px-10 py-12">
        <img src={logo} width={116} height={20} className="h-5 w-[116px] self-center" alt="Map Pinboard" />
        <div className="text-center font-inter">
          <h1 className="text-xl leading-7 font-semibold">Account Login</h1>
          <p className="mt-2 text-xs leading-4 text-[#767678]">Please enter your details to sign in.</p>
        </div>
        <div className="flex flex-col gap-5">
          {(['email', 'password'] as const).map(name => (
            <div key={name}>
              <label htmlFor={name} className="mb-1 block text-sm leading-5 font-medium">
                {name === 'email' ? 'Email' : 'Password'}
              </label>
              <input name={name} id={name} type={name} placeholder="Type here"
                autoComplete={name === 'email' ? 'username' : 'current-password'}
                maxLength={name === 'email' ? 254 : 128} autoCapitalize="none"
                spellCheck={false} required readOnly={submitting}
                aria-invalid={!!errors[name]} aria-describedby={errors[name] ? name + '-error' : undefined}
                onChange={() => { if (errors[name]) setErrors(prev => ({ ...prev, [name]: undefined })) }}
                className="h-[38px] w-full rounded-md border border-[#d8d8da] bg-white px-3 text-sm leading-5
                  transition placeholder:text-[#89898a] hover:border-[#a6a6a9] focus:border-primary
                  focus:ring-[3px] focus:ring-blue-100 focus:outline-none aria-invalid:border-[#f73b3b]
                  aria-invalid:focus:ring-red-100" />
              {errors[name] && <div id={name + '-error'} role="alert" className="mt-1 text-sm leading-5 text-danger">
                {errors[name]}
              </div>}
            </div>
          ))}
        </div>
        <button type="submit" disabled={submitting}
          className="h-[38px] rounded-md bg-primary text-sm font-semibold text-white transition-colors
            hover:bg-[#1b60e7] active:bg-blue-700 disabled:cursor-wait disabled:opacity-75">
          {submitting ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </main>
  )
}
