import { useContext, type PointerEventHandler, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Ellipsis, Palette, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  ContextMenuItem,
  ContextMenuSeparator
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useFolderAttention, useFolderRunning, type FolderReview } from './bot-folder-attention'
import { AgentQuestionIcon } from '@/components/agent/status/AgentQuestionIcon'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { FilledBellIcon } from '@/components/sidebar/workspace-card/identity/worktree-card-glyphs'
import { saveFolders, toggleBotFolder } from './bot-folder-storage'
import { rowMembers } from './folder-filter-state'
import { reorderFolder, type FolderRow } from './bot-sidebar-folders'
import { cn } from '@/lib/class-names'
import { isSecondaryAppWindow } from '@/lib/workspace/ownership/window-ownership-client'
import { useWindowOwnershipIndex } from '@/lib/workspace/ownership/window-ownership-index'
import { poppedOutBotEntryKeys } from './bot-sidebar-entry-keys'
import { FolderMenuContext, FolderGlyph, folderTint } from './BotFolderMenu'
import { BOT_ROW_END_CLASS_NAME, BotRowText } from './BotRowText'
import { BOT_SIDEBAR_ROW_CLASS_NAME } from './BotSidebarRow'
import type { BotSidebarSelectionEntry as Entry } from './use-bot-sidebar-selection'

function FolderActions({ row, context = false }: { row: FolderRow<Entry>; context?: boolean }) {
  const t = useTranslate()
  const menu = useContext(FolderMenuContext)
  if (!menu) {
    return null
  }
  const { folder } = row
  const { rootIds, manualOrder, edit } = menu
  const index = rootIds.indexOf(row.id)
  const shift = (step: number) => {
    const target = rootIds[index + step]
    if (target) {
      void saveFolders((l) => reorderFolder(l, row.id, target, step > 0, manualOrder))
    }
  }
  const Item = context ? ContextMenuItem : DropdownMenuItem
  const Separator = context ? ContextMenuSeparator : DropdownMenuSeparator
  return (
    <>
      <Item onSelect={() => edit({ kind: 'add', folder })}>
        <Plus />
        {t('bots.folders.add', 'Add bots or group chats')}
      </Item>
      <Item onSelect={() => edit({ kind: 'icon', folder })}>
        <Palette />
        {t('bots.folders.icon', 'Change icon')}
      </Item>
      <Item onSelect={() => edit({ kind: 'rename', folder })}>
        <Pencil />
        {t('bots.folders.rename', 'Rename folder')}
      </Item>
      <Separator />
      <Item disabled={index <= 0} onSelect={() => shift(-1)}>
        <ArrowUp />
        {t('bots.folders.up', 'Move up')}
      </Item>
      <Item disabled={index === rootIds.length - 1} onSelect={() => shift(1)}>
        <ArrowDown />
        {t('bots.folders.down', 'Move down')}
      </Item>
      {/* It would also break up the members this window does not show. */}
      {!isSecondaryAppWindow() && (
        <>
          <Separator />
          <Item variant="destructive" onSelect={() => edit({ kind: 'delete', folder })}>
            <Trash2 />
            {t('bots.folders.delete', 'Delete folder')}
          </Item>
        </>
      )}
    </>
  )
}

/** Counts above nine read as `9+`; the aria-label and title still carry the real number. */
function clampCount(count: number): string {
  return count > 9 ? '9+' : String(count)
}

/** A row outside the section (tests, fixtures) has no filter state to toggle. */
const noop = (): void => {}

const FOLDER_BADGE_CLASS =
  'ml-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50'

function FolderSize({ members }: { members: readonly Entry[] }) {
  const count = members.length
  const t = useTranslate()
  return (
    <span className="truncate">
      {members.some((entry) => entry.kind === 'group')
        ? t('bots.folders.items', '{{count}} items', { count, defaultValue_one: '{{count}} item' })
        : t('bots.folders.size', '{{count}} bots', { count, defaultValue_one: '{{count}} bot' })}
    </span>
  )
}

/** One badge: the app's glyph for a state, its count, and what a click does. */
type FolderBadge = {
  key: string
  count: number
  label: string
  tone: string
  glyph: ReactNode
  pressed?: boolean
  onClick: () => void
}

