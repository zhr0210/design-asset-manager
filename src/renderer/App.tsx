import AboutPage from './routes/AboutPage'
import React from 'react'
import { useLocation, createHashRouter, createRoutesFromElements, RouterProvider, Route, Navigate } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import Library from './routes/Library'
import Settings from './routes/Settings'
import TagManagerPage from './routes/TagManagerPage'
import AiConsolePage from './routes/AiConsolePage'
import LegacyLibraryPage from './routes/LegacyLibraryPage'
import AssetCardWindow from './routes/AssetCardWindow'
import {
  APP_DEFAULT_ROUTE,
  APP_NAVIGATION_ITEMS,
  APP_ROUTE_ALIASES,
  type AppNavigationItem
} from '../shared/workflows/app-navigation.workflow'

const routeElements: Record<AppNavigationItem['id'], React.ReactElement> = {
  library: <Library />,
  'legacy-library': <LegacyLibraryPage />,
  'tag-manager': <TagManagerPage />,
  'ai-console': <AiConsolePage embedded />,
  settings: <Settings />,
  about: <AboutPage embedded />,
}

function Redirect({ to }: { to: string }) {
  return <Navigate to={to} state={useLocation().state} replace />
}

const router = createHashRouter(createRoutesFromElements(
  <>
    <Route path="/asset-card" element={<AssetCardWindow />} />
    <Route path="/" element={<AppShell />}>
      <Route index element={<Navigate to={APP_DEFAULT_ROUTE.path} replace />} />
      <Route path="library" element={<Library />} />
      <Route path="settings" element={<Settings />}>
        {APP_NAVIGATION_ITEMS.filter(item => item.id !== 'library' && item.id !== 'settings').map(item =>
          <Route key={item.id} path={item.routeSegment.slice('settings/'.length)} element={routeElements[item.id]} />
        )}
      </Route>
      {Object.entries(APP_ROUTE_ALIASES).map(([from,to])=><Route key={from} path={from.slice(1)} element={<Redirect to={to} />}/>)}
      <Route path="*" element={<Navigate to={APP_DEFAULT_ROUTE.path} replace />} />
    </Route>
  </>
))

export default function App() {
  return <RouterProvider router={router} />
}
