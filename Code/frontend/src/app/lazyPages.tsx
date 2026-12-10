import { lazy } from 'react'

import { Skeleton } from '@/components/ui/skeleton'

// Route-level code splitting. Kept apart from router.tsx so that file exports no components (react-refresh rule).

export const AiAssistantPage = lazy(() =>
  import('@/features/ai/components/AiAssistantPage').then((m) => ({ default: m.AiAssistantPage })),
)
export const DashboardPage = lazy(() =>
  import('@/features/dashboard/components/DashboardPage').then((m) => ({
    default: m.DashboardPage,
  })),
)
export const PendingAssignmentsPage = lazy(() =>
  import('@/features/assignments/components/PendingAssignmentsPage').then((m) => ({
    default: m.PendingAssignmentsPage,
  })),
)
export const CheckEmailPage = lazy(() =>
  import('@/features/auth/components/CheckEmailPage').then((m) => ({ default: m.CheckEmailPage })),
)
export const ForgotPasswordPage = lazy(() =>
  import('@/features/auth/components/ForgotPasswordPage').then((m) => ({
    default: m.ForgotPasswordPage,
  })),
)
export const LoginPage = lazy(() =>
  import('@/features/auth/components/LoginPage').then((m) => ({ default: m.LoginPage })),
)
export const RegisterPage = lazy(() =>
  import('@/features/auth/components/RegisterPage').then((m) => ({ default: m.RegisterPage })),
)
export const ResetPasswordPage = lazy(() =>
  import('@/features/auth/components/ResetPasswordPage').then((m) => ({
    default: m.ResetPasswordPage,
  })),
)
export const SettingsPage = lazy(() =>
  import('@/features/auth/components/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
export const VerifyEmailPage = lazy(() =>
  import('@/features/auth/components/VerifyEmailPage').then((m) => ({
    default: m.VerifyEmailPage,
  })),
)
export const GroupDetailPage = lazy(() =>
  import('@/features/groups/components/GroupDetailPage').then((m) => ({
    default: m.GroupDetailPage,
  })),
)
export const InvitationDetailPage = lazy(() =>
  import('@/features/groups/components/InvitationDetailPage').then((m) => ({
    default: m.InvitationDetailPage,
  })),
)
export const InvitationsInboxPage = lazy(() =>
  import('@/features/groups/components/InvitationsInboxPage').then((m) => ({
    default: m.InvitationsInboxPage,
  })),
)
export const GroupsPage = lazy(() =>
  import('@/features/groups/components/GroupsPage').then((m) => ({ default: m.GroupsPage })),
)
export const SchedulePage = lazy(() =>
  import('@/features/schedule/components/SchedulePage').then((m) => ({ default: m.SchedulePage })),
)
export const NotificationsPage = lazy(() =>
  import('@/features/notifications/components/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
)
export const TasksPage = lazy(() =>
  import('@/features/tasks/components/TasksPage').then((m) => ({ default: m.TasksPage })),
)

/** Skeleton shown while a route chunk loads. */
export function RouteFallback() {
  return (
    <div role="status" aria-live="polite" className="mx-auto w-full max-w-6xl space-y-6 py-4">
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-5 w-80" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    </div>
  )
}
export const EventsPage = lazy(() =>
  import('@/features/availability/components/EventsPage').then((m) => ({ default: m.EventsPage })),
)
export const GroupEventsInboxPage = lazy(() =>
  import('@/features/groups/components/GroupEventsInboxPage').then((m) => ({
    default: m.GroupEventsInboxPage,
  })),
)
export const GroupEventDetailPage = lazy(() =>
  import('@/features/groups/components/GroupEventDetailPage').then((m) => ({
    default: m.GroupEventDetailPage,
  })),
)