/** A folder's second line: its size, then four badges — needs you (opens the review), working
 *  bots (the global running filter), working sessions (this folder's running filter), and unread
 *  finished sessions (opens the first, then the next on each click). Dot and spinner both count
 *  from the agent-status projection: bots with a working session (one per bot), and working
 *  sessions (one per pane key). */
function FolderBadges({
  needsYou,
  waiting,
  runningBots,
  runningSessions,
  doneUnread,
  globalPressed,
  folderPressed,
  onReview,
  onToggleGlobal,
  onToggleFolder,
  onJumpDone
}: {
  needsYou: number
  waiting: () => FolderReview
  runningBots: number
  runningSessions: number
  doneUnread: number
  globalPressed: boolean
  folderPressed: boolean
  onReview: (review: FolderReview) => void
  onToggleGlobal: () => void
  onToggleFolder: () => void
  onJumpDone: () => void
}) {
  const t = useTranslate()
  const badges: FolderBadge[] = []
  if (needsYou > 0) {
    badges.push({
      key: 'needs',
      count: needsYou,
      label:
        needsYou === 1
          ? t('bots.folders.one', '1 needs you')
          : t('bots.folders.many', '{{count}} need you', { count: needsYou }),
      tone: 'text-agent-question-text tabular-nums',
      glyph: <AgentQuestionIcon className="size-3 shrink-0" />,
      onClick: () => onReview(waiting())
    })
  }
  if (runningBots > 0) {
    badges.push({
      key: 'running-bots',
      count: runningBots,
      label: t('bots.folders.running', '{{count}} bots running', {
        count: runningBots,
        defaultValue_one: '1 bot running'
      }),
      tone: 'text-agent-working-text tabular-nums',
      glyph: (
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full bg-agent-working',
            !globalPressed && 'animate-pulse'
          )}
        />
      ),
      pressed: globalPressed,
      onClick: onToggleGlobal
    })
  }
  if (runningSessions > 0) {
    badges.push({
      key: 'running-sessions',
      count: runningSessions,
      label: t('bots.folders.sessions', '{{count}} running sessions', {
        count: runningSessions,
        defaultValue_one: '1 running session'
      }),
      tone: 'text-agent-working-text tabular-nums',
      glyph: <AgentWorkingSpinner size={8} />,
      pressed: folderPressed,
      onClick: onToggleFolder
    })
  }
  if (doneUnread > 0) {
    badges.push({
      key: 'done-unread',
      count: doneUnread,
      label: t('bots.folders.doneUnread', '{{count}} unread finished', {
        count: doneUnread,
        defaultValue_one: '1 unread finished'
      }),
      tone: 'text-unread-bell tabular-nums',
      glyph: <FilledBellIcon className="size-3 shrink-0 text-unread-bell" />,
      onClick: onJumpDone
    })
  }
  return (
    <>
      {badges.map(({ key, count, label, tone, glyph, pressed, onClick }) => (
        <button
          key={key}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={pressed}
          data-bot-badge={key}
          className={cn(FOLDER_BADGE_CLASS, pressed && 'ring-2 ring-ring/60')}
          onClick={(event) => {
            event.stopPropagation()
            onClick()
          }}
        >
          {glyph}
          <span className={cn('font-medium', tone)}>{clampCount(count)}</span>
        </button>
      ))}
    </>
  )
}

