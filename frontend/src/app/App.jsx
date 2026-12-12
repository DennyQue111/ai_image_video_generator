import { lazy, Suspense } from 'react'
import { useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom'
import axios from 'axios'
import '../features/free-canvas/styles/Canvas.css'

const FreeCanvas = lazy(() => import('../features/free-canvas/pages/FreeCanvas'))
const ProjectManagement = lazy(() => import('../features/project-management/pages/ProjectManagement'))
const EditingStudio = lazy(() => import('../features/editing-studio/pages/EditingStudio'))
const VfxPage = lazy(() => import('../features/vfx/pages/VfxPage'))

function clearWorkspaceStorage() {
  for (const key of [
    'ai-image-video-generator:free-canvas:workspace:v1',
    'ai-image-video-generator:shot-and-concepts:workspace:v1',
    'ai-image-video-generator:editing-studio:v1',
    'ai-image-video-generator:editing-studio:tracks:v1',
    'ai-image-video-generator:editing-studio:fps:v1',
    'ai-image-video-generator:editing-studio:current-project',
  ]) localStorage.removeItem(key)
}

function Login({ onLogin }) {
  const [registering, setRegistering] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const response = await axios.post(registering ? '/api/auth/register' : '/api/auth/login', { username, password })
      clearWorkspaceStorage()
      onLogin(response.data.user)
    }
    catch (err) { setError(err.response?.data?.detail || (registering ? '注册失败' : '登录失败')) }
    finally { setBusy(false) }
  }
  return <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#0f172a', color: '#f8fafc' }}>
    <form className="app-login-card" onSubmit={submit} style={{ width: 360, padding: 28, display: 'grid', gap: 14, background: '#1e293b', border: '1px solid #475569', borderRadius: 12 }}>
      <h2 style={{ margin: 0 }}>{registering ? '注册账号' : '登录 AI 图片视频生成器'}</h2>
      <input required minLength={registering ? 3 : 1} maxLength={64} autoComplete="username" placeholder="用户名" value={username} onChange={(e) => setUsername(e.target.value)} />
      <input required minLength={registering ? 8 : 1} maxLength={256} type="password" autoComplete={registering ? 'new-password' : 'current-password'} placeholder={registering ? '密码（至少8位）' : '密码'} value={password} onChange={(e) => setPassword(e.target.value)} />
      {error && <div style={{ color: '#f87171' }}>{error}</div>}
      <button disabled={busy} style={{ padding: 10, background: '#2563eb', color: 'white' }}>{busy ? (registering ? '注册中…' : '登录中…') : (registering ? '创建账号并进入' : '登录')}</button>
      <button type="button" className="app-tab" onClick={() => { setRegistering((value) => !value); setError('') }}>{registering ? '已有账号？返回登录' : '没有账号？注册'}</button>
      {registering && <small style={{ color: '#94a3b8' }}>注册后会创建独立的项目与素材空间，并自动登录。</small>}
    </form>
  </main>
}

/**
 * 顶部页签导航
 */
