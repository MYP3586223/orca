import { useCallback, useLayoutEffect, useMemo } from 'react'
import {
  useAppStateView,
  useAppViewExternalStore,
  type AppStateView
} from '@/store/retained-views/app-state-view'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import { useShallow } from '@/store/shallow'
import { subscribeBotAttention } from '@/lib/bot-catalog-attention'
import { botRefKey } from '@/lib/bot-hosts'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  readLiveBotHostIds,
  readBotPairedServerAsk,
  readBotItemsNeedingOwner,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { Bot } from '../../../../shared/bot-types'
import { useWindowOwnershipSnapshot } from '@/lib/workspace/ownership/window-ownership-client'
import { movedRoomFeed, readBotRoomStatus, subscribeRoomFeed } from './bot-feed-home-status'
import { readPublishedBotNeedsYou, subscribeBotNeedsYou } from './bot-needs-you-published'
import type { WindowOwnershipSnapshot } from '../../../../shared/window-ownership/window-claims'
import type { BotSidebarSelectionEntry as Entry } from './use-bot-sidebar-selection'

type Room = { group: BotGroup; threadId?: string; members: BotGroup['members'] }
export type FolderReview = { bots: Bot[]; permissions: ReadonlySet<string>; rooms: Room[] }

function folderAttention(
  owners: (Bot | BotGroup)[],
  view: AppStateView,
  ownership: WindowOwnershipSnapshot
) {
  const bots = new Map<string, Bot>()
  const rooms: Room[] = []
  for (const owner of owners) {
    if ('paused' in owner) {
      if (!owner.paused) {
        bots.set(botRefKey(owner), owner)
      }
    } else {
      rooms.push({ group: owner, members: owner.members })
      for (const thread of owner.threads ?? []) {
        rooms.push({ group: owner, threadId: thread.id, members: thread.members })
      }
    }
  }

  const counts = new Map<Bot | Room, number>()
  let total = 0
  let notify: (() => void) | undefined
  let permissions: ReadonlySet<string> = new Set()
  function update(item: Bot | Room, count: number) {
    const before = counts.get(item) ?? 0
    if (before !== count) {
      counts.set(item, count)
      total += count - before
      notify?.()
    }
  }

  function refreshBot(key: string) {
    const bot = bots.get(key)
    if (!bot) {
      return
    }
    const items = readBotItemsNeedingOwner(bot) ?? 0
    const asking = permissions.has(key) || readBotPairedServerAsk(bot)
    // The panel includes items and asks, but can lag behind a new host prompt.
    update(bot, Math.max(readPublishedBotNeedsYou(key) ?? 0, items + Number(asking)))
  }

  function syncPermissions(next: ReadonlySet<string>) {
    const previous = permissions
    permissions = next
    if (!notify) {
      return
    }
    for (const key of previous) {
      if (!next.has(key)) {
        refreshBot(key)
      }
    }
    for (const key of next) {
      if (!previous.has(key)) {
        refreshBot(key)
      }
    }
  }

  function subscribe(listener: () => void) {
    const stops: (() => void)[] = []
    if (bots.size) {
      stops.push(subscribeBotAttention(refreshBot), subscribeBotNeedsYou(refreshBot))
      bots.forEach((_, key) => refreshBot(key))
    }
    for (const room of rooms) {
      const { members } = room
      const feed = movedRoomFeed(room.group, ownership)
      const refresh = () => {
        const status = readBotRoomStatus(feed, members, view.getState().agentStatusByPaneKey)
        update(room, Number(status === 'permission'))
      }
      if (feed) {
        stops.push(subscribeRoomFeed(feed, members, refresh))
      } else {
        for (const { sessionId } of members) {
          stops.push(
            view.getState().agentStatusByPaneKey.subscribe(chatPaneKey(sessionId), refresh)
          )
        }
      }
      refresh()
    }
    notify = listener
    return () => {
      notify = undefined
      stops.forEach((stop) => stop())
    }
  }

  return {
    subscribe,
    read: () => total,
    syncPermissions,
    waiting: (): FolderReview => ({
      bots: Array.from(bots.values()).filter((bot) => counts.get(bot)),
      permissions,
      rooms: rooms.filter((room) => counts.get(room))
    })
  }
}