export function BotFolderRow({
  row,
  permissions,
  onReview,
  onPointerDown,
  dragging,
  filtered,
  showFilterHint = true,
  globalPressed = false,
  folderPressed = false,
  onToggleGlobal = noop,
  onToggleFolder = noop,
  onJumpDone = noop
}: {
  row: FolderRow<Entry>
  permissions: ReadonlySet<string>
  onReview: (review: FolderReview) => void
  onPointerDown?: PointerEventHandler<HTMLElement>
  dragging: boolean
  filtered: boolean
  showFilterHint?: boolean
  /** G is on: every folder's dot badge shows pressed. */
  globalPressed?: boolean
  /** F(this folder) is on: this folder's spinner badge shows pressed. */
  folderPressed?: boolean
  /** Optional so render-only callers (tests, fixtures) need no filter state; absent means no-op. */
  onToggleGlobal?: () => void
  onToggleFolder?: () => void
  onJumpDone?: () => void
}) {
  const t = useTranslate()
  const menu = useContext(FolderMenuContext)
  const { folder } = row
  // A filtered row keeps its full members in `all`: size and badge counts never shrink.
  const members = rowMembers(row)
  const elsewhere = poppedOutBotEntryKeys(members, useWindowOwnershipIndex())
  const unread = folder.folded && members.some((e) => e.home.isUnread)
  const { count: needsYou, waiting } = useFolderAttention(members, permissions)
  const { sessions: runningSessions, runningBots, doneUnread } = useFolderRunning(members)
  return (
    <div data-bot-folder={folder.id} className={cn('rounded-lg', dragging && 'opacity-50')}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {/* A bot row's frame and two lines, so folders and bots share one height and left edge. */}
          <div
            className={cn(
              BOT_SIDEBAR_ROW_CLASS_NAME,
              BOT_ROW_END_CLASS_NAME.card,
              'worktree-sidebar-card-hover'
            )}
            data-bot-folder-header=""
            data-project-group-header-drag-handle={onPointerDown ? '' : undefined}
            onPointerDown={onPointerDown}
            onClick={() => toggleBotFolder(folder)}
          >
            <span
              className={cn(
                'mr-2 flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md',
                !(typeof folder.icon !== 'string' && folder.icon.type === 'image') &&
                  'bg-foreground/[0.06]'
              )}
              style={typeof folder.icon === 'string' ? folderTint(folder.color) : undefined}
            >
              <FolderGlyph
                folder={folder}
                className={
                  typeof folder.icon === 'string'
                    ? undefined
                    : folder.icon.type === 'emoji'
                      ? 'size-5 text-lg'
                      : 'size-8 text-sm'
                }
              />
            </span>
            <BotRowText
              fold={{ open: !folder.folded }}
              secondLine={
                <>
                  {elsewhere.size > 0 && (
                    // Only the floating copy of a drag shows this: what will really move.
                    <div className="hidden min-w-0 text-xs leading-4 text-muted-foreground in-data-[worktree-sidebar-drag-preview]:flex">
                      <FolderSize members={members.filter(({ id }) => !elsewhere.has(id))} />
                    </div>
                  )}
                  <div
                    className={cn(
                      'flex min-w-0 items-center text-xs leading-4 text-muted-foreground',
                      elsewhere.size > 0 && 'in-data-[worktree-sidebar-drag-preview]:hidden'
                    )}
                  >
                    <FolderSize members={members} />
                    <FolderBadges
                      needsYou={needsYou}
                      waiting={waiting}
                      runningBots={runningBots}
                      runningSessions={runningSessions}
                      doneUnread={doneUnread}
                      globalPressed={globalPressed}
                      folderPressed={folderPressed}
                      onReview={onReview}
                      onToggleGlobal={onToggleGlobal}
                      onToggleFolder={onToggleFolder}
                      onJumpDone={onJumpDone}
                    />
                  </div>
                </>
              }
              menu={
                // Menu clicks bubble here through the portal; they must not fold the folder.
                <div
                  onClick={(event) => event.stopPropagation()}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label={t('bots.folders.options', 'Options for {{name}}', {
                          name: folder.name
                        })}
                      >
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <FolderActions row={row} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              }
            >
              <button
                type="button"
                className={cn(
                  // Pointer events fall to the row, so a drag can start on the name.
                  'pointer-events-none min-w-0 truncate rounded-sm text-left text-[13px] leading-5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  // A read bot's grey, and an unread or needs-you folder's weight.
                  unread || needsYou > 0
                    ? 'font-semibold text-foreground'
                    : 'font-normal text-foreground/80'
                )}
                aria-expanded={!folder.folded}
              >
                {folder.name}
                {unread && <span className="sr-only">{t('bots.chats.unread', 'Unread')}</span>}
              </button>
            </BotRowText>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <FolderActions row={row} context />
        </ContextMenuContent>
      </ContextMenu>
      {!folder.folded && !members.length && (!filtered || showFilterHint) && (
        <div className="pl-3">
          {filtered ? (
            <p className="px-2.5 py-1 text-xs text-muted-foreground">
              {t('bots.options.noneMatch', 'No bots match these filters.')}
            </p>
          ) : (
            <Button
              variant="ghost-muted"
              size="menu"
              className="w-full justify-start text-left"
              onClick={() => menu?.edit({ kind: 'add', folder })}
            >
              <Plus className="size-3.5" />
              {t('bots.folders.add', 'Add bots or group chats')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
