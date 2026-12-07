import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { appBase } from './lib/app-path'
import AppShell from './components/AppShell'
import { ToastProvider } from './components/ui'
import Landing from './pages/Landing'
import NotFound from './pages/NotFound'
import Login from './pages/Login'
import Admin from './pages/Admin'
import Earn from './pages/Earn'
import Chat from './pages/Chat'
import Models from './pages/Models'
import Dashboard from './pages/Dashboard'
import Usage from './pages/Usage'
import VerifyEmail from './pages/VerifyEmail'
import ReferralLanding from './pages/ReferralLanding'
import ApiDocs from './pages/ApiDocs'
import Providers from './pages/Providers'
import Validate from './pages/Validate'

export default function App() {
  return (
    <BrowserRouter basename={appBase(import.meta.env.BASE_URL)}>
      <ToastProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path='/' element={<Landing />} />
            <Route path='/providers' element={<Providers />} />
            <Route path='/validate' element={<Validate />} />
            <Route path='/dashboard' element={<Dashboard />} />
            <Route path='/chat' element={<Chat />} />
            <Route path='/earn' element={<Earn />} />
            <Route path='/models' element={<Models />} />
            <Route path='/developers' element={<ApiDocs />} />
            <Route path='/usage' element={<Usage />} />
            <Route path='/keys' element={<Navigate to='/chat' replace />} />
            <Route path='/admin' element={<Admin />} />
            <Route path='/verify-email' element={<VerifyEmail />} />
            <Route path='/r/:code' element={<ReferralLanding />} />
            <Route path='/register' element={<Navigate to='/login' replace />} />
            <Route path='/login' element={<Login />} />
            <Route path='*' element={<NotFound />} />
          </Route>
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  )
}
