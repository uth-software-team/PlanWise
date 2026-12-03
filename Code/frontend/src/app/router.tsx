import { Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'

import { AppLayout } from '@/app/layouts/AppLayout'
import { AuthLayout } from '@/app/layouts/AuthLayout'
import {
  AiAssistantPage,
  CheckEmailPage,
  DashboardPage,
  EventsPage,
  ForgotPasswordPage,
  GroupDetailPage,
  GroupEventDetailPage,
  GroupEventsInboxPage,
  GroupsPage,
  InvitationDetailPage,
  InvitationsInboxPage,
  LoginPage,
  NotificationsPage,
  PendingAssignmentsPage,
  RegisterPage,
  ResetPasswordPage,
  RouteFallback,
  SchedulePage,
  SettingsPage,
  TasksPage,
  VerifyEmailPage,
} from '@/app/lazyPages'
import { APP_PAGES, DEFAULT_APP_PATH } from '@/app/nav'
import { NotFoundPage } from '@/routes/NotFoundPage'
import { PlaceholderPage } from '@/routes/PlaceholderPage'
import { ProtectedRoute } from '@/routes/ProtectedRoute'
import { PublicOnlyRoute } from '@/routes/PublicOnlyRoute'

function withSuspense(node: ReactNode): ReactNode {
  return <Suspense fallback={<RouteFallback />}>{node}</Suspense>
}

/** Feature pages that replace a placeholder; paths stay those of APP_PAGES (FE-01 rule). */
const FEATURE_PAGES: Partial<Record<string, ReactNode>> = {
  '/overview': withSuspense(<DashboardPage />),
  '/ai': withSuspense(<AiAssistantPage />),
  '/events': withSuspense(<EventsPage />),
  '/groups': withSuspense(<GroupsPage />),
  '/notifications': withSuspense(<NotificationsPage />),
  '/schedule': withSuspense(<SchedulePage />),
  '/settings': withSuspense(<SettingsPage />),
  '/tasks': withSuspense(<TasksPage />),
}

export const router = createBrowserRouter([
  {
    element: <PublicOnlyRoute />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          { path: '/login', element: withSuspense(<LoginPage />) },
          { path: '/register', element: withSuspense(<RegisterPage />) },
          // UC-05 / BR-14. Signed-in users are sent on like /login (PublicOnlyRoute, TV1 2026-11-30).
          { path: '/forgot-password', element: withSuspense(<ForgotPasswordPage />) },
          { path: '/reset-password', element: withSuspense(<ResetPasswordPage />) },
          // Email verification (TV1 2026-11-30): register → check-email; the emailed link opens /verify-email#token=.
          { path: '/register/check-email', element: withSuspense(<CheckEmailPage />) },
          { path: '/verify-email', element: withSuspense(<VerifyEmailPage />) },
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
          { path: '/groups/inbox', element: withSuspense(<PendingAssignmentsPage />) },
          // WP-2a: group invitations inbox and the detail shared by the recipient and the current LEADER.
          { path: '/groups/invitations', element: withSuspense(<InvitationsInboxPage />) },
          {
            path: '/groups/invitations/:invitationId',
            element: withSuspense(<InvitationDetailPage />),
          },
          { path: '/groups/events', element: withSuspense(<GroupEventsInboxPage />) },
          {
            path: '/groups/events/:eventId',
            element: withSuspense(<GroupEventDetailPage />),
          },
          { path: '/groups/:groupId', element: withSuspense(<GroupDetailPage />) },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
])
