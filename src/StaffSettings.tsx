import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errorMessage, useSession, type User } from './api'
import logo from './assets/askneu-logo.png'
import './staff-settings.css'

type StaffAccount = User & { active: boolean; role: 'admin' | 'staff' }
type Invitation = { email: string; expiresAt: string }
type Directory = { accounts: StaffAccount[]; invitations: Invitation[]; emailReady: boolean }
type PendingChange = { account: StaffAccount; role?: StaffAccount['role']; label: string; note: string }

function Feedback({ error, notice }: { error: string; notice: string }) {
  return error ? <p className="alert" role="alert">{error}</p>
    : notice ? <p className="alert success" role="status">{notice}</p> : null
}

function PasswordInput({ label, name, autoComplete = 'new-password' }: { label: string; name: string; autoComplete?: string }) {
  const [visible, setVisible] = useState(false)
  return <div className="account-field">
    <label htmlFor={name}>{label}</label>
    <div className="account-password">
      <input id={name} name={name} type={visible ? 'text' : 'password'} autoComplete={autoComplete}
        minLength={autoComplete === 'new-password' ? 8 : undefined} maxLength={128} required />
      <button type="button" onClick={() => setVisible(!visible)} aria-pressed={visible}
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}>{visible ? 'Hide' : 'Show'}</button>
    </div>
  </div>
}

function readForm(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return new FormData(event.currentTarget)
}

