import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { api, errorMessage, useSession, type FAQ, type Office, type User } from './api'
import { AccountRecovery, AccountSettings, StaffDirectory } from './StaffSettings'
import TvScreen from './TvScreen'
import logo from './assets/askneu-logo.png'

function Modal({ title, children, close, busy = false, destructive = false }: {
  title: string; children: ReactNode; close: () => void; busy?: boolean; destructive?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const dialog = ref.current!; const previous = document.activeElement as HTMLElement | null; dialog.showModal(); return () => { dialog.close(); previous?.focus() } }, [])
  return <dialog ref={ref} className={destructive ? 'modal-delete' : undefined} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    {destructive && <div className="delete-mark" aria-hidden="true">!</div>}
    <header className="modal-head"><h2 id="dialog-title">{title}</h2><button type="button" className="icon" aria-label="Close dialog" disabled={busy} onClick={close}>×</button></header>{children}
  </dialog>
}
function Alert({ children, success = false }: { children: ReactNode; success?: boolean }) { return <div role={success ? 'status' : 'alert'} className={`alert ${success ? 'success' : ''}`}>{children}</div> }
function Login() {
  const { user, set } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [touched, setTouched] = useState({ email: false, password: false })
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const emailError = !email.trim() ? 'Email is required.' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? 'Enter a valid email address.' : ''
  const passwordError = !password.trim() ? 'Password is required.' : ''
  if (user) return <Navigate to="/faqs" replace />
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setTouched({ email: true, password: true })
    setError('')
    if (emailError || passwordError) {
      if (emailError) emailRef.current?.focus()
      else passwordRef.current?.focus()
      return
    }
    setBusy(true)
    try {
      const { data } = await api.post<{ user: User }>('/auth/sign-in/email', { email: email.trim(), password })
      if (!data.user) throw new Error('Missing session')
      set(data.user)
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <main className="account-entry login-screen">
    <img className="login-logo" src={logo} alt="AskNEU" width="480" height="480" />
    <div className="account-entry-inner">
      <h1>Staff sign-in</h1>
      <form onSubmit={submit} noValidate>
        <label htmlFor="login-email">Email
          <input id="login-email" ref={emailRef} name="email" type="email" autoComplete="username" placeholder="Your staff email" required disabled={busy}
            value={email} onChange={e => { setEmail(e.target.value); setError('') }} onBlur={() => setTouched(old => ({ ...old, email: true }))}
            aria-invalid={touched.email && !!emailError} aria-describedby={touched.email && emailError ? 'email-error' : undefined}/>
          {touched.email && emailError && <span id="email-error" className="field-error" aria-live="polite">{emailError}</span>}
        </label>
        <label htmlFor="login-password">Password</label>
        <div className="password login-password"><input id="login-password" ref={passwordRef} name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required disabled={busy}
            value={password} onChange={e => { setPassword(e.target.value); setError('') }} onBlur={() => setTouched(old => ({ ...old, password: true }))}
            aria-invalid={touched.password && !!passwordError} aria-describedby={touched.password && passwordError ? 'password-error' : undefined}/>
          <button type="button" disabled={busy} onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>{visible ? 'Hide' : 'Show'}</button>
        </div>
        {touched.password && passwordError && <span id="password-error" className="field-error" aria-live="polite">{passwordError}</span>}
        {error && <Alert>{error}</Alert>}
        <button className="primary full login-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="account-entry-links"><Link to="/forgot-password">Forgot password?</Link></div>
    </div>
  </main>
}
function Shell() {
  const {user, set} = useSession(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  if (!user) return <Navigate to="/login" replace />
  async function logout() { setBusy(true); try { await api.post('/auth/sign-out', {}); set(null) } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) } }
  return <div className="shell">
    <aside>
      <img className="sidebar-logo" src={logo} alt="AskNEU" width="60" height="60" />
      <nav aria-label="Staff console">
        <NavLink to="/faqs" aria-label="FAQ Management"><span aria-hidden="true" className="nav-icon nav-faq" />FAQs</NavLink>
        <NavLink to="/offices" aria-label="Office Management"><span aria-hidden="true" className="nav-icon nav-office">▦</span>Offices</NavLink>
        <NavLink to="/settings" aria-label="Account settings"><span aria-hidden="true" className="nav-icon">⚙</span>Settings</NavLink>
        {user.role === 'admin' && <NavLink to="/staff-accounts"><span aria-hidden="true" className="nav-icon">♙</span>Staff accounts</NavLink>}
      </nav>
      <div className="sidebar-bottom">
        <a className="sidebar-tv" href="/tv" target="_blank" rel="noreferrer">TV display ↗</a>
        <small title={user.email}>{user.name || 'Staff'}</small>
        <button onClick={logout} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button>
      </div>
    </aside>
    <div className="workspace">
      <main className="content">
        {error && <Alert>{error}</Alert>}
        <Routes>
          <Route path="/faqs" element={<Management kind="faqs" key="faqs"/>}/>
          <Route path="/offices" element={<Management kind="offices" key="offices"/>}/>
          <Route path="/settings" element={<AccountSettings user={user}/>}/>
          <Route path="/staff-accounts" element={user.role === 'admin'
            ? <StaffDirectory user={user} dialog={props => <Modal {...props}/>}/>
            : <Navigate to="/settings" replace/>}/>
          <Route path="*" element={<Navigate to="/faqs" replace/>}/>
        </Routes>
      </main>
    </div>
  </div>
}
type RecordItem = FAQ | Office
const isFaq = (item: RecordItem): item is FAQ => 'question' in item
const faqAudioRequest = { timeout: 30000 }
function Management({kind}: {kind: 'faqs' | 'offices'}) {
  const faqMode = kind === 'faqs'; const [rows, setRows] = useState<RecordItem[]>([]); const [offices, setOffices] = useState<Office[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [search, setSearch] = useState(''); const [status, setStatus] = useState('all'); const [category, setCategory] = useState('all'); const [edit, setEdit] = useState<RecordItem | 'new' | null>(null); const [remove, setRemove] = useState<RecordItem | null>(null); const [busy, setBusy] = useState(false); const [dialogError, setDialogError] = useState(''); const audioRef = useRef<HTMLAudioElement | null>(null)
  async function load() { setLoading(true); setError(''); try { if (faqMode) { const [f,o] = await Promise.all([api.get<{faqs: FAQ[]}>('/admin/faqs'), api.get<{offices: Office[]}>('/admin/offices')]); setRows(f.data.faqs); setOffices(o.data.offices) } else { const {data} = await api.get<{offices: Office[]}>('/admin/offices'); setRows(data.offices) } } catch (err) { setError(errorMessage(err)) } finally { setLoading(false) } }
  useEffect(() => { void load() }, [kind])
  const filtered = rows.filter(row => { const text = isFaq(row) ? `${row.question} ${row.answer} ${row.category}` : `${row.name} ${row.room} ${row.building}`; return text.toLowerCase().includes(search.toLowerCase()) && (!isFaq(row) || ((status === 'all' || row.status === (status === 'published')) && (category === 'all' || category === row.category))) })
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = new FormData(e.currentTarget); const val = (key: string) => String(form.get(key) || '').trim()
    const payload = faqMode ? { question: val('question'), answer: val('answer'), category: val('category'), officeId: val('officeId') ? Number(val('officeId')) : null, status: form.get('status') === 'on' } : { name: val('name'), room: val('room'), building: val('building'), hours: val('hours'), contact: val('contact') || null }
    if (Object.entries(payload).some(([key,value]) => !['officeId','status','contact'].includes(key) && typeof value === 'string' && !value)) { setDialogError('Please fill in all required fields.'); return }
    const requestOptions = faqMode ? faqAudioRequest : undefined
    setBusy(true); setDialogError(''); try { const response = edit === 'new' ? await api.post(`/admin/${kind}`, payload, requestOptions) : await api.patch(`/admin/${kind}/${(edit as RecordItem).id}`, payload, requestOptions); const record: RecordItem = faqMode ? { ...response.data.faq, audioUrl: response.data.faq.audioUrl ?? (item && isFaq(item) ? item.audioUrl : null) } : response.data.office; setRows(old => edit === 'new' ? [...old,record] : old.map(r => r.id === record.id ? record : r)); setEdit(null); setNotice(`${faqMode ? 'FAQ' : 'Office'} saved.`) } catch (err) { setDialogError(errorMessage(err)) } finally { setBusy(false) }
  }
  async function toggle(row: FAQ) {
    setBusy(true); setError(''); setNotice('')
    try {
      const { data } = row.status
        ? await api.patch<{ faq: FAQ }>(`/admin/faqs/${row.id}`, { status: false })
        : await api.post<{ faq: FAQ }>(`/admin/faqs/${row.id}/publish`, undefined, faqAudioRequest)
      setRows(old => old.map(r => r.id === row.id ? data.faq : r))
      setNotice(row.status ? 'FAQ unpublished.' : 'FAQ published and audio generated.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  async function generateAudio(row: FAQ) {
    setBusy(true)
    setError('')
    try {
      const { data } = await api.post<{ faq: FAQ }>(`/admin/faqs/${row.id}/audio`, undefined, faqAudioRequest)
      setRows(old => old.map(item => item.id === row.id ? data.faq : item))
      setNotice('FAQ audio generated.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function playAudio(row: FAQ) {
    if (!row.audioUrl) {
      setError('This FAQ has no generated audio. Publish it first.')
      return
    }
    try {
      audioRef.current?.pause()
      audioRef.current = new Audio(row.audioUrl)
      await audioRef.current.play()
    } catch {
      setError('The audio could not be played in this browser.')
    }
  }
  async function deleteRecord() { if (!remove) return; setBusy(true); setDialogError(''); try { await api.delete(`/admin/${kind}/${remove.id}`); setRows(old => old.filter(r => r.id !== remove.id)); setRemove(null); setNotice(`${faqMode ? 'FAQ' : 'Office'} deleted.`) } catch(err) { setDialogError(errorMessage(err) + (!faqMode ? ' If FAQs use this office, reassign those links before deleting it.' : '')) } finally { setBusy(false) } }
  const item = edit && edit !== 'new' ? edit : null

  function recordActions(row: RecordItem) {
    return <div className="actions">
      <button disabled={busy} onClick={() => { setEdit(row); setDialogError('') }}>Edit</button>
      {isFaq(row) && <>
        {row.status && (row.audioUrl
          ? <button disabled={busy} onClick={() => void playAudio(row)}>Play</button>
          : <button disabled={busy} onClick={() => void generateAudio(row)}>Generate audio</button>)}
        <button disabled={busy} onClick={() => void toggle(row)}>{row.status ? 'Unpublish' : 'Publish'}</button>
      </>}
      <button className="danger-text" disabled={busy} onClick={() => { setRemove(row); setDialogError('') }}>Delete</button>
    </div>
  }

  return <section className={faqMode ? 'management management-faqs' : 'management management-offices'}>
    {faqMode ? <header className="faq-heading"><h1>Frequently Asked <strong>Questions</strong></h1></header>
      : <header className="office-heading"><h1>Office</h1><p>Manage office information across the university.</p></header>}
    {notice && <Alert success>{notice}</Alert>}
    {error && <Alert>{error} <button onClick={() => void load()} disabled={loading}>Refresh</button></Alert>}
    <section className={faqMode ? 'faq-list-panel' : 'office-panel'}>
      <div className="toolbar">
        {!faqMode && <strong className="office-count">Total offices: {rows.length}</strong>}
        <label className="search">
          <span className="sr-only">Search {kind}</span>
          <input placeholder={faqMode ? 'Search questions, answers, categories…' : 'Search offices, rooms, buildings…'}
            value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        {faqMode && <>
          <select aria-label="Filter category" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {[...new Set(rows.filter(isFaq).map(row => row.category))].map(value => <option key={value}>{value}</option>)}
          </select>
          <select aria-label="Filter status" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="published">Published</option>
            <option value="unpublished">Unpublished</option>
          </select>
        </>}
        <button onClick={() => void load()} disabled={loading}>Refresh</button>
        <button className="primary" disabled={loading || !!error}
          onClick={() => { setEdit('new'); setDialogError('') }}>+ Add {faqMode ? 'FAQ' : 'office'}</button>
      </div>
      {loading ? <div className="empty" role="status">Loading {kind}…</div>
        : error ? <div className="empty">Records could not be loaded.</div>
        : !filtered.length ? <div className="empty">
          <h2>{rows.length ? 'No matching results' : faqMode ? 'No FAQs yet' : 'No offices yet'}</h2>
          <p>{rows.length ? 'Try another search or filter.' : faqMode ? 'Add your first FAQ.' : 'Add your first office.'}</p>
        </div> : faqMode ? <ul className="faq-list">
          {filtered.filter(isFaq).map(row => {
            const office = offices.find(entry => entry.id === row.officeId)
            return <li className="faq-item" key={row.id}>
            <div className="faq-summary">
              <h2>{row.question}</h2>
              <span className={row.status ? 'badge published' : 'badge'}>{row.status ? 'Published' : 'Unpublished'}</span>
            </div>
            <div className="faq-row-detail">
              <div className="faq-metadata">
                <span>{row.category}</span>
                {office && <span>{office.name}</span>}
                <span>Updated {new Date(row.updatedAt).toLocaleString()}</span>
              </div>
              {recordActions(row)}
            </div>
          </li>})}
        </ul> : <div className="table-scroll"><table className="office-table">
          <thead><tr>{['Office','Room / building','Hours','Contact','Updated','Actions'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{filtered.map(row => !isFaq(row) && <tr key={row.id}>
            <th scope="row">{row.name}</th><td>{row.room}<small>{row.building}</small></td><td>{row.hours && !/not specified/i.test(row.hours) ? row.hours : '—'}</td>
            <td>{row.contact || '—'}</td><td className="date">{new Date(row.updatedAt).toLocaleString()}</td>
            <td>{recordActions(row)}</td>
          </tr>)}</tbody>
        </table></div>}
      <footer className="table-footer">{loading ? 'Loading records' : filtered.length + (faqMode ? ' FAQs shown' : ' offices shown')}</footer>
    </section>


    {edit && <Modal title={(edit === 'new' ? 'Add ' : 'Edit ') + (faqMode ? 'FAQ' : 'office')}
      close={() => setEdit(null)} busy={busy}>
      <form onSubmit={save}>
        <fieldset disabled={busy}>
          {faqMode ? <>
            <div className="form-grid">
              <label>Category *<input name="category" required maxLength={100} defaultValue={item && isFaq(item) ? item.category : ''} /></label>
              <label>Office (optional)
                <select name="officeId" defaultValue={item && isFaq(item) ? item.officeId ?? '' : ''}>
                  <option value="">No office</option>
                  {offices.map(office => <option key={office.id} value={office.id}>{office.name}</option>)}
                </select>
              </label>
            </div>
            <label>Question *<input name="question" required maxLength={255} defaultValue={item && isFaq(item) ? item.question : ''} /></label>
            <label>Answer *<textarea name="answer" required rows={5} defaultValue={item && isFaq(item) ? item.answer : ''} /></label>
            <label className="checkbox"><input type="checkbox" name="status" defaultChecked={!!(item && isFaq(item) && item.status)} /> Published</label>
            <p className="caption">Leave unchecked to keep this FAQ unpublished.</p>
          </> : <>
            <label>Name *<input name="name" required maxLength={255} defaultValue={item && !isFaq(item) ? item.name : ''} /></label>
            <div className="form-grid">
              <label>Room *<input name="room" required maxLength={100} defaultValue={item && !isFaq(item) ? item.room : ''} /></label>
              <label>Building *<input name="building" required maxLength={100} defaultValue={item && !isFaq(item) ? item.building : ''} /></label>
            </div>
            <label>Hours *<input name="hours" required maxLength={255} placeholder="Mon–Fri, 8:00 AM–5:00 PM" defaultValue={item && !isFaq(item) && !/not specified/i.test(item.hours || '') ? item.hours : ''} /></label>
            <label>Contact (optional)<input name="contact" maxLength={255} defaultValue={item && !isFaq(item) ? item.contact ?? '' : ''} /></label>
          </>}
        </fieldset>
        {dialogError && <Alert>{dialogError}</Alert>}
        <footer className="modal-footer">
          <button type="button" disabled={busy} onClick={() => setEdit(null)}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : faqMode ? 'Save FAQ' : 'Save office'}</button>
        </footer>
      </form>
    </Modal>}
    {remove && <Modal title={faqMode ? 'Delete this FAQ?' : 'Delete this office?'}
      close={() => setRemove(null)} busy={busy} destructive>
      <p className="delete-name">{isFaq(remove) ? remove.question : remove.name}</p>
      <p>This permanently removes the record.</p>
      {!faqMode && <p className="caption">Offices linked to FAQs must have those links reassigned first.</p>}
      {dialogError && <Alert>{dialogError}</Alert>}
      <footer className="modal-footer">
        <button disabled={busy} onClick={() => setRemove(null)}>Cancel</button>
        <button className="destructive" disabled={busy} onClick={() => void deleteRecord()}>
          {busy ? 'Deleting…' : 'Delete permanently'}
        </button>
      </footer>
    </Modal>}

  </section>
}
function StaffApp() {
  const { ready, set } = useSession(); const [error,setError] = useState(''); const [retry,setRetry] = useState(0); const navigate = useNavigate()
  useEffect(()=> { let active=true; api.get<{user: User} | null>('/auth/get-session').then(({data})=>{if(active) set(data?.user ?? null)}).catch(err=>{if(active) setError(errorMessage(err))}); return ()=>{active=false} },[retry,set])
  if (!ready) return <main className="boot"><div className="brand">AskNEU</div>{error ? <><Alert>{error}</Alert><button onClick={()=>{setError('');setRetry(r=>r+1)}}>Retry connection</button><button onClick={()=>{set(null);navigate('/login')}}>Go to sign in</button></> : <p role="status">Checking your session…</p>}</main>
  return <Routes><Route path="/login" element={<Login/>}/><Route path="*" element={<Shell/>}/></Routes>
}

export default function App() {
  return <Routes>
    {/* Public: the lobby TV has no login, it only renders the last kiosk turn. */}
    <Route path="/tv" element={<TvScreen/>}/>
    <Route path="/forgot-password" element={<AccountRecovery key="forgot" mode="forgot"/>}/>
    <Route path="/reset-password" element={<AccountRecovery key="reset" mode="reset"/>}/>
    <Route path="/accept-invitation" element={<AccountRecovery key="invite" mode="invite"/>}/>
    <Route path="*" element={<StaffApp/>}/>
  </Routes>
}
