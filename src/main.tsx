import { ConvexProvider } from 'convex/react'
import { StrictMode, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { BattlesPage } from './battles/BattlesPage.tsx'
import { SharedBattle } from './battles/SharedBattle.tsx'
import { DragonStatsAdmin } from './admin/DragonStatsAdmin.tsx'
import { HabitBuilder } from './admin/HabitBuilder.tsx'
import { SynergyRules } from './admin/SynergyRules.tsx'
import { convex } from './convexClient.ts'

// No router installed — these are the only paths besides the Builder (/)
// this app recognizes. /battles is linked from the app's nav; the /admin
// pages aren't.
const ADMIN_ROUTES: Record<string, () => ReactElement> = {
  '/admin/dragon-stats': DragonStatsAdmin,
  '/admin/synergy-rules': SynergyRules,
  '/admin/habit-builder': HabitBuilder,
  '/admin/battle-reports': BattlesPage,
  '/battles': BattlesPage,
}
// /b/<id>: a battle report its owner shared (read-only, no token).
const shareId = window.location.pathname.match(/^\/b\/([A-Za-z0-9_-]+)\/?$/)?.[1]
const Route = shareId ? () => <SharedBattle id={shareId} /> : ADMIN_ROUTES[window.location.pathname]

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      {Route ? <Route /> : <App />}
    </ConvexProvider>
  </StrictMode>,
)
