import type { ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'

import { AppLayout } from '@/app/layouts/AppLayout'
import { AuthLayout } from '@/app/layouts/AuthLayout'
import { APP_PAGES, DEFAULT_APP_PATH } from '@/app/nav'
import { AiAssistantPage } from '@/features/ai/components/AiAssistantPage'
import { DashboardPage } from '@/features/dashboard/components/DashboardPage'
import { PendingAssignmentsPage } from '@/features/assignments/components/PendingAssignmentsPage'
import { CheckEmailPage } from '@/features/auth/components/CheckEmailPage'
import { ForgotPasswordPage } from '@/features/auth/components/ForgotPasswordPage'
import { LoginPage } from '@/features/auth/components/LoginPage'
import { RegisterPage } from '@/features/auth/components/RegisterPage'
import { ResetPasswordPage } from '@/features/auth/components/ResetPasswordPage'
import { SettingsPage } from '@/features/auth/components/SettingsPage'
import { VerifyEmailPage } from '@/features/auth/components/VerifyEmailPage'
import { EventsPage } from '@/features/availability/components/EventsPage'
import { GroupDetailPage } from '@/features/groups/components/GroupDetailPage'
import { GroupEventDetailPage } from '@/features/groups/components/GroupEventDetailPage'
import { GroupEventsInboxPage } from '@/features/groups/components/GroupEventsInboxPage'
import { InvitationDetailPage } from '@/features/groups/components/InvitationDetailPage'
import { InvitationsInboxPage } from '@/features/groups/components/InvitationsInboxPage'
import { GroupsPage } from '@/features/groups/components/GroupsPage'
import { SchedulePage } from '@/features/schedule/components/SchedulePage'
import { NotificationsPage } from '@/features/notifications/components/NotificationsPage'
import { TasksPage } from '@/features/tasks/components/TasksPage'
import { NotFoundPage } from '@/routes/NotFoundPage'
import { PlaceholderPage } from '@/routes/PlaceholderPage'
import { ProtectedRoute } from '@/routes/ProtectedRoute'
import { PublicOnlyRoute } from '@/routes/PublicOnlyRoute'

/** Feature pages that replace a placeholder; paths stay those of APP_PAGES (FE-01 rule). */
const FEATURE_PAGES: Partial<Record<string, ReactNode>> = {
  '/overview': <DashboardPage />,
  '/ai': <AiAssistantPage />,
  '/events': <EventsPage />,
  '/groups': <GroupsPage />,
  '/notifications': <NotificationsPage />,
  '/schedule': <SchedulePage />,
  '/settings': <SettingsPage />,
  '/tasks': <TasksPage />,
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
          // UC-05 / BR-14. Signed-in users are sent on like /login (PublicOnlyRoute, TV1 2026-11-30).
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
          { path: '/reset-password', element: <ResetPasswordPage /> },
          // Email verification (TV1 2026-11-30): register → check-email; the emailed link opens /verify-email#token=.
          { path: '/register/check-email', element: <CheckEmailPage /> },
          { path: '/verify-email', element: <VerifyEmailPage /> },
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
                eyebrow="Không gian cá nhân"
                title={item.label}
                description={item.description}
              />
            ),
          })),
          // Detail pages under a menu path; the sidebar keeps the parent item active (findNavItem).
          { path: '/groups/inbox', element: <PendingAssignmentsPage /> },
          // WP-2a: group invitations inbox and the detail shared by the recipient and the current LEADER.
          { path: '/groups/invitations', element: <InvitationsInboxPage /> },
          { path: '/groups/invitations/:invitationId', element: <InvitationDetailPage /> },
          { path: '/groups/events', element: <GroupEventsInboxPage /> },
          { path: '/groups/events/:eventId', element: <GroupEventDetailPage /> },
          { path: '/groups/:groupId', element: <GroupDetailPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
])
