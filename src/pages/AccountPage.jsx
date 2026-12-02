import { startTransition, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, formatTime } from '../api.js'
import ConfirmDialog from '../ConfirmDialog.jsx'
import PageHeader from '../PageHeader.jsx'
import { useAuth } from '../useAuth.js'

// One account form: submit, then show "done" or the API's error under it.
function useAccountForm(submit, doneText) {
  const [status, setStatus] = useState({ busy: false, error: '', done: '' })
  async function onSubmit(event) {
    event.preventDefault()
    const form = event.currentTarget
    setStatus({ busy: true, error: '', done: '' })
    try {
      await submit(Object.fromEntries(new FormData(form)))
      form.reset()
      setStatus({ busy: false, error: '', done: doneText })
    } catch (e) {
      setStatus({ busy: false, error: e.message, done: '' })
    }
  }
  return { ...status, onSubmit }
}

function FormStatus({ form }) {
  if (form.error)
    return (
      <p className="error" role="alert">
        {form.error}
      </p>
    )
  return form.done ? <p role="status">{form.done}</p> : null
}

// /account: your details, and changing your email or password, or deleting the account.
export function AccountPage() {
  const { user, reloadUser, logout } = useAuth()
  const navigate = useNavigate()

  const email = useAccountForm(async (f) => {
    await api('/auth/me/email', { method: 'PATCH', body: { email: f.email, password: f.password } })
    await reloadUser()
  }, 'Email changed.')

  const password = useAccountForm(async (f) => {
    // Checked here so a typo doesn't need a round trip; the API checks the length rules.
    if (f.new_password !== f.repeat) throw new Error("The new passwords don't match")
    await api('/auth/me/password', { method: 'PUT', body: { current_password: f.current_password, new_password: f.new_password } })
  }, 'Password changed.')

  // Which delete confirmation is open: 'ask' (step 1) | 'sure' (step 2, buttons swapped) | null
  const [dialog, setDialog] = useState(null)
  const [dialogError, setDialogError] = useState('')
  const [busy, setBusy] = useState(false)

  async function deleteAccount(form) {
    setBusy(true)
    setDialogError('')
    try {
      await api('/auth/me/delete', { method: 'POST', body: { password: form.get('password') } })
      // One transition, so leaving the page and logging out render together. Otherwise the page's login guard
      // sees "logged out" first and sends you to the login page (react-router navigates in a transition).
      startTransition(() => {
        navigate('/', { replace: true })
        logout()
      })
    } catch (e) {
      setDialogError(e.message) // stays in the dialog: a wrong password, or the last admin
      setBusy(false)
    }
  }

  if (!user) return null
  return (
    <section className="page-narrow">
      <PageHeader title="Account" description="Your details, and changing your email or password." />
      <div className="card">
        <h3 className="card-title">Your details</h3>
        <dl className="facts">
          <dt>Username</dt>
          <dd>{user.username}</dd>
          <dt>Email</dt>
          <dd>{user.email}</dd>
          <dt>Role</dt>
          <dd>{user.role === 'admin' ? 'Administrator' : 'User'}</dd>
          <dt>Joined</dt>
          <dd className="mono">{formatTime(user.created_at)}</dd>
        </dl>
      </div>
      <div className="card">
        <h3 className="card-title">Change email</h3>
        <form className="stack account-form" onSubmit={email.onSubmit}>
          <label>
            New email
            <input name="email" type="email" autoComplete="email" required maxLength={254} />
          </label>
          <label>
            Current password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="primary" disabled={email.busy}>
            {email.busy ? 'Saving…' : 'Change email'}
          </button>
          <FormStatus form={email} />
        </form>
      </div>
      <div className="card">
        <h3 className="card-title">Change password</h3>
        <form className="stack account-form" onSubmit={password.onSubmit}>
          <label>
            Current password
            <input name="current_password" type="password" autoComplete="current-password" required />
          </label>
          <label>
            New password
            <input name="new_password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
          </label>
          <label>
            Repeat the new password
            <input name="repeat" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
          </label>
          <button className="primary" disabled={password.busy}>
            {password.busy ? 'Saving…' : 'Change password'}
          </button>
          <FormStatus form={password} />
        </form>
      </div>
      <div className="card danger-zone">
        <h3 className="card-title">Delete account</h3>
        <p className="muted">You'll be logged out and can't log in again. An administrator can restore your account.</p>
        <p>
          <button className="danger" onClick={() => setDialog('ask')}>
            Delete my account
          </button>
        </p>

        {dialog === 'ask' && (
          <ConfirmDialog
            key="ask"
            title="Delete your account?"
            confirmLabel="Continue"
            onCancel={() => setDialog(null)}
            onConfirm={() => setDialog('sure')}
          >
            <p>Your username and email stay taken, and your locations are kept.</p>
          </ConfirmDialog>
        )}
        {dialog === 'sure' && (
          // The second confirmation swaps the buttons, so clicking twice in the same spot doesn't delete.
          <ConfirmDialog
            key="sure"
            title="Are you sure?"
            confirmLabel="Delete my account"
            danger
            cancelFirst={false}
            focusCancel={false}
            busy={busy}
            onCancel={() => (setDialog(null), setDialogError(''))}
            onConfirm={deleteAccount}
          >
            <p>You'll be logged out and can't log in again. An administrator can restore your account.</p>
            <label>
              Re-type your password to confirm
              {/* new-password: browsers don't autofill it, so the password really is re-typed */}
              <input name="password" type="password" autoComplete="new-password" required data-autofocus />
            </label>
            {dialogError && (
              <p className="error" role="alert">
                {dialogError}
              </p>
            )}
          </ConfirmDialog>
        )}
      </div>
    </section>
  )
}