function TabNav({ user, onLogout, pagePermissions }) {
  const [accountOpen, setAccountOpen] = useState(false)
  const [keys, setKeys] = useState([])
  const [keyLabel, setKeyLabel] = useState('')
  const [createdKey, setCreatedKey] = useState('')
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [managedPermissions, setManagedPermissions] = useState({ free_canvas: true, shot_breakdown: true, editing: true, vfx: true })
  const [users, setUsers] = useState([])
  const [selectedUserId, setSelectedUserId] = useState('')
  const loadKeys = async () => { try { const result = await axios.get('/api/auth/keys'); setKeys(result.data.keys || []) } catch (error) { setNotice(error.response?.data?.detail || '读取 API Key 失败') } }
  const loadAccountData = async () => {
    await loadKeys()
    try {
      if (user.role === 'admin') {
        const result = await axios.get('/api/auth/users'); setUsers(result.data.users || [])
      }
    } catch (error) { setNotice(error.response?.data?.detail || '加载账号信息失败') }
  }
  useEffect(() => { if (accountOpen) loadAccountData() }, [accountOpen])
  const selectManagedUser = async (userId) => {
    setSelectedUserId(userId)
    if (!userId) return
    try { const result = await axios.get(`/api/auth/users/${userId}/permissions`); setManagedPermissions(result.data.permissions) }
    catch (error) { setNotice(error.response?.data?.detail || '读取页面权限失败') }
  }
  const saveManagedPermissions = async () => {
    try { await axios.put(`/api/auth/users/${selectedUserId}/permissions`, { permissions: managedPermissions }); setNotice('页面权限已保存') }
    catch (error) { setNotice(error.response?.data?.detail || '保存页面权限失败') }
  }
  const createKey = async (event) => {
    event.preventDefault(); setNotice(''); setCreatedKey('')
    try { const result = await axios.post('/api/auth/keys', { label: keyLabel }); setCreatedKey(result.data.key); setKeyLabel(''); await loadKeys() }
    catch (error) { setNotice(error.response?.data?.detail || '创建 API Key 失败') }
  }
  const createUser = async (event) => {
    event.preventDefault(); setNotice('')
    try { await axios.post('/api/auth/users', { username: newUsername, password: newPassword }); setNewUsername(''); setNewPassword(''); setNotice('账号已创建') }
    catch (error) { setNotice(error.response?.data?.detail || '创建账号失败') }
  }
  const revokeKey = async (id) => { await axios.delete(`/api/auth/keys/${id}`); await loadKeys() }
  return (
    <nav className="app-tabnav">
      {pagePermissions?.free_canvas && <NavLink to="/free_canvas" className={({ isActive }) => `app-tab ${isActive ? 'active' : ''}`}>
        自由画布
      </NavLink>}
      {pagePermissions?.shot_breakdown && <NavLink to="/shot_breakdown" className={({ isActive }) => `app-tab ${isActive ? 'active' : ''}`}>
        镜头表管理
      </NavLink>}
      {pagePermissions?.editing && <NavLink to="/editing" className={({ isActive }) => `app-tab ${isActive ? 'active' : ''}`}>
        剪辑台
      </NavLink>}
      {pagePermissions?.vfx && <NavLink to="/vfx" className={({ isActive }) => `app-tab ${isActive ? 'active' : ''}`}>
        VFX
      </NavLink>}
      <div className="app-tabnav-spacer" style={{ flex: 1 }} />
      <span className="app-user-label" style={{ color: '#cbd5e1', fontSize: 12 }}>{user.username}{user.role === 'admin' ? ' · 管理员' : ''}</span>
      <button className="app-tab" onClick={() => { setNotice(''); setCreatedKey(''); setAccountOpen(true) }}>账号 / API Key</button>
      <button className="app-tab" onClick={onLogout}>退出</button>
      <div className="app-tab-title">AI 图片视频生成器</div>
      {accountOpen && <div onClick={() => setAccountOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 5000, background: '#020617bb', display: 'grid', placeItems: 'center' }}>
        <section onClick={(event) => event.stopPropagation()} style={{ width: 'min(560px, 94vw)', maxHeight: '85vh', overflow: 'auto', padding: 24, background: '#172033', border: '1px solid #475569', borderRadius: 12, color: '#e2e8f0', display: 'grid', gap: 14 }}>
          <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><strong>账号与 API Key</strong><button onClick={() => setAccountOpen(false)}>关闭</button></header>
          <form onSubmit={createKey} style={{ display: 'flex', gap: 8 }}><input required value={keyLabel} onChange={(e) => setKeyLabel(e.target.value)} placeholder="Key 名称" /><button>创建 API Key</button></form>
          {createdKey && <div style={{ padding: 10, overflowWrap: 'anywhere', background: '#0f172a' }}>请立即复制，之后不会再次显示：<br /><code>{createdKey}</code></div>}
          <div style={{ display: 'grid', gap: 8 }}>{keys.map((key) => <div key={key.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: 8, background: '#0f172a' }}><span>{key.label} · {key.key_prefix}… {key.revoked ? '（已撤销）' : ''}</span>{!key.revoked && <button onClick={() => revokeKey(key.id)}>撤销</button>}</div>)}</div>
          {user.role === 'admin' && <form onSubmit={createUser} style={{ display: 'flex', gap: 8, borderTop: '1px solid #475569', paddingTop: 12 }}><input required minLength="3" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="新用户名" /><input required minLength="12" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="初始密码（至少12位）" /><button>创建账号</button></form>}
          {user.role === 'admin' && <div style={{ display: 'grid', gap: 8, borderTop: '1px solid #475569', paddingTop: 12 }}>
            <strong>页面权限</strong>
            <select value={selectedUserId} onChange={(e) => selectManagedUser(e.target.value)}><option value="">选择账号</option>{users.filter((item) => item.role !== 'admin').map((item) => <option key={item.id} value={item.id}>{item.username}</option>)}</select>
            {selectedUserId && <><label><input type="checkbox" checked={managedPermissions.free_canvas} onChange={(e) => setManagedPermissions((p) => ({ ...p, free_canvas: e.target.checked }))} /> 自由画布</label><label><input type="checkbox" checked={managedPermissions.shot_breakdown} onChange={(e) => setManagedPermissions((p) => ({ ...p, shot_breakdown: e.target.checked }))} /> 镜头表管理</label><label><input type="checkbox" checked={managedPermissions.editing} onChange={(e) => setManagedPermissions((p) => ({ ...p, editing: e.target.checked }))} /> 剪辑台</label><label><input type="checkbox" checked={managedPermissions.vfx} onChange={(e) => setManagedPermissions((p) => ({ ...p, vfx: e.target.checked }))} /> VFX</label><button onClick={saveManagedPermissions}>保存页面权限</button></>}
          </div>}
          {notice && <div>{notice}</div>}
          <small style={{ color: '#94a3b8' }}>外部 API：Flux.2 文生图 /api/v1/images，图生图 /api/v1/images/edits。使用 Authorization: Bearer &lt;API_KEY&gt;，每个 Key 每日最多 30 次。</small>
        </section>
      </div>}
    </nav>
  )
}