export function AccountRecovery({ mode }: { mode: 'forgot' | 'reset' | 'invite' }) {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const forgot = mode === 'forgot'
  const invite = mode === 'invite'
  const title = forgot ? 'Reset your password' : invite ? 'Set up your staff account' : 'Choose a new password'
  const invalidLink = !forgot && !token

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = readForm(event)
    setError('')
    setBusy(true)
    try {
      if (forgot) await api.post('/auth/request-password-reset', { email: String(data.get('email')).trim() })
      else if (invite) await api.post('/staff/accept-invitation', { token, name: data.get('name'), password: data.get('password') })
      else await api.post('/auth/reset-password', { token, newPassword: data.get('password') })
      if (!forgot) window.history.replaceState(null, '', window.location.pathname)
      setDone(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return <main className="account-entry">
    <div className="account-entry-inner">
      <img className="recovery-logo" src={logo} alt="AskNEU" width="78" height="78" />
      <h1>{title}</h1>
      {done ? <p role="status">{forgot
        ? 'If an active staff account uses that email, you’ll receive a reset link. Check your spam folder if it doesn’t arrive.'
        : invite ? 'Your account is ready. Sign in with your school email and new password.'
        : 'Your password has been reset. Sign in with your new password.'}</p>
        : invalidLink ? <p role="alert">{invite ? 'Open the invitation from your school email, or ask your admin to send a new one.' : 'Open the link from your reset email, or request a new one.'}</p>
        : <form onSubmit={submit}>
          <fieldset disabled={busy}>
            {forgot ? <label>School email<input type="email" name="email" autoComplete="email" required /></label>
              : <>
                {invite && <label>Full name<input name="name" autoComplete="name" maxLength={100} required /></label>}
                <PasswordInput label="New password" name="password" />
                <p className="account-hint">Use at least 8 characters.</p>
              </>}
            <Feedback error={error} notice="" />
            <button className="primary" type="submit">{busy ? 'Please wait…' : forgot ? 'Send reset link' : invite ? 'Create account' : 'Save new password'}</button>
          </fieldset>
        </form>}
      <div className="account-entry-links">
        <Link to="/login">Back to sign in</Link>
        {mode === 'reset' && !done && <Link to="/forgot-password">Request a new link</Link>}
      </div>
    </div>
  </main>
}

export function AccountSettings({ user }: { user: User }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget
    const values = readForm(event)
    setError('')
    setNotice('')
    const newPassword = values.get('newPassword')
    if (values.get('currentPassword') === newPassword) {
      setError('Choose a password different from your current one.')
      return
    }
    setBusy(true)
    try {
      await api.post('/auth/change-password', {
        currentPassword: values.get('currentPassword'), newPassword, revokeOtherSessions: true,
      })
      form.reset()
      setNotice('Password changed. Other sessions were signed out.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return <section className="account-page">
    <h1>Account settings</h1>
    <p className="account-hint">Signed in as {user.email}</p>
    <div className="account-section account-form-width">
      <h2>Change password</h2>
      <p>Changing your password signs you out on other devices.</p>
      <form onSubmit={changePassword}>
        <fieldset disabled={busy}>
          <PasswordInput label="Current password" name="currentPassword" autoComplete="current-password" />
          <PasswordInput label="New password" name="newPassword" />
          <p className="account-hint">Use at least 8 characters.</p>
          <Feedback error={error} notice={notice} />
          <button className="primary">{busy ? 'Saving…' : 'Change password'}</button>
        </fieldset>
      </form>
    </div>
  </section>
}

function confirmation(account: StaffAccount, action: 'role' | 'delete'): PendingChange {
  if (action === 'role') {
    return {
      account, role: account.role === 'admin' ? 'staff' : 'admin',
      label: account.role === 'admin' ? 'Remove admin access' : 'Make school admin',
      note: account.role === 'admin' ? 'This person can still manage kiosk content.' : 'This person will be able to invite staff and change account access.',
    }
  }
  return {
    account, label: 'Delete account',
    note: 'This permanently deletes the account and signs the person out. A new invitation is needed if they need access again.',
  }
}

export function StaffDirectory({ user, dialog }: {
  user: User
  dialog: (props: { title: string; close: () => void; busy?: boolean; children: ReactNode }) => ReactNode
}) {
  const [data, setData] = useState<Directory | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<PendingChange | null>(null)
  const [share, setShare] = useState<{ email: string; link: string } | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  const [dialogError, setDialogError] = useState('')
  const navigate = useNavigate()
  const setSession = useSession(state => state.set)

  async function load() {
    const response = await api.get<Directory>('/staff/accounts')
    setData(response.data)
  }

  async function refresh() {
    try {
      await load()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  useEffect(() => { void refresh() }, [])

  async function invite(address: string, delivery: 'email' | 'link', form?: HTMLFormElement) {
    setBusy(address)
    setError('')
    setNotice('')
    try {
      const { data: invitation } = await api.post<Invitation & { link?: string }>('/staff/accounts/invitations', { email: address, delivery })
      const { email, expiresAt, link } = invitation
      setData(previous => previous && { ...previous, invitations: [...previous.invitations.filter(item => item.email !== email), { email, expiresAt }] })
      form?.reset()
      if (link) {
        setCopyNotice('')
        setShare({ email, link })
      }
      setNotice(link ? `Invite link created for ${email}.` : `Invitation sent to ${email}.`)
    } catch (err) {
      setError(errorMessage(err))
      await refresh()
    } finally {
      setBusy('')
    }
  }

  async function cancelInvitation(address: string) {
    setBusy(address)
    setError('')
    setNotice('')
    try {
      await api.delete('/staff/accounts/invitations', { data: { email: address } })
      setData(previous => previous && { ...previous, invitations: previous.invitations.filter(item => item.email !== address) })
      setNotice(`Invitation cancelled for ${address}.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function changeAccess() {
    if (!pending) return
    setBusy(pending.account.id)
    setDialogError('')
    try {
      const { account, role } = pending
      const path = `/staff/accounts/${encodeURIComponent(account.id)}`
      if (role) {
        const { data: response } = await api.patch<{ account: StaffAccount }>(path, { role })
        setData(previous => previous && { ...previous, accounts: previous.accounts.map(item => item.id === account.id ? response.account : item) })
      } else {
        await api.delete(path, { data: {} })
        setData(previous => previous && {
          ...previous,
          accounts: previous.accounts.filter(item => item.id !== account.id),
          invitations: previous.invitations.filter(item => item.email !== account.email),
        })
      }
      setPending(null)
      setNotice(role ? `Access updated for ${account.name}.` : `Account deleted for ${account.name}.`)
    } catch (err) {
      setDialogError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function backToAccount() {
    try {
      const { data: session } = await api.get<{ user: User } | null>('/auth/get-session')
      setSession(session?.user ?? null)
    } finally {
      navigate('/settings', { replace: true })
    }
  }

  return <section className="account-page">
    <h1>Staff accounts</h1>
    <p className="account-hint">Manage who can maintain kiosk FAQs and referral offices.</p>
    <Feedback error={error} notice={notice} />
    {!data ? error ? <div className="account-actions">
      <button onClick={() => void refresh()}>Try again</button>
      <button onClick={() => void backToAccount()}>Back to account settings</button>
    </div> : <p role="status">Loading staff accounts…</p> : <>
      <section className="account-section" aria-labelledby="invite-title">
        <h2 id="invite-title">Invite staff</h2>
        <p>{data.emailReady
          ? 'Send an email invitation or share a link privately. It expires in 48 hours.'
          : 'Create a link and share it privately with the recipient. It expires in 48 hours.'}</p>
        <form className="account-invite-form" onSubmit={event => {
          const form = event.currentTarget
          const delivery = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'email' ? 'email' : 'link'
          const values = readForm(event)
          void invite(String(values.get('email')).trim(), delivery, form)
        }}>
          <label>School email<input name="email" type="email" autoComplete="email" placeholder="name@school.edu" required disabled={!!busy} /></label>
          <button className="primary" value={data.emailReady ? 'email' : 'link'} disabled={!!busy}>
            {busy ? 'Please wait…' : data.emailReady ? 'Send invitation' : 'Create invite link'}
          </button>
          {data.emailReady && <button value="link" disabled={!!busy}>Create invite link</button>}
        </form>
      </section>
      {data.invitations.length > 0 && <section className="account-section" aria-labelledby="pending-title">
        <h2 id="pending-title">Pending invitations</h2>
        <ul className="account-invitations">
          {data.invitations.map(item => <li key={item.email}>
            <div><strong>{item.email}</strong><small>Expires {new Date(item.expiresAt).toLocaleString()}</small></div>
            <div className="account-actions">
              <button disabled={!!busy} onClick={() => void invite(item.email, data.emailReady ? 'email' : 'link')}>
                {data.emailReady ? 'Resend' : 'Replace link'}
              </button>
              <button disabled={!!busy} onClick={() => void cancelInvitation(item.email)}>Cancel invitation</button>
            </div>
          </li>)}
        </ul>
      </section>}
      <section className="account-section" aria-labelledby="people-title">
        <h2 id="people-title">People with accounts</h2>
        <div className="table-scroll"><table className="account-table" role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Name and email</th><th scope="col" role="columnheader">Role</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader">Access</th></tr></thead>
          <tbody role="rowgroup">{data.accounts.map(account => <tr key={account.id} role="row">
            <th scope="row" role="rowheader"><strong>{account.name}{account.id === user.id ? ' (you)' : ''}</strong><small>{account.email}</small></th>
            <td role="cell">{account.role === 'admin' ? 'School admin' : 'Staff'}</td>
            <td role="cell">{account.active ? 'Active' : 'Inactive'}</td>
            <td role="cell">{account.id !== user.id && <div className="account-actions">
              {account.active && <button disabled={!!busy} onClick={() => { setDialogError(''); setPending(confirmation(account, 'role')) }}>
                {account.role === 'admin' ? 'Remove admin access' : 'Make admin'}
              </button>}
              <button className="danger-text" disabled={!!busy} onClick={() => { setDialogError(''); setPending(confirmation(account, 'delete')) }}>Delete account</button>
            </div>}</td>
          </tr>)}</tbody>
        </table></div>
      </section>
    </>}
    {share && dialog({
      title: 'Share invite link', close: () => setShare(null),
      children: <>
        <p>Send this link privately to <strong>{share.email}</strong>. It can be used once within 48 hours.</p>
        <label>Invite link<input readOnly value={share.link} onFocus={event => event.currentTarget.select()} /></label>
        {copyNotice && <p role="status">{copyNotice}</p>}
        <footer className="modal-footer">
          <button onClick={() => setShare(null)}>Done</button>
          <button className="primary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(share.link)
              setCopyNotice('Invite link copied.')
            } catch {
              setCopyNotice('Select the link above and copy it.')
            }
          }}>Copy link</button>
        </footer>
      </>,
    })}
    {pending && dialog({
      title: `${pending.label}?`, busy: !!busy, close: () => setPending(null),
      children: <><p><strong>{pending.account.name}</strong><br />{pending.account.email}</p><p>{pending.note}</p>
        <Feedback error={dialogError} notice="" />
        <footer className="modal-footer">
          <button disabled={!!busy} onClick={() => setPending(null)}>Cancel</button>
          <button className={pending.role ? 'primary' : 'destructive'}
            disabled={!!busy} onClick={() => void changeAccess()}>{busy ? 'Saving…' : pending.label}</button>
        </footer></>,
    })}
  </section>
}
