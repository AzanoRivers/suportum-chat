import { memo } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '../i18n'
import { pageCount, pageRange, pageWindow, shouldShowPagination } from '../lib/pagination'

interface PaginationProps {
  /** Pagina actual (1 basada), ya acotada. */
  page: number
  /** Elementos de la lista filtrada (no de la pagina). */
  total: number
  pageSize: number
  onPage: (page: number) => void
}

// Pie de paginacion de las listas en grilla. Solo aparece con mas de una pagina; el tamano de pagina se elige desde el conteo de la barra (PageSizeMenu).
export const Pagination = memo(function Pagination({ page, total, pageSize, onPage }: PaginationProps) {
  const { t } = useI18n()
  if (!shouldShowPagination(total, pageSize)) return null

  const count = pageCount(total, pageSize)
  const range = pageRange(page, total, pageSize)
  const rangeLabel = t('pagination.showing')
    .replace('{from}', String(range.from))
    .replace('{to}', String(range.to))
    .replace('{total}', String(range.total))

  return (
    <nav className="pagination" aria-label={t('pagination.label')}>
      <div className="pagination__pages">
        <button
          type="button"
          className="pagination__btn"
          disabled={page <= 1}
          aria-label={t('pagination.previous')}
          title={t('pagination.previous')}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        {pageWindow(page, count).map((item, index) =>
          item === 'ellipsis' ? (
            <span key={`e${index}`} className="pagination__gap" aria-hidden="true">...</span>
          ) : (
            <button
              key={item}
              type="button"
              className={['pagination__btn', item === page ? 'pagination__btn--active' : ''].filter(Boolean).join(' ')}
              aria-current={item === page ? 'page' : undefined}
              aria-label={t('pagination.page').replace('{n}', String(item))}
              onClick={() => onPage(item)}
            >
              {item}
            </button>
          ),
        )}
        <button
          type="button"
          className="pagination__btn"
          disabled={page >= count}
          aria-label={t('pagination.next')}
          title={t('pagination.next')}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="pagination__meta">
        <span className="pagination__range" aria-live="polite">{rangeLabel}</span>
      </div>
    </nav>
  )
})
