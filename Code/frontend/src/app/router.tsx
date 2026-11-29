import type { ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'

import { AppLayout } from '@/app/layouts/AppLayout'
import { AuthLayout } from '@/app/layouts/AuthLayout'
import { APP_PAGES, DEFAULT_APP_PATH } from '@/app/nav'
import { AiAssistantPage } from '@/features/ai/components/AiAssistantPage'
import { DashboardPage } from '@/features/dashboard/components/DashboardPage'
import { PendingAssignmentsPage } from '@/features/assignments/components/PendingAssignmentsPage'
import { LoginPage } from '@/features/auth/components/LoginPage'
import { RegisterPage } from '@/features/auth/components/RegisterPage'
import { SettingsPage } from '@/features/auth/components/SettingsPage'
import { GroupDetailPage } from '@/features/groups/components/GroupDetailPage'
import { GroupsPage } from '@/features/groups/components/GroupsPage'
import { SchedulePage } from '@/features/schedule/components/SchedulePage'
import { NotFoundPage } from '@/routes/NotFoundPage'
import { PlaceholderPage } from '@/routes/PlaceholderPage'
import { ProtectedRoute } from '@/routes/ProtectedRoute'
import { PublicOnlyRoute } from '@/routes/PublicOnlyRoute'

/** Feature pages that replace a placeholder; paths stay those of APP_PAGES (FE-01 rule). */
const FEATURE_PAGES: Partial<Record<string, ReactNode>> = {
  '/overview': <DashboardPage />,
  '/ai': <AiAssistantPage />,
  '/groups': <GroupsPage />,
  '/schedule': <SchedulePage />,
  '/settings': <SettingsPage />,
}

export const router = createBrowserRouter([
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          {
            path: '/login',
            element: <LoginPage />,
          },
          { path: '/register', element: <RegisterPage /> },
        ],
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <Navigate to={DEFAULT_APP_PATH} replace /> },
          ...APP_PAGES.map((item) => ({
            path: item.path,
            element: FEATURE_PAGES[item.path] ?? (
              <PlaceholderPage
                eyebrow="Kh├┤ng gian c├í nh├ón"
                title={item.label}
                description={item.description}
              />
            ),
          })),
          // Detail pages under a menu path; the sidebar keeps the parent item active (findNavItem).
          { path: '/groups/inbox', element: <PendingAssignmentsPage /> },
          { path: '/groups/:groupId', element: <GroupDetailPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
])
