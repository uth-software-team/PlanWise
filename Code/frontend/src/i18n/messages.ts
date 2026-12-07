import i18n from 'i18next'

/** Messages shared by several features, translated when read (never at import time). */
export function networkMessage(): string {
  return i18n.t('common.networkError')
}
