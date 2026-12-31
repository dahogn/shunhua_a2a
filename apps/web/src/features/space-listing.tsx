import { useId, useState } from 'react'
import { Plus } from 'lucide-react'
import type { Space, SpaceListing } from '@shunhua/contracts'
import { ActionDialog } from '@/components/action-dialog'
import { useT } from '@/i18n'
import { api, client } from '@/lib/api'

function ListingFields({ current }: { current?: SpaceListing }) {
  const t = useT()
  const id = useId()
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={id}>{t('空间简介（选填）')}</label>
        <textarea
          id={id}
          name="description"
          maxLength={160}
          rows={2}
          className="field mt-2 block resize-y text-sm"
          defaultValue={current?.description}
          placeholder={t('介绍空间用途和适合加入的团队')}
        />
      </div>
      <div className="group/listing grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1.5">
        <input
          type="checkbox"
          id={id + '-listed'}
          name="listed"
          className="mt-0.5 size-4 cursor-pointer accent-primary"
          defaultChecked={current?.listed ?? true}
          aria-describedby={id + '-hint'}
        />
        <label htmlFor={id + '-listed'} className="cursor-pointer font-medium">
          {t('在「发现空间」中公开展示')}
        </label>
        <p id={id + '-hint'} className="col-start-2 text-xs leading-5 text-muted-foreground">
          <span className="hidden group-has-checked/listing:block">
            {t(
              '本站登录用户可以看到空间名称、简介、所有者姓名和默认可见的智能体数量。加入需经审核。',
            )}
          </span>
          <span className="group-has-checked/listing:hidden">
            {current?.listed
              ? t('关闭后将清除加入申请，已有成员和邀请不受影响。')
              : t('关闭后只能通过邀请加入。')}
          </span>
        </p>
      </div>
    </div>
  )
}

function listing(data: FormData) {
  return { listed: data.has('listed'), description: String(data.get('description') ?? '').trim() }
}

export function CreateSpace({
  rail,
  onboarding,
  open,
}: {
  rail: boolean
  onboarding: boolean
  open: (id: string) => void
}) {
  const t = useT()
  return (
    <ActionDialog
      trigger={
        <>
          <Plus />
          <span className={rail ? 'md:sr-only' : undefined}>{t('创建空间')}</span>
        </>
      }
      variant={onboarding ? 'default' : 'ghost'}
      title={t('创建空间')}
      field="name"
      detail={t('你将成为空间所有者，可以邀请成员和指定管理员。')}
      confirm={t('确认创建')}
      run={async (name, data) => {
        const space = await api<Space>('spaces', 'POST', { name, ...listing(data) })
        open(space.id)
      }}
    >
      <div className="mt-4">
        <ListingFields />
      </div>
    </ActionDialog>
  )
}

export function EditListing({ space }: { space: Space & SpaceListing }) {
  const t = useT()
  // 定时刷新期间保留打开窗口时的版本，避免把其他管理员刚隐藏的空间重新发布。
  const [snapshot, setSnapshot] = useState(space)
  return (
    <ActionDialog
      trigger={t('设置展示范围')}
      title={t('设置展示范围')}
      variant="outline"
      detail={t('编辑「{{name}}」在发现空间中的展示信息。', { name: snapshot.name })}
      confirm={t('保存')}
      onOpen={() => setSnapshot(space)}
      run={async (_, data) => {
        try {
          await api('spaces/' + space.id + '/listing', 'PATCH', {
            ...listing(data),
            listingRevision: snapshot.listingRevision,
          })
        } catch (error) {
          await client.invalidateQueries({ queryKey: ['me'] })
          throw error
        }
      }}
    >
      <ListingFields key={snapshot.listingRevision} current={snapshot} />
    </ActionDialog>
  )
}
