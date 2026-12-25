import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { appBase } from './lib/app-path'
import AppShell from './components/AppShell'
import { ToastProvider } from './components/ui'
const Landing = lazy(() => import('./pages/Landing'))

const NotFound = lazy(() => import('./pages/NotFound'))
const Login = lazy(() => import('./pages/Login'))
const Admin = lazy(() => import('./pages/Admin'))
const Earn = lazy(() => import('./pages/Earn'))
const Chat = lazy(() => import('./pages/Chat'))
const Models = lazy(() => import('./pages/Models'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Usage = lazy(() => import('./pages/Usage'))
const ReferralLanding = lazy(() => import('./pages/ReferralLanding'))
const ApiDocs = lazy(() => import('./pages/ApiDocs'))
const Providers = lazy(() => import('./pages/Providers'))
const Validate = lazy(() => import('./pages/Validate'))
const Trust = lazy(() => import('./pages/Trust'))

export default function App() {
  return (
    <BrowserRouter basename={appBase(import.meta.env.BASE_URL)}>
      <ToastProvider>
        <Suspense fallback={<div className='min-h-screen p-8 text-center text-sm text-muted' role='status' aria-busy='true'>Loading…</div>}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path='/' element={<Landing />} />
              <Route path='/providers' element={<Providers />} />
              <Route path='/validate' element={<Validate />} />
              <Route path='/trust' element={<Trust />} />
              <Route path='/dashboard' element={<Dashboard />} />
              <Route path='/chat' element={<Chat />} />
              <Route path='/earn' element={<Earn />} />
              <Route path='/models' element={<Models />} />
              <Route path='/developers' element={<ApiDocs />} />
              <Route path='/usage' element={<Usage />} />
              <Route path='/keys' element={<Navigate to='/chat' replace />} />
              <Route path='/admin' element={<Admin />} />
              <Route path='/r/:code' element={<ReferralLanding />} />
              <Route path='/register' element={<Navigate to='/login' replace />} />
              <Route path='/login' element={<Login />} />
              <Route path='*' element={<NotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </ToastProvider>
    </BrowserRouter>
  )
}
