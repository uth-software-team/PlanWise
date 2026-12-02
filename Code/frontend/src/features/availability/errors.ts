import { ApiError } from '@/lib/apiClient'

const FIELD_MESSAGES: Record<string, string> = {
  title: 'Tiêu đề sự kiện không được để trống (tối đa 255 ký tự).',
  note: 'Ghi chú không hợp lệ.',
  recurrenceType: 'Vui lòng chọn kiểu lặp lại hợp lệ.',
  dayOfWeek: 'Vui lòng chọn thứ trong tuần hợp lệ.',
  startTime: 'Giờ bắt đầu không hợp lệ.',
  endTime: 'Giờ kết thúc không hợp lệ.',
  startAt: 'Thời điểm bắt đầu không hợp lệ.',
  endAt: 'Thời điểm kết thúc không hợp lệ.',
  effectiveFrom: 'Ngày bắt đầu hiệu lực không hợp lệ.',
  effectiveUntil: 'Ngày kết thúc hiệu lực không hợp lệ.',
  active: 'Trạng thái kích hoạt không hợp lệ.',
}

export function availabilityErrorMessageOf(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng và thử lại.'
  }
  switch (error.code) {
    case 'INVALID_TIME_RANGE':
      return 'Khoảng thời gian không hợp lệ. Thời điểm kết thúc phải sau thời điểm bắt đầu.'
    case 'INVALID_INPUT':
      return 'Dữ liệu nhập chưa hợp lệ. Vui lòng kiểm tra lại các trường thông tin được đánh dấu.'
    case 'RESOURCE_NOT_FOUND':
      return 'Không tìm thấy mục này hoặc dữ liệu đã bị xóa trước đó.'
    case 'STALE_VERSION':
    case 'DATA_CONFLICT':
      return 'Dữ liệu đã thay đổi ở phiên khác. Vui lòng tải lại danh sách và thử lại.'
    case 'UNAUTHENTICATED':
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
    default:
      return error.status === 409
        ? 'Dữ liệu xung đột với trạng thái hiện tại. Vui lòng tải lại và thử lại.'
        : `Đã có lỗi xảy ra (${error.status}). Vui lòng thử lại.`
  }
}

export function availabilityFieldErrorsOf(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  const result: Record<string, string> = {}
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    result[field] = FIELD_MESSAGES[field] ?? message
  }
  return result
}