/**
 * 布局壳子：顶部页签 + 路由出口
 */
function Layout() {
  const [user, setUser] = useState(null)
  const [checking, setChecking] = useState(true)
  const [pagePermissions, setPagePermissions] = useState(null)
  useEffect(() => { axios.get('/api/auth/me').then((r) => setUser(r.data.user)).catch(() => setUser(null)).finally(() => setChecking(false)) }, [])
  useEffect(() => {
    if (!user) { setPagePermissions(null); return }
    if (user.role === 'admin') { setPagePermissions({ free_canvas: true, shot_breakdown: true, editing: true, vfx: true }); return }
    setPagePermissions(null)
    axios.get('/api/auth/permissions').then((r) => setPagePermissions(r.data.permissions)).catch(() => setPagePermissions({ free_canvas: false, shot_breakdown: false, editing: false, vfx: false }))
  }, [user?.id, user?.role])
  const logout = async () => { await axios.post('/api/auth/logout'); clearWorkspaceStorage(); setUser(null) }
  if (checking) return <div style={{ height: '100vh', display: 'grid', placeItems: 'center', background: '#0f172a', color: '#94a3b8' }}>验证登录状态…</div>
  if (!user) return <Login onLogin={setUser} />
  return (
    <div className="app-shell" style={{ display: 'flex', flexDirection: 'column', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <TabNav user={user} onLogout={logout} pagePermissions={pagePermissions} />
      <div style={{ flex: 1, overflow: 'hidden' }}>
        <Suspense fallback={<div style={{ height: '100%', display: 'grid', placeItems: 'center', color: '#94a3b8' }}>正在加载页面…</div>}>
          <Routes>
            <Route path="/" element={pagePermissions?.free_canvas ? <FreeCanvas /> : <NoPageAccess />} />
            <Route path="/free_canvas" element={pagePermissions?.free_canvas ? <FreeCanvas /> : <NoPageAccess />} />
            <Route path="/shot_breakdown" element={pagePermissions?.shot_breakdown ? <ProjectManagement /> : <NoPageAccess />} />
            <Route path="/editing" element={pagePermissions?.editing ? <EditingStudio /> : <NoPageAccess />} />
            <Route path="/vfx" element={pagePermissions?.vfx ? <VfxPage /> : <NoPageAccess />} />
          </Routes>
        </Suspense>
      </div>
    </div>
  )
}

function NoPageAccess() {
  return <div style={{ height: '100%', display: 'grid', placeItems: 'center', background: '#0f172a', color: '#cbd5e1' }}>当前账号没有此页面的访问权限</div>
}

export default function App() {
  return (
    <BrowserRouter>
      <Layout />
    </BrowserRouter>
  )
}
