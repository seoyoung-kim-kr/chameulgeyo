'use client'

import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import clsx from 'clsx'
import { IoReorderThree, IoTrashOutline } from 'react-icons/io5'
import { formatWon } from '@/lib/format'
import { AMOUNT_MAX, BUCKET_MAX_COUNT, BUCKET_NAME_MAX } from '@/lib/validation'

/** id 는 이번 주기에 이미 저장된 통에만 있다 (저장할 때 그 행을 고쳐 구매 기록의 연결을 유지한다) */
export type BucketRow = { key: number; id?: number; name: string; amount: number; kind: 'keep' | 'spend' }

type Props = {
  rows: BucketRow[]
  onChange: (rows: BucketRow[]) => void
}

/**
 * 목적별 예산 목록. 줄 모양·드래그는 고정지출 목록(FixedList)과 같고, 결제수단 자리에 "사기 전에 확인" 스위치가 있다.
 * 켜면 쓰는 돈(살 때 고르는 통), 끄면 두는 돈(판정에서 빼는 통).
 */
export function BucketList({ rows, onChange }: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const update = (key: number, patch: Partial<BucketRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const remove = (key: number) => onChange(rows.filter((r) => r.key !== key))
  const add = () => onChange([...rows, { key: Math.max(-1, ...rows.map((r) => r.key)) + 1, name: '', amount: 0, kind: 'spend' }])
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = rows.findIndex((r) => r.key === active.id)
    const to = rows.findIndex((r) => r.key === over.id)
    if (from >= 0 && to >= 0) onChange(arrayMove(rows, from, to))
  }

  return (
    <>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col divide-y divide-line">
            {rows.map((b) => (
              <Row key={b.key} row={b} onUpdate={(patch) => update(b.key, patch)} onRemove={() => remove(b.key)} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {rows.length < BUCKET_MAX_COUNT && (
        <button type="button" onClick={add} className="h-12 w-full rounded-xl border border-dashed border-line text-sm text-deep active:bg-tint">
          + 예산 추가
        </button>
      )}
    </>
  )
}

function Row({ row: b, onUpdate, onRemove }: { row: BucketRow; onUpdate: (patch: Partial<BucketRow>) => void; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: b.key })
  const label = b.name || '예산'
  const nameInvalid = b.amount > 0 && b.name.trim() === ''
  const spend = b.kind === 'spend'
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx(
        'grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 py-3 first:pt-0',
        isDragging && 'relative z-10 rounded-xl bg-white px-2 shadow-[0_8px_24px_rgba(0,0,0,.12)]',
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`${label} 순서 바꾸기`}
        {...attributes}
        {...listeners}
        className="flex h-8 w-6 cursor-grab touch-none items-center justify-center rounded-lg text-xl text-muted/50 active:cursor-grabbing active:text-muted"
      >
        <IoReorderThree aria-hidden />
      </button>

      <span className={clsx('flex h-8 items-center border-b', nameInvalid ? 'border-red' : 'border-transparent focus-within:border-pink')}>
        <input
          aria-label="예산 이름"
          placeholder="예산 이름"
          autoComplete="off"
          maxLength={BUCKET_NAME_MAX}
          value={b.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          className="w-full min-w-0 bg-transparent text-base font-bold outline-none placeholder:font-normal placeholder:text-muted/50"
        />
      </span>

      <span className="flex h-8 items-center gap-1 border-b border-transparent focus-within:border-pink">
        <input
          aria-label={`${label} 금액`}
          inputMode="numeric"
          autoComplete="off"
          placeholder="0"
          value={b.amount === 0 ? '' : formatWon(b.amount)}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 10)
            onUpdate({ amount: Math.min(Number(digits || '0'), AMOUNT_MAX) })
          }}
          className="w-24 min-w-0 bg-transparent text-right text-base font-bold outline-none placeholder:font-normal placeholder:text-muted/50"
        />
        <span className="text-sm text-muted">원</span>
      </span>

      <button
        type="button"
        aria-label={`${label} 삭제`}
        onClick={onRemove}
        className="mt-1 flex h-7 w-6 items-center justify-center rounded-lg text-base text-muted/60 active:bg-soft active:text-red"
      >
        <IoTrashOutline aria-hidden />
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={spend}
        aria-label={`${label} 사기 전에 확인`}
        onClick={() => onUpdate({ kind: spend ? 'keep' : 'spend' })}
        className="col-span-2 mt-1 flex h-7 w-fit items-center gap-2 text-xs text-muted"
      >
        <span className={clsx('relative h-5 w-9 shrink-0 rounded-full transition-colors motion-reduce:transition-none', spend ? 'bg-pink' : 'bg-line')}>
          <span
            aria-hidden
            className={clsx('absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform motion-reduce:transition-none', spend && 'translate-x-4')}
          />
        </span>
        <span className={spend ? 'font-bold text-deep' : undefined}>사기 전에 확인</span>
      </button>
    </li>
  )
}
