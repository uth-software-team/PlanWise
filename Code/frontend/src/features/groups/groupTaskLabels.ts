import { ApiError } from '@/lib/apiClient'

import type { GroupTaskAssignmentStatus } from './api/groupTasksApi'

export const UNASSIGNED_LABEL = 'Chưa phân công'

const ASSIGNMENT_STATUS_LABEL: Record<GroupTaskAssignmentStatus, string> = {
  PENDING: 'Chờ chấp nhận',
  ACCEPTED: 'Đã chấp nhận',
}

export function assignmentStatusLabel(status: GroupTaskAssignmentStatus): string {
  return ASSIGNMENT_STATUS_LABEL[status] ?? status
}

/** Vietnamese message of a failed group task GET (`list` or `detail`). */
export function groupTaskErrorOf(error: unknown, kind: 'list' | 'detail'): string {
  if (!(error instanceof ApiError)) return 'Không kết nối được máy chủ. Vui lòng thử lại.'
  if (error.code === 'FORBIDDEN' || error.status === 403) {
    return 'Bạn không phải thành viên của nhóm này.'
  }
  if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) {
    return kind === 'detail' ? 'Không tìm thấy công việc này trong nhóm.' : 'Không tìm thấy nhóm.'
  }
  return kind === 'detail'
    ? `Không tải được chi tiết công việc (${error.status}). Vui lòng thử lại.`
    : `Không tải được công việc của nhóm (${error.status}). Vui lòng thử lại.`
}

/** Vietnamese message of a failed group task PUT (`update`). */
export function groupTaskUpdateErrorOf(error: unknown): string {
  if (!(error instanceof ApiError))
    return 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'
  if (error.code === 'STALE_VERSION') {
    return 'Công việc đã được cập nhật ở nơi khác. Hãy tải bản mới nhất để so sánh trước khi lưu lại.'
  }
  if (error.code === 'DATA_CONFLICT') {
    return 'Không thể chỉnh sửa công việc đã hoàn thành hoặc đã hủy.'
  }
  if (error.code === 'FORBIDDEN' || error.status === 403) {
    return 'Chỉ trưởng nhóm hiện tại mới được chỉnh sửa công việc này.'
  }
  if (error.code === 'RESOURCE_NOT_FOUND' || error.status === 404) {
    return 'Không tìm thấy công việc hoặc nhóm này.'
  }
  if (error.code === 'INVALID_INPUT' || error.status === 400) {
    return 'Dữ liệu chưa hợp lệ. Hãy kiểm tra các trường được đánh dấu.'
  }
  return `Không lưu được thay đổi (${error.status}). Vui lòng thử lại.`
}