export function useFolderAttention(members: readonly Entry[], permissions: ReadonlySet<string>) {
  const view = useAppStateView()
  const hosts = useAppViewExternalStore(subscribeToBotChanges, readLiveBotHostIds)
  const live = useMemo(
    () =>
      members
        .map((e) => (e.kind === 'bot' ? e.bot : e.group))
        .filter((owner) => hosts.includes(owner.hostId)),
    [members, hosts]
  )
  const owners = useShallow((items: (Bot | BotGroup)[]) => items)(live)
  const ownership = useWindowOwnershipSnapshot()
  const attention = useMemo(
    () => folderAttention(owners, view, ownership),
    [owners, view, ownership]
  )
  const count = useAppViewExternalStore(attention.subscribe, attention.read)
  useLayoutEffect(() => attention.syncPermissions(permissions), [attention, permissions])
  return { count, waiting: attention.waiting }
}

/** What a folder's bots are doing inside their homes, for the folder row's dot, spinner and bell
 *  badges. All three read the pane keys the agent-status projection lists for each home (the same
 *  source `useBotHomeStatus` reads) and the unread-completion markers keyed by the same pane keys:
 *  `sessions` are live rows in state `working`, `runningBots` are the bots with at least one of
 *  them (one per bot, main chat included), and `doneUnread` are rows in state `done` that still
 *  carry a marker. */
export type FolderRunning = { sessions: number; runningBots: number; doneUnread: number }

type BotHomeGroup = { homeKey: string; memberId: string }

/** The home a member bot runs in; paused bots never run and groups have no home of their own. */
function runningGroups(members: readonly Entry[]): BotHomeGroup[] {
  return members.flatMap((entry) =>
    entry.kind === 'bot' && !entry.bot.paused
      ? [{ homeKey: folderWorkspaceKey(entry.home.id), memberId: entry.id }]
      : []
  )
}

/** Reads the three counts from one store snapshot. The returned reader keeps its last answer for
 *  as long as this `view` and these homes last, and hands back the same object when the counts
 *  have not changed: `useSyncExternalStore` compares snapshots with `Object.is`, so a fresh object
 *  on every call would re-render until React's loop guard trips ("The result of getSnapshot should
 *  be cached to avoid an infinite loop"). */
function folderRunningReader(view: AppStateView, groups: readonly BotHomeGroup[]) {
  let last: FolderRunning | null = null
  return (): FolderRunning => {
    const state = view.getState()
    const statuses = state.agentStatusByPaneKey
    const unreadDone = state.unreadAgentCompletionPanes
    let sessions = 0
    let runningBots = 0
    let doneUnread = 0
    const seen = new Set<string>()
    const workingBots = new Set<string>()
    for (const { homeKey, memberId } of groups) {
      for (const entry of statuses.projection.entries(homeKey, statuses)) {
        if (entry.state === 'working') {
          workingBots.add(memberId)
        }
        if (seen.has(entry.paneKey)) {
          continue
        }
        seen.add(entry.paneKey)
        if (entry.state === 'working') {
          sessions += 1
        } else if (entry.state === 'done' && unreadDone[entry.paneKey]) {
          doneUnread += 1
        }
      }
    }
    runningBots = workingBots.size
    if (
      last &&
      last.sessions === sessions &&
      last.runningBots === runningBots &&
      last.doneUnread === doneUnread
    ) {
      return last
    }
    last = { sessions, runningBots, doneUnread }
    return last
  }
}

export function useFolderRunning(members: readonly Entry[]): FolderRunning {
  const view = useAppStateView()
  const groups = useMemo(() => runningGroups(members), [members])
  const subscribe = useCallback(
    (listener: () => void) => {
      const statuses = view.getState().agentStatusByPaneKey
      const stops = Array.from(new Set(groups.map(({ homeKey }) => homeKey)), (homeKey) =>
        statuses.projection.subscribe(`keys\0${homeKey}`, listener)
      )
      stops.push(statuses.subscribeChanges(listener))
      // Acknowledging a finished session clears its marker without touching any status row, so the
      // bell count also listens to the markers themselves.
      stops.push(subscribeAppStoreKeys(['unreadAgentCompletionPanes'], listener))
      return () => stops.forEach((stop) => stop())
    },
    [view, groups]
  )
  const read = useMemo(() => folderRunningReader(view, groups), [view, groups])
  return useAppViewExternalStore(subscribe, read)
}
