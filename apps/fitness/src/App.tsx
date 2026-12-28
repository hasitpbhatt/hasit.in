import { lazy, Suspense } from 'react'
import { Routes, Route } from 'react-router-dom'
import AppShell from './components/AppShell'
import { PwaUpdatePrompt } from './components/PwaUpdatePrompt'
import { ToastProvider } from './components/feedback'
import { LocaleProvider } from './i18n'

const Landing = lazy(() => import('./pages/Landing'))
const Login = lazy(() => import('./pages/Login'))
const Coach = lazy(() => import('./pages/Coach'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Foods = lazy(() => import('./pages/Foods'))
const MealPlan = lazy(() => import('./pages/MealPlan'))
const Log = lazy(() => import('./pages/Log'))
const Exercises = lazy(() => import('./pages/Exercises'))
const Achievements = lazy(() => import('./pages/Achievements'))
const AdminAccess = lazy(() => import('./pages/AdminAccess'))
const AdminAnalytics = lazy(() => import('./pages/AdminAnalytics'))
const AdminMembers = lazy(() => import('./pages/AdminMembers'))
const AdminNotifications = lazy(() => import('./pages/AdminNotifications'))
const Leaderboard = lazy(() => import('./pages/Leaderboard'))
const Measurements = lazy(() => import('./pages/Measurements'))
const Onboarding = lazy(() => import('./pages/Onboarding'))
const Install = lazy(() => import('./pages/Install'))
const NotFound = lazy(() => import('./pages/NotFound'))
const Privacy = lazy(() => import('./pages/Privacy'))

export default function App() {
  return (
    <LocaleProvider>
      <ToastProvider>
        <PwaUpdatePrompt />
        <Suspense fallback={<p className="p-6 text-center text-[13px] text-muted" role="status">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/install" element={<Install />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/coach" element={<Coach />} />
              <Route path="/log" element={<Log />} />
              <Route path="/exercises" element={<Exercises />} />
              <Route path="/foods" element={<Foods />} />
              <Route path="/meal-plan" element={<MealPlan />} />
              <Route path="/achievements" element={<Achievements />} />
              <Route path="/leaderboard" element={<Leaderboard />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/measurements" element={<Measurements />} />
              <Route path="/admin/members" element={<AdminMembers />} />
              <Route path="/admin/access" element={<AdminAccess />} />
              <Route path="/admin/analytics" element={<AdminAnalytics />} />
              <Route path="/admin/notifications" element={<AdminNotifications />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </ToastProvider>
    </LocaleProvider>
  )
}
