import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useBlocker, useNavigate, useParams } from 'react-router-dom'
import {
  Activity,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Flame,
  MapPin,
  Plus,
  X,
  Link2,
  Check,
  Play,
  LogOut,
  Trash2,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Minus,
  Target,
  Brain,
  ArrowLeftRight,
  LayoutTemplate,
  GripVertical,
} from 'lucide-react'
import { useUndoSwap } from '@/features/strength/useCheckin'
import { flagsLabel } from '@/lib/checkin'
import { lastActivity, recoveryPingAt } from '@/lib/recovery'
import { scheduleRecoveryCheck } from '@/lib/reminders'
import { PageHeader } from '@/components/layout/PageHeader'
import { NewChatButton, TrainerChat, type CoachCardRef } from '@/components/TrainerChat'
import { workoutThread } from '@/features/trainer/useTrainerChat'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import {
  useWorkout,
  useAddSet,
  useUpdateSet,
  useDeleteSet,
  useUpdateExercise,
  useUpdateSupersetTiming,
  useDeleteExercise,
  useLastExerciseNote,
  useUpdateWorkout,
  useRestoreWorkout,
  useDeleteWorkout,
  useExerciseBests,
  useReorderExercises,
  type WorkoutSnapshot,
} from '@/features/strength/useStrength'
import { useRegisterRestTimer } from '@/components/strength/RestTimerProvider'
import {
  useSessionPlans,
  useStrengthGoalMap,
  type SessionPlan,
} from '@/features/strength/useStrengthGoals'
import {
  useRoutine,
  useCreateRoutineFromWorkout,
  useUpdateRoutineFromWorkout,
} from '@/features/strength/useRoutines'
import { SaveTemplateSheet } from '@/components/strength/SaveTemplateSheet'
import {
  DEFAULT_REST_SECONDS,
  diffTemplate,
  liftsFromWorkout,
} from '@/lib/templateDiff'
import { WarmupChecklist } from '@/components/strength/WarmupChecklist'
import { isWarmupKey, warmupDrillKey } from '@/lib/warmup'
import { useEffortScale } from '@/features/profile/useProfile'
import {
  effortName,
  effortOptionValue,
  effortOptions,
  effortText,
  type EffortScale,
} from '@/lib/effort'
import { FuelFeedbackPrompt } from '@/components/PreWorkoutFuel'
import { useExerciseEntries } from '@/features/exercise/useExercise'
import { useCustomActivities } from '@/features/exercise/useCustomActivities'
import {
  cardioActivityKey,
  cardioTargetChips,
  entryMatchesCardio,
  findCardioActivity,
  isCardioKey,
  isRecorderActivity,
} from '@/lib/cardio'
import { zoneColor } from '@/data/zones'
import { estimated1RM, warmupRamp } from '@/lib/calc'
import {
  NEXT_SET_RULES,
  PROGRESSION_LABEL,
  nextSetTarget,
  suggestNextSet,
  type NextSetSuggestion,
  type Suggestion,
} from '@/lib/progression'
import { EXERCISES, isHoldKind } from '@/data/exercises'
import {
  PAIN_SITES,
  formatPain,
  injuriesWarningFor,
  injuryDay,
  injuryLabel,
  isPaired,
  painLabel,
} from '@/lib/rehab'
import { useRehab } from '@/features/rehab/useRehab'
import { useCustomExercises } from '@/features/strength/useCustomExercises'
import { dateLabel, timeLabel, todayISO } from '@/lib/date'
import { cn } from '@/lib/utils'
import { reorderMoves } from '@/lib/reorder'
import type {
  RoutineExercise,
  StrengthGoal,
  WorkoutExercise,
  WorkoutSet,
} from '@/lib/database.types'

// A personal-record hit, surfaced as a celebration banner. `value` is the new
// best, `prev` the old one it beat. `weight` (heaviest set) and `volume`
// (biggest single set's reps × weight, with `detail` = "weight × reps") fire
// per SET as it's logged; `session` (biggest total tonnage) fires on Done.
type PRHit = {
  id: number
  metric: 'weight' | 'volume' | 'session'
  name: string
  value: number
  prev: number
  detail?: string
}

// Stable signature of the workout's logged content (exercises + sets), used to
// tell whether anything was actually edited while viewing. Ordering is stable
// (exercises by position, sets by set_number), so plain array order is fine.
const serializeWorkout = (ex: WorkoutExercise[], st: WorkoutSet[]) =>
  JSON.stringify({
    ex: ex.map((e) => ({
      id: e.id,
      position: e.position,
      notes: e.notes,
      superset_group: e.superset_group,
      started_at: e.started_at,
      ended_at: e.ended_at,
    })),
    st: st.map((s) => ({
      id: s.id,
      we: s.workout_exercise_id,
      set_number: s.set_number,
      reps: s.reps,
      weight_lb: s.weight_lb,
      duration_sec: s.duration_sec,
      distance: s.distance,
      effort: s.effort,
      is_warmup: s.is_warmup,
    })),
  })

// Whether a set carries any logged value — weight / reps, or a cardio-style
// duration / distance. Empty set boxes read as null.
const setHasData = (s: WorkoutSet) =>
  s.reps != null ||
  s.weight_lb != null ||
  s.duration_sec != null ||
  s.distance != null

// True when a workout has anything worth keeping this session: a set with data,
// or a typed exercise note. An untouched empty/template workout has neither.
const hasLoggedContent = (ex: WorkoutExercise[], st: WorkoutSet[]) =>
  st.some(setHasData) || ex.some((e) => (e.notes ?? '').trim() !== '')

export function WorkoutPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const [showCompleted, setShowCompleted] = useState(false)
  // Mid-workout trainer chat. Rendered as an overlay rather than a route so the
  // workout underneath stays mounted — asking a question between sets must not
  // cost you your scroll position or a half-typed set.
  const [askOpen, setAskOpen] = useState(false)
  // A coach card's "Ask why" opens the chat with its question typed in (not
  // sent — nothing is spent until you tap send); the header button opens it blank.
  const [askDraft, setAskDraft] = useState<string>()
  // ...and hands the trainer what that card said and why, in its data snapshot
  // (a one-line tag on the question shows it went), so it explains the coach's
  // rule instead of guessing.
  const [askCard, setAskCard] = useState<CoachCardRef>()
  const openAsk = useCallback((draft?: string, card?: CoachCardRef) => {
    setAskDraft(draft)
    setAskCard(card)
    setAskOpen(true)
  }, [])
  const updateWorkout = useUpdateWorkout()
  const { data } = useWorkout(id)
  const workout = data?.workout
  const exercises = data?.exercises ?? []
  const sets = data?.sets ?? []

  // Arm "how's your body?" for 24 h after the workout's latest logged set or
  // Done tap, kept within 9:00–21:00. Each new set re-arms it later (one slot,
  // so the latest wins); once the recovery is answered it stays quiet. Opening
  // an old workout doesn't touch it — only activity in the last few hours does.
  const endedAt = lastActivity([
    ...exercises.map((e) => e.ended_at),
    ...sets.filter((s) => s.reps != null || s.weight_lb != null).map((s) => s.created_at),
  ])?.getTime()
  const answered = !!workout?.checkin?.after
  useEffect(() => {
    if (!workout || endedAt == null || answered) return
    if (Date.now() - endedAt > 6 * 3600_000) return
    void scheduleRecoveryCheck(
      workout.id,
      workout.name || 'your workout',
      recoveryPingAt(new Date(endedAt)),
    )
  }, [workout?.id, workout?.name, endedAt, answered]) // eslint-disable-line react-hooks/exhaustive-deps

  // Cardio items programmed on the source template. They never become workout
  // exercises — they render as a checklist here, and logging one writes a
  // normal cardio entry (calories/eat-back/trends all unchanged).
  const { data: routineData } = useRoutine(
    workout?.source_routine_id ?? undefined,
  )
  const cardioItems = (routineData?.exercises ?? []).filter((e) =>
    isCardioKey(e.exercise_key),
  )
  // The template's warm-up drills: a tick-off list, never workout exercises.
  const warmupDrills = (routineData?.exercises ?? [])
    .filter((e) => isWarmupKey(e.exercise_key))
    .map((e) => warmupDrillKey(e.exercise_key))
  // Today's plan + last session's warnings for the lifts in this workout,
  // computed from PRIOR sessions only (one batched query, not one per card).
  const liftKeys = useMemo(
    () => [...new Set(exercises.map((e) => e.exercise_key))],
    [exercises],
  )
  const { data: plans } = useSessionPlans(workout?.id, liftKeys)

  // The template's rep targets, for the next-set coach on lifts with no
  // strength goal to take a rep range from.
  const routineTargets = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of routineData?.exercises ?? [])
      if (!isCardioKey(e.exercise_key) && e.target_reps != null)
        m.set(e.exercise_key, e.target_reps)
    return m
  }, [routineData])

  // "Save changes to <template>?" on Done: this workout's lifts as template
  // rows, diffed against the source template (its warm-up and cardio rows
  // don't take part — they never become workout exercises).
  const workoutLifts = useMemo(
    () => liftsFromWorkout(exercises, sets),
    [exercises, sets],
  )
  const sourceRoutine = routineData?.routine ?? null
  const templateDiff = useMemo(
    () =>
      sourceRoutine
        ? diffTemplate(
            routineData?.exercises ?? [],
            workoutLifts,
            sourceRoutine.rest_seconds ?? DEFAULT_REST_SECONDS,
            workout?.rest_seconds ?? DEFAULT_REST_SECONDS,
          )
        : null,
    [sourceRoutine, routineData, workoutLifts, workout?.rest_seconds],
  )
  // 'update' = the Done sheet for a drifted template workout; 'new' = the
  // "Save as template" button on an ad-hoc workout.
  const [tplSheet, setTplSheet] = useState<'update' | 'new' | null>(null)
  const updateTemplate = useUpdateRoutineFromWorkout()
  const createTemplate = useCreateRoutineFromWorkout()

  // PR celebration queue: exercise cards report hits up here; we show one banner
  // at a time and auto-dismiss it after a few seconds (tap dismisses early).
  const [prs, setPrs] = useState<PRHit[]>([])
  const prIdRef = useRef(0)
  const onPR = useCallback((hit: Omit<PRHit, 'id'>) => {
    setPrs((q) => [...q, { ...hit, id: ++prIdRef.current }])
  }, [])
  const currentPR = prs[0]
  // Each banner gets its own ~3.5s; queueing more behind it doesn't reset the
  // visible one's timer (keyed on the front banner's id, not the whole queue).
  useEffect(() => {
    if (!currentPR) return
    const t = setTimeout(() => setPrs((q) => q.slice(1)), 3500)
    return () => clearTimeout(t)
  }, [currentPR?.id])

  // Register this workout's rest duration with the global timer so the running
  // countdown persists across navigation (the bar is rendered at the app root).
  const workoutId = workout?.id
  const mutate = updateWorkout.mutate
  const onChangeRest = useCallback(
    (sec: number) => {
      if (workoutId) mutate({ id: workoutId, rest_seconds: sec })
    },
    [workoutId, mutate],
  )
  useRegisterRestTimer(
    workout ? (workout.rest_seconds ?? 90) : undefined,
    onChangeRest,
  )

  // Snapshot the workout's content on first load: the signature tells whether
  // anything was edited this visit (an untouched workout skips the exit prompt),
  // and the full snapshot lets "Discard changes" revert this session's edits.
  const loadedRef = useRef(false)
  // Was the workout blank the moment it opened? Gates the auto-discard so we
  // never silently delete a previously-saved workout that gets cleared out.
  const openedBlankRef = useRef(false)
  const [original, setOriginal] = useState<string | null>(null)
  const snapshotRef = useRef<WorkoutSnapshot | null>(null)
  const signature = useMemo(() => serializeWorkout(exercises, sets), [exercises, sets])
  useEffect(() => {
    if (loadedRef.current || !data?.workout) return
    loadedRef.current = true
    setOriginal(signature)
    openedBlankRef.current = !hasLoggedContent(data.exercises, data.sets)
    snapshotRef.current = {
      exercises: data.exercises,
      sets: data.sets,
      rest_seconds: data.workout.rest_seconds,
    }
  }, [data, signature])
  const dirty = original != null && signature !== original
  // "Blank" = an in-progress workout with nothing logged this session. When it
  // also opened blank, leaving discards it instead of saving an empty workout —
  // covers an empty start, a blank added exercise, or a template whose sets were
  // never filled in.
  const isBlank =
    !!workout && !workout.completed && !hasLoggedContent(exercises, sets)
  const discardBlank = isBlank && openedBlankRef.current

  // Pressing back (arrow or Android system gesture) on a changed, in-progress
  // workout asks how to leave: "Save & exit" keeps the live-saved edits (resume
  // later); "Discard changes" reverts this session's edits. The workout itself
  // is never deleted here — that's long-press on the list. The prompt is skipped
  // when the workout is done or nothing changed this visit. Navigations deeper
  // in (add exercise, an exercise's stats) pass through; leavingRef lets Done /
  // Save / Discard exit cleanly.
  const restore = useRestoreWorkout()
  const del = useDeleteWorkout()
  const leavingRef = useRef(false)
  const blocker = useBlocker(({ nextLocation }) => {
    if (leavingRef.current || workout?.completed) return false
    const p = nextLocation.pathname
    const internal =
      p.startsWith(`/workout/${id}`) || p.startsWith('/lift/exercise/')
    if (internal) return false
    return dirty || discardBlank
  })
  // Leaving a blank session (see discardBlank): delete the row so it never lands
  // in history, then continue — no exit sheet. Best-effort; leave even if the
  // delete fails so the user isn't trapped on the page.
  useEffect(() => {
    if (blocker.state !== 'blocked' || !discardBlank || leavingRef.current) return
    leavingRef.current = true
    ;(async () => {
      try {
        await del.mutateAsync(id!)
      } catch {
        /* ignore — proceed regardless */
      }
      blocker.proceed?.()
    })()
  }, [blocker.state, discardBlank])
  // The exit sheet is only for a workout with real content; a blank session is
  // handled silently by the effect above.
  const showExit = blocker.state === 'blocked' && !discardBlank
  // Leave, keeping everything logged this session (already saved live).
  const saveExit = () => {
    leavingRef.current = true
    blocker.proceed?.()
  }
  // Revert this session's edits to the on-open snapshot, then leave. On failure
  // (e.g. offline) stay put so the user isn't misled into thinking it worked.
  const discardChanges = async () => {
    const snap = snapshotRef.current
    if (snap && data) {
      try {
        await restore.mutateAsync({
          workoutId: id!,
          snapshot: snap,
          current: { exercises: data.exercises, sets: data.sets },
        })
      } catch {
        alert('Could not discard changes — check your connection and try again.')
        return
      }
    }
    leavingRef.current = true
    blocker.proceed?.()
  }
  // Save the workout as done, then leave. leavingRef guarantees we exit even
  // before the cache reflects completed=true (so the blocker can't re-fire).
  const completeAndLeave = async () => {
    leavingRef.current = true
    if (workoutId && !workout?.completed)
      await updateWorkout.mutateAsync({ id: workoutId, completed: true })
    nav('/strength')
  }
  const finish = async () => {
    // Nothing logged → discard rather than save a completed empty workout.
    if (discardBlank) {
      leavingRef.current = true
      try {
        await del.mutateAsync(id!)
      } catch {
        /* ignore — leave regardless */
      }
      nav('/strength')
      return
    }
    // A template workout that drifted from its template asks once before it
    // closes: update the template, save a new one, or just finish.
    if (!workout?.completed && sourceRoutine && templateDiff?.changed) {
      setTplSheet('update')
      return
    }
    await completeAndLeave()
  }
  const workoutRest = workout?.rest_seconds ?? DEFAULT_REST_SECONDS
  const updateTemplateAndFinish = async () => {
    if (!sourceRoutine) return
    try {
      await updateTemplate.mutateAsync({
        routineId: sourceRoutine.id,
        name: sourceRoutine.name,
        lifts: workoutLifts,
        rest_seconds: workoutRest,
      })
    } catch {
      alert('Could not update the template — check your connection and try again.')
      return
    }
    setTplSheet(null)
    await completeAndLeave()
  }
  const saveNewTemplate = async (name: string) => {
    const fromDone = tplSheet === 'update'
    try {
      const r = await createTemplate.mutateAsync({
        name,
        lifts: workoutLifts,
        rest_seconds: workoutRest,
      })
      // An ad-hoc workout now belongs to its new template. A template workout
      // keeps pointing at the one it was started from — the program rotation
      // counts it as that day.
      if (workoutId && !workout?.source_routine_id)
        await updateWorkout.mutateAsync({ id: workoutId, source_routine_id: r.id })
    } catch {
      alert('Could not save the template — check your connection and try again.')
      return
    }
    setTplSheet(null)
    if (fromDone) await completeAndLeave()
  }
  const blocks: { group: number | null; exercises: WorkoutExercise[] }[] = []
  const seen = new Set<number>()
  for (const ex of exercises) {
    if (ex.superset_group == null) {
      blocks.push({ group: null, exercises: [ex] })
    } else if (!seen.has(ex.superset_group)) {
      seen.add(ex.superset_group)
      blocks.push({
        group: ex.superset_group,
        exercises: exercises.filter((e) => e.superset_group === ex.superset_group),
      })
    }
  }
  const setsFor = (weId: string) =>
    sets.filter((s) => s.workout_exercise_id === weId)

  // A block (standalone exercise or a superset group) drops into "Completed"
  // once every exercise in it is marked done (ended_at set). Supersets move as
  // a unit — the whole block waits until all its exercises are done.
  const blockDone = (b: { exercises: WorkoutExercise[] }) =>
    b.exercises.every((e) => e.ended_at != null)
  const activeBlocks = blocks.filter((b) => !blockDone(b))
  const completedBlocks = blocks.filter(blockDone)

  // --- Hold-to-drag reorder (same mechanics as RoutineEditPage) --------------
  // Hold an exercise's header (or a superset's label) ~450 ms to pick up its
  // block; a superset moves as one unit. Only the active list is draggable —
  // finished blocks sit in "Completed" and keep their slots. Cards move by
  // transform mid-drag; the new order is written once, on release.
  const reorder = useReorderExercises()
  const blockKey = (b: { group: number | null; exercises: WorkoutExercise[] }) =>
    b.group != null && b.exercises.length > 1 ? `sg-${b.group}` : b.exercises[0].id
  const listRef = useRef<HTMLDivElement>(null)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const dragKeyRef = useRef<string | null>(null)
  const pressRef = useRef<{ x: number; y: number } | null>(null)
  const holdRef = useRef<number | null>(null)
  // Block layout captured at pickup, in page coords so mid-drag scrolling is OK.
  const dragRef = useRef<{
    els: HTMLElement[]
    keys: string[]
    tops: number[]
    centers: number[]
    heights: number[]
    d: number
    gap: number
    startPageY: number
    order: string[]
    insert: number
  } | null>(null)
  // Handoff to the drop glide once the re-sorted list renders.
  const dropRef = useRef<{ key: string; fromTop: number } | null>(null)
  const clearHold = () => {
    if (holdRef.current != null) clearTimeout(holdRef.current)
    holdRef.current = null
  }
  const EASE = 'transform 200ms cubic-bezier(0.2, 0, 0, 1)'

  // Write a new active-block order (finished blocks keep their slots — see
  // reorderMoves). Read via a ref so the drag effect sees the latest list.
  // False = nothing to save.
  const commitOrderRef = useRef<(order: string[]) => boolean>(() => false)
  commitOrderRef.current = (order) => {
    const moves = reorderMoves(
      blocks.map((b) => ({
        key: blockKey(b),
        done: blockDone(b),
        exercises: b.exercises,
      })),
      order,
    )
    if (!moves || moves.length === 0 || !id) return false
    reorder.mutate(
      { workout_id: id, moves },
      {
        onError: () =>
          alert("Couldn't save the new order — check your connection and try again."),
      },
    )
    return true
  }

  // The held block tracks the finger; the rest slide to the slots they'd take
  // with it inserted at the computed index (heights differ, so slots are summed).
  const layoutDrag = (clientY: number) => {
    const st = dragRef.current
    if (!st) return
    const delta = clientY + window.scrollY - st.startPageY
    const draggedCenter = st.centers[st.d] + delta
    const ndKeys: string[] = []
    const ndCenters: number[] = []
    for (let i = 0; i < st.keys.length; i++)
      if (i !== st.d) {
        ndKeys.push(st.keys[i])
        ndCenters.push(st.centers[i])
      }
    // Hysteresis so hovering a tall neighbour's midpoint doesn't flicker.
    const H = 16
    let ins = st.insert
    while (ins < ndCenters.length && ndCenters[ins] + H < draggedCenter) ins++
    while (ins > 0 && ndCenters[ins - 1] - H > draggedCenter) ins--
    st.insert = ins
    const order = ndKeys.slice()
    order.splice(ins, 0, st.keys[st.d])
    st.order = order
    const targetTop = new Map<string, number>()
    let y = st.tops[0]
    for (const k of order) {
      targetTop.set(k, y)
      y += st.heights[st.keys.indexOf(k)] + st.gap
    }
    st.els.forEach((el, i) => {
      el.style.transform =
        i === st.d
          ? `translateY(${delta}px) scale(1.03)`
          : `translateY(${targetTop.get(st.keys[i])! - st.tops[i]}px)`
    })
  }

  // Only the header row (name) or a superset's label arms a drag, so holding a
  // set row, an input or the remove button behaves exactly as before.
  const startPress = (key: string) => (e: ReactPointerEvent) => {
    const t = e.target as HTMLElement
    if (!t.closest('[data-drag-handle]')) return
    if (t.closest('input, textarea, select, [data-no-drag]')) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pressRef.current = { x: e.clientX, y: e.clientY }
    clearHold()
    holdRef.current = window.setTimeout(() => {
      dragKeyRef.current = key
      setDragKey(key)
      navigator.vibrate?.(30)
    }, 450)
  }
  const movePress = (e: ReactPointerEvent) => {
    if (dragKeyRef.current) return
    const p = pressRef.current
    if (p && (Math.abs(e.clientX - p.x) > 10 || Math.abs(e.clientY - p.y) > 10))
      clearHold() // moved before the hold elapsed → it's a scroll, not a drag
  }
  const endPress = () => {
    clearHold()
    if (!dragKeyRef.current) pressRef.current = null
  }

  // Measure every block the instant one is picked up, then lift it.
  useLayoutEffect(() => {
    if (dragKey == null) return
    const cont = listRef.current
    if (!cont) return
    const els = Array.from(cont.querySelectorAll<HTMLElement>('[data-block]'))
    const keys = els.map((el) => el.dataset.block!)
    const d = keys.indexOf(dragKey)
    if (d < 0) return
    const sY = window.scrollY
    const rects = els.map((el) => el.getBoundingClientRect())
    const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 16
    dragRef.current = {
      els,
      keys,
      tops: rects.map((r) => r.top + sY),
      centers: rects.map((r) => r.top + sY + r.height / 2),
      heights: rects.map((r) => r.height),
      d,
      gap,
      startPageY: (pressRef.current?.y ?? rects[d].top) + sY,
      order: keys.slice(),
      insert: d,
    }
    els.forEach((el, i) => {
      el.style.willChange = 'transform'
      el.style.transition = i === d ? 'none' : EASE
      el.style.transform = i === d ? 'translateY(0px) scale(1.03)' : 'translateY(0px)'
    })
  }, [dragKey])

  // Pointer move/up + edge auto-scroll while a block is held.
  useEffect(() => {
    if (dragKey == null) return
    let lastY = pressRef.current?.y ?? window.innerHeight / 2
    let raf = 0
    const autoScroll = () => {
      const EDGE = 70
      const MAX = 8
      const h = window.innerHeight
      let dy = 0
      if (lastY < EDGE) dy = -Math.ceil(((EDGE - lastY) / EDGE) * MAX)
      else if (lastY > h - EDGE) dy = Math.ceil(((lastY - (h - EDGE)) / EDGE) * MAX)
      if (dy !== 0) {
        window.scrollBy(0, dy)
        layoutDrag(lastY)
      }
      raf = requestAnimationFrame(autoScroll)
    }
    const onMove = (e: PointerEvent) => {
      lastY = e.clientY
      layoutDrag(e.clientY)
    }
    const onUp = () => {
      const st = dragRef.current
      if (st) {
        const moved = st.order.some((k, i) => k !== st.keys[i])
        dropRef.current = {
          key: st.keys[st.d],
          fromTop: st.els[st.d].getBoundingClientRect().top,
        }
        if (!moved || !commitOrderRef.current(st.order)) {
          // Dropped where it started (or nothing to save): glide back to rest.
          dropRef.current = null
          const els = st.els
          els.forEach((el) => {
            el.style.transition = EASE
            el.style.transform = ''
          })
          setTimeout(() => {
            els.forEach((el) => {
              el.style.transition = ''
              el.style.willChange = ''
            })
          }, 260)
        }
      }
      dragRef.current = null
      dragKeyRef.current = null
      pressRef.current = null
      setDragKey(null)
      // Swallow the click that fires after a held press (e.g. on the name).
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation()
        ev.preventDefault()
        window.removeEventListener('click', swallow, true)
      }
      window.addEventListener('click', swallow, true)
      setTimeout(() => window.removeEventListener('click', swallow, true), 350)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onUp)
    raf = requestAnimationFrame(autoScroll)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragKey])

  // Once the re-sorted list renders, drop the transforms and glide the dragged
  // block from where the finger let go into its settled slot.
  useLayoutEffect(() => {
    const drop = dropRef.current
    if (!drop) return
    dropRef.current = null
    const cont = listRef.current
    if (!cont) return
    const els = Array.from(cont.querySelectorAll<HTMLElement>('[data-block]'))
    els.forEach((el) => {
      el.style.transition = 'none'
      el.style.transform = ''
      el.style.willChange = ''
    })
    const el = els.find((e) => e.dataset.block === drop.key)
    if (!el) return
    const dy = drop.fromTop - el.getBoundingClientRect().top
    if (Math.abs(dy) < 1) return
    el.style.zIndex = '20'
    el.style.transform = `translateY(${dy}px) scale(1.03)`
    requestAnimationFrame(() => {
      el.style.transition = EASE
      el.style.transform = ''
      const done = () => {
        el.style.transition = ''
        el.style.zIndex = ''
        el.removeEventListener('transitionend', done)
      }
      el.addEventListener('transitionend', done, { once: true })
      setTimeout(done, 260)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exercises])

  // Block native scroll / pull-to-refresh only while a block is held. Lives for
  // the page's lifetime on purpose: a non-passive touchmove listener added
  // after the gesture starts is too late — Chrome claims the touch as a scroll,
  // cancels the pointer (the drag dies) and pulls to refresh.
  useEffect(() => {
    const onTouchMove = (e: TouchEvent) => {
      if (dragKeyRef.current != null) e.preventDefault()
    }
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => document.removeEventListener('touchmove', onTouchMove)
  }, [])

  const renderBlock = (b: {
    group: number | null
    exercises: WorkoutExercise[]
  }) =>
    // A superset needs ≥2 members. If deleting one leaves a lone exercise in the
    // group, render it as a standalone card so its "Superset" button returns —
    // re-adding reuses the still-set group number, reforming the superset.
    b.group != null && b.exercises.length > 1 ? (
      <SupersetBlock
        key={`sg-${b.group}`}
        group={b.group}
        exercises={b.exercises}
        setsFor={setsFor}
        workoutId={id!}
        onPR={onPR}
        routineTargets={routineTargets}
        plans={plans}
      />
    ) : (
      <ExerciseCard
        key={b.exercises[0].id}
        ex={b.exercises[0]}
        sets={setsFor(b.exercises[0].id)}
        workoutId={id!}
        onPR={onPR}
        routineTargets={routineTargets}
        plan={plans?.get(b.exercises[0].exercise_key)}
      />
    )

  return (
    <AskTrainerContext.Provider value={openAsk}>
    <div className="mx-auto min-h-svh w-full max-w-md bg-background pb-[env(safe-area-inset-bottom)]">
      <PageHeader
        title={workout?.name || 'Workout'}
        subtitle={workout ? dateLabel(workout.workout_date) : ''}
        left={
          <Button variant="ghost" size="icon" onClick={() => nav('/strength')}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
        }
        action={
          <button
            onClick={() => openAsk()}
            aria-label="Ask a trainer"
            className="flex items-center justify-center rounded-full border border-border p-1.5 text-muted-foreground"
          >
            <Brain className="h-4 w-4" />
          </button>
        }
      />
      <div className="space-y-4 p-4 pb-32">
        {workout && <FuelFeedbackPrompt startedAt={workout.created_at} />}
        {workout?.checkin && workout.checkin.flags.length > 0 && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 first-letter:uppercase dark:text-amber-200">
            {flagsLabel(workout.checkin.flags)} today
            {workout.checkin.swaps.length > 0 &&
              ` · ${workout.checkin.swaps.length} swap${workout.checkin.swaps.length === 1 ? '' : 's'}`}
            {workout.checkin.skipped.length > 0 &&
              ` · skipped ${workout.checkin.skipped.join(', ')}`}
          </div>
        )}
        {workout && warmupDrills.length > 0 && (
          <WarmupChecklist
            workoutId={workout.id}
            date={workout.workout_date}
            drills={warmupDrills}
          />
        )}
        <div ref={listRef} className="space-y-4 empty:hidden">
          {activeBlocks.map((b) => {
            const key = blockKey(b)
            const dragging = dragKey === key
            return (
              <div
                key={key}
                data-block={key}
                data-dragging={dragging || undefined}
                onPointerDown={startPress(key)}
                onPointerMove={movePress}
                onPointerUp={endPress}
                onPointerCancel={endPress}
                onContextMenu={(e) => {
                  if ((e.target as HTMLElement).closest('[data-drag-handle]'))
                    e.preventDefault()
                }}
                className={cn(
                  'group/drag relative',
                  dragging && 'z-10 rounded-xl opacity-95 shadow-xl ring-2 ring-primary',
                )}
              >
                {renderBlock(b)}
              </div>
            )
          })}
        </div>

        {completedBlocks.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            <button
              onClick={() => setShowCompleted((v) => !v)}
              className="flex w-full items-center gap-2 p-3 text-sm font-semibold active:bg-accent"
            >
              <ChevronDown
                className={cn(
                  'h-4 w-4 transition-transform',
                  showCompleted ? '' : '-rotate-90',
                )}
              />
              Completed ({completedBlocks.length})
            </button>
            {showCompleted && (
              <div className="space-y-4 border-t border-border p-3">
                {completedBlocks.map(renderBlock)}
              </div>
            )}
          </div>
        )}

        {workout && cardioItems.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-orange-500">
              <Activity className="h-3.5 w-3.5" /> Cardio
            </div>
            {cardioItems.map((it) => (
              <CardioItemCard key={it.id} item={it} date={workout.workout_date} />
            ))}
          </div>
        )}

        <Button
          variant="outline"
          className="w-full"
          onClick={() => nav(`/workout/${id}/add-exercise`)}
        >
          <Plus className="h-4 w-4" /> Add exercise
        </Button>
        {workout && !workout.source_routine_id && exercises.length > 0 && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setTplSheet('new')}
          >
            <LayoutTemplate className="h-4 w-4" /> Save as template
          </Button>
        )}
        <Button className="w-full" onClick={finish}>
          {workout?.completed ? (
            <>
              <Check className="h-4 w-4" /> Done
            </>
          ) : (
            'Mark as done'
          )}
        </Button>
      </div>
      {tplSheet && workout && (
        <SaveTemplateSheet
          routineName={tplSheet === 'update' ? (sourceRoutine?.name ?? null) : null}
          diff={tplSheet === 'update' ? templateDiff : null}
          lifts={workoutLifts}
          restSeconds={workoutRest}
          defaultName={workout.name || 'New template'}
          busy={
            updateTemplate.isPending ||
            createTemplate.isPending ||
            updateWorkout.isPending
          }
          onUpdate={updateTemplateAndFinish}
          onSaveNew={saveNewTemplate}
          onSkip={
            tplSheet === 'update'
              ? () => {
                  setTplSheet(null)
                  void completeAndLeave()
                }
              : undefined
          }
          onClose={() => setTplSheet(null)}
        />
      )}
      {askOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 mx-auto flex w-full max-w-md flex-col bg-background">
            <PageHeader
              title="Ask"
              subtitle={workout?.name || 'Mid-workout'}
              left={
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setAskOpen(false)}
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </Button>
              }
              action={id && <NewChatButton thread={workoutThread(id)} />}
            />
            {/* Saved per workout: close to log a set, reopen, it's all there. */}
            <TrainerChat
              workoutId={workout?.id}
              thread={id ? workoutThread(id) : undefined}
              initialDraft={askDraft}
              coachCard={askCard}
            />
          </div>,
          document.body,
        )}
      {showExit &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40"
            onClick={() => {
              if (!restore.isPending) blocker.reset?.()
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="leave-workout-title"
              className="mx-auto w-full max-w-md p-3"
              onClick={(ev) => ev.stopPropagation()}
            >
              <Card className="overflow-hidden">
                <div
                  id="leave-workout-title"
                  className="border-b border-border p-3 text-center text-xs text-muted-foreground"
                >
                  Leave workout?
                </div>
                <button
                  onClick={saveExit}
                  disabled={restore.isPending}
                  className="flex w-full items-center gap-3 p-4 text-left active:bg-accent disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-medium">Save &amp; exit</span>
                </button>
                <button
                  onClick={discardChanges}
                  disabled={restore.isPending}
                  className="flex w-full items-center gap-3 border-t border-border p-4 text-left text-destructive active:bg-accent disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  <span className="text-sm font-medium">
                    {restore.isPending ? 'Discarding…' : 'Discard changes'}
                  </span>
                </button>
              </Card>
              <button
                onClick={() => blocker.reset?.()}
                disabled={restore.isPending}
                className="mt-2 w-full rounded-xl bg-card p-4 text-sm font-medium active:bg-accent disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>,
          document.body,
        )}
      {currentPR &&
        createPortal(
          <PRBanner
            key={currentPR.id}
            hit={currentPR}
            onDismiss={() => setPrs((q) => q.slice(1))}
          />,
          document.body,
        )}
    </div>
    </AskTrainerContext.Provider>
  )
}

// Lets any exercise card (standalone or inside a superset block) open the
// workout's trainer chat with a question pre-filled, without threading a prop
// through SupersetBlock.
const AskTrainerContext = createContext<
  (draft?: string, card?: CoachCardRef) => void
>(() => {})

// Start/Done control + clock window, shared by a standalone exercise and a
// whole superset block. Start stamps the begin time; Done (toggle) stamps/clears
// the end. `className` defaults to a bottom margin for use inside a card body.
function TimingRow({
  startedAt,
  endedAt,
  onStart,
  onToggleDone,
  className = 'mb-2',
}: {
  startedAt: string | null
  endedAt: string | null
  onStart: () => void
  onToggleDone: () => void
  className?: string
}) {
  const done = endedAt != null
  return (
    <div
      className={cn(
        'flex items-center gap-2 px-1 text-xs text-muted-foreground',
        className,
      )}
    >
      {done ? (
        <span className="tabular-nums">
          {startedAt ? `${timeLabel(startedAt)}–` : ''}
          {timeLabel(endedAt!)}
        </span>
      ) : startedAt ? (
        <span className="tabular-nums">{timeLabel(startedAt)} –</span>
      ) : (
        <button
          onClick={onStart}
          className="flex items-center gap-1 font-medium text-primary active:opacity-70"
        >
          <Play className="h-3 w-3" /> Start
        </button>
      )}
      <button
        onClick={onToggleDone}
        className={cn(
          'ml-auto flex items-center gap-1 rounded-md px-2 py-1 font-medium',
          done
            ? 'bg-primary text-primary-foreground'
            : 'bg-primary/10 text-primary active:bg-primary/20',
        )}
      >
        <Check className="h-3.5 w-3.5" /> Done
      </button>
    </div>
  )
}

// One programmed cardio item from the source template. Pending: prescription
// chips + a Log button that opens the cardio form prefilled with the targets
// (GPS activities offer the recorder instead). Done: the matching entry logged
// on this workout's date (matched by activity name), with a zone-target check.
function CardioItemCard({
  item,
  date,
}: {
  item: RoutineExercise
  date: string
}) {
  const nav = useNavigate()
  const { data: entries } = useExerciseEntries(date)
  const { data: customActs } = useCustomActivities()
  const actKey = cardioActivityKey(item.exercise_key)
  const act = findCardioActivity(actKey, customActs ?? [])
  const recorder = isRecorderActivity(actKey)
  const chips = cardioTargetChips({
    target_duration_min: item.target_duration_min ?? null,
    target_distance_mi: item.target_distance_mi ?? null,
    target_zone: item.target_zone ?? null,
    intervals: item.intervals ?? null,
  })
  const entry = (entries ?? []).find((en) =>
    entryMatchesCardio(item.exercise_name, en.name),
  )

  const logIt = () => {
    const p = new URLSearchParams()
    p.set('name', item.exercise_name)
    p.set('met', String(act?.met ?? 5))
    if (act?.distanceBased) p.set('distanceBased', '1')
    if (item.target_duration_min)
      p.set('dur', String(item.target_duration_min))
    if (item.target_distance_mi)
      p.set('dist', String(item.target_distance_mi))
    p.set('date', date)
    nav(`/exercise/add?${p.toString()}`)
  }

  if (entry) {
    const zoneTarget = item.target_zone ?? null
    const zoneHit =
      zoneTarget != null && entry.zone != null ? entry.zone === zoneTarget : null
    const parts = [
      entry.duration_min != null ? `${entry.duration_min} min` : null,
      entry.distance_mi != null ? `${entry.distance_mi} mi` : null,
      entry.speed_mph ? `${Number(entry.speed_mph).toFixed(1)} mph` : null,
      entry.incline_pct ? `${entry.incline_pct}% incline` : null,
      entry.load_lb != null ? `${entry.load_lb} lb` : null,
      entry.level != null ? `L${entry.level}/${entry.level_max}` : null,
      `${entry.calories} cal`,
    ].filter(Boolean)
    return (
      <Card className="p-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 shrink-0 text-orange-500" />
          <span className="min-w-0 flex-1 truncate font-medium">
            {item.exercise_name}
          </span>
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Check className="h-3.5 w-3.5" />
          </span>
        </div>
        <p className="mt-1 pl-6 text-sm text-muted-foreground">
          {parts.join(' · ')}
        </p>
        {entry.zone != null && (
          <p className="mt-0.5 pl-6 text-xs">
            <span className="font-medium" style={{ color: zoneColor(entry.zone) }}>
              Zone {entry.zone}
            </span>{' '}
            {zoneHit === true ? (
              <span className="text-success">· target met</span>
            ) : zoneHit === false ? (
              <span className="text-muted-foreground">
                · target Zone {zoneTarget}
              </span>
            ) : null}
          </p>
        )}
      </Card>
    )
  }

  return (
    <Card className="border-orange-500/30 p-3">
      <div className="flex items-center gap-2">
        <Activity className="h-4 w-4 shrink-0 text-orange-500" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {item.exercise_name}
        </span>
      </div>
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5 pl-6">
          {chips.map((c) => (
            <span
              key={c}
              className="rounded-full bg-orange-500/10 px-2.5 py-0.5 text-xs font-medium text-orange-600 dark:text-orange-400"
            >
              {c}
            </span>
          ))}
        </div>
      )}
      <div className="mt-2.5 flex gap-2 pl-6">
        {recorder ? (
          <>
            <Button
              size="sm"
              className="flex-1"
              onClick={() => nav(`/exercise/track?activity=${actKey}`)}
            >
              <MapPin className="h-4 w-4" /> Record GPS
            </Button>
            <Button size="sm" variant="outline" onClick={logIt}>
              Log
            </Button>
          </>
        ) : (
          <Button size="sm" className="flex-1" onClick={logIt}>
            Log
            {item.target_duration_min ? ` · ${item.target_duration_min} min` : ''}
          </Button>
        )}
      </div>
    </Card>
  )
}

// A superset: one shared Start/Done for the block (stamps all its exercises
// together), then the member exercise cards with their own timing hidden.
function SupersetBlock({
  group,
  exercises,
  setsFor,
  workoutId,
  onPR,
  routineTargets,
  plans,
}: {
  group: number
  exercises: WorkoutExercise[]
  setsFor: (weId: string) => WorkoutSet[]
  workoutId: string
  onPR: (hit: Omit<PRHit, 'id'>) => void
  routineTargets?: Map<string, number>
  plans?: Map<string, SessionPlan>
}) {
  const timing = useUpdateSupersetTiming()
  // The block's window is derived from its exercises (stamped together): start
  // = earliest start; the block is done only once every exercise is ended.
  const startedAt =
    exercises
      .map((e) => e.started_at)
      .filter((x): x is string => x != null)
      .sort()[0] ?? null
  const allDone = exercises.every((e) => e.ended_at != null)
  const endedAt = allDone
    ? exercises.map((e) => e.ended_at!).sort().slice(-1)[0]
    : null
  const stamp = (patch: {
    started_at?: string | null
    ended_at?: string | null
  }) => timing.mutate({ workoutId, group, patch })
  // The first set logged (weight + reps) in any member auto-starts the whole
  // block at once.
  const maybeAutoStart = () => {
    if (startedAt == null && endedAt == null)
      stamp({ started_at: new Date().toISOString() })
  }

  return (
    <div className="space-y-2 rounded-xl border-2 border-primary/30 p-2">
      <div
        data-drag-handle
        className="flex select-none items-center gap-1 px-1 text-xs font-semibold uppercase tracking-wide text-primary [-webkit-touch-callout:none]"
      >
        <GripVertical className="h-4 w-4 text-primary/40" />
        Superset
      </div>
      <TimingRow
        className=""
        startedAt={startedAt}
        endedAt={endedAt}
        onStart={() => stamp({ started_at: new Date().toISOString() })}
        onToggleDone={() =>
          stamp({ ended_at: allDone ? null : new Date().toISOString() })
        }
      />
      {exercises.map((ex, i) => (
        <ExerciseCard
          key={ex.id}
          ex={ex}
          sets={setsFor(ex.id)}
          workoutId={workoutId}
          label={`${i + 1}`}
          showTiming={false}
          onAutoStart={maybeAutoStart}
          onPR={onPR}
          routineTargets={routineTargets}
          plan={plans?.get(ex.exercise_key)}
        />
      ))}
    </div>
  )
}

function ExerciseCard({
  ex,
  sets,
  workoutId,
  label,
  showTiming = true,
  onAutoStart,
  onPR,
  routineTargets,
  plan,
}: {
  ex: WorkoutExercise
  sets: WorkoutSet[]
  workoutId: string
  label?: string
  // Standalone exercises carry their own Start/Done; superset members hide it
  // because the block shows a single shared control instead.
  showTiming?: boolean
  // Superset members defer auto-start to the block's shared timer; standalone
  // cards fall back to stamping their own started_at (set below).
  onAutoStart?: () => void
  onPR: (hit: Omit<PRHit, 'id'>) => void
  // Template rep targets by exercise_key — the coach's fallback when the lift
  // has no strength goal.
  routineTargets?: Map<string, number>
  // Today's prescription + last session's warning for this lift.
  plan?: SessionPlan
}) {
  const nav = useNavigate()
  const addSet = useAddSet()
  const updateSet = useUpdateSet()
  const updateEx = useUpdateExercise()
  const delEx = useDeleteExercise()
  const lastNote = useLastExerciseNote(ex.exercise_key, workoutId)
  const [notes, setNotes] = useState(ex.notes ?? '')
  const [warmupOpen, setWarmupOpen] = useState(false)

  // Warm-up ramp to set 1's weight. Built-in bodyweight/timed lifts don't get
  // one; custom exercises (no meta) are treated as weighted, non-barbell.
  const meta = EXERCISES.find((e) => e.key === ex.exercise_key)
  // Stretches and planks log a hold in seconds instead of reps × weight. Custom
  // exercises carry their own type, so look those up too.
  const { data: customExercises } = useCustomExercises()
  const customKind = ex.exercise_key.startsWith('custom:')
    ? customExercises?.find((c) => `custom:${c.id}` === ex.exercise_key)?.type
    : undefined
  const hold = isHoldKind(meta?.kind ?? customKind)
  const warmupEligible = !hold && (meta == null || meta.kind === 'weighted')
  const workingLb = sets[0]?.weight_lb ?? null
  const ramp =
    workingLb != null ? warmupRamp(workingLb, meta?.equipment === 'Barbell') : []

  const best = sets.reduce(
    (m, s) => Math.max(m, estimated1RM(s.weight_lb ?? 0, s.reps ?? 0)),
    0,
  )

  // ---- PR detection (vs PRIOR workouts; bests is null when there's nothing to
  // beat). Per SET, and can fire more than once a session: each set that pushes
  // past the running high-water mark celebrates — not just the first. ----
  const { data: bests } = useExerciseBests(ex.exercise_key, workoutId)
  const weightMark = useRef<number | null>(null)
  const volMark = useRef<number | null>(null)
  useEffect(() => {
    if (!bests) return
    // This session's heaviest single set + its biggest single-set volume.
    let sessionWeight = 0
    let sessionVol = 0
    let volW = 0
    let volR = 0
    for (const s of sets) {
      const w = s.weight_lb ?? 0
      const r = s.reps ?? 0
      if (w > sessionWeight) sessionWeight = w
      if (w > 0 && r > 0 && w * r > sessionVol) {
        sessionVol = w * r
        volW = w
        volR = r
      }
    }
    // Seed the marks once (include what's already logged) so opening/reopening
    // an exercise doesn't re-celebrate sets that already exist.
    if (weightMark.current === null) {
      weightMark.current = Math.max(bests.maxWeight, sessionWeight)
      volMark.current = Math.max(bests.maxSetVolume, sessionVol)
      return
    }
    // Heaviest-weight PR — needs a real prior weight so a first-ever weighted
    // set doesn't read as "beat 0".
    if (bests.maxWeight > 0 && sessionWeight > weightMark.current) {
      const prev = weightMark.current
      weightMark.current = sessionWeight
      onPR({ metric: 'weight', name: ex.exercise_name, value: sessionWeight, prev })
    }
    // Biggest single-set volume PR (one set's reps × weight), once it's logged.
    if (bests.maxSetVolume > 0 && sessionVol > (volMark.current ?? 0)) {
      const prev = volMark.current ?? 0
      volMark.current = sessionVol
      onPR({
        metric: 'volume',
        name: ex.exercise_name,
        value: sessionVol,
        prev,
        detail: `${volW} × ${volR}`,
      })
    }
  }, [sets, bests, ex.exercise_name, onPR])

  // Session-volume PR: fires once when the exercise is marked done (ended_at
  // null → set), if this session's total tonnage beats the best-ever session.
  // Seeded on first load so reopening a done exercise doesn't re-fire.
  const prevEnded = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!bests) return
    if (prevEnded.current === undefined) {
      prevEnded.current = ex.ended_at
      return
    }
    if (prevEnded.current == null && ex.ended_at != null) {
      const total = sets.reduce(
        (sum, s) => sum + (s.reps ?? 0) * (s.weight_lb ?? 0),
        0,
      )
      if (bests.maxSessionVolume > 0 && total > bests.maxSessionVolume)
        onPR({
          metric: 'session',
          name: ex.exercise_name,
          value: total,
          prev: bests.maxSessionVolume,
        })
    }
    prevEnded.current = ex.ended_at
  }, [ex.ended_at, sets, bests, ex.exercise_name, onPR])

  const addSetRow = () => {
    addSet.mutate({
      workout_id: workoutId,
      workout_exercise_id: ex.id,
      exercise_key: ex.exercise_key,
      exercise_name: ex.exercise_name,
      set_number: sets.length + 1,
      reps: null,
      weight_lb: null,
    })
  }

  // Open injuries that name this lift as aggravating. Reads the cached profile,
  // so this costs no round trip.
  const { state: rehabState } = useRehab()
  const rehabWarn = useMemo(
    () => injuriesWarningFor(rehabState, ex.exercise_key),
    [rehabState, ex.exercise_key],
  )

  // Swapped in by the pre-workout check-in. Undo is only offered while the
  // exercise is untouched — once sets are logged they belong to this lift.
  const { data: wd } = useWorkout(workoutId)
  const checkin = wd?.workout?.checkin
  const swap = checkin?.swaps.find((s) => s.toKey === ex.exercise_key)
  const undoSwap = useUndoSwap()
  const anyLogged = sets.some((s) => s.weight_lb != null || s.reps != null)

  // Whole-exercise timing: Start stamps the beginning of the first set, Done
  // stamps the end (and rolls the exercise into "Completed"). Tapping the
  // filled Done again clears ended_at and reopens the exercise.
  const done = ex.ended_at != null
  const stamp = (patch: Partial<WorkoutExercise>) =>
    updateEx.mutate({ id: ex.id, workoutId, ...patch })
  // The first set logged with both weight and reps auto-starts the timer (no
  // need to tap Start) — a weight alone doesn't, so typing it in ahead of the
  // set no longer stamps the start early. A
  // superset member hands this to the block; a standalone stamps its own start.
  // Guarded so it only fires once, and never on an already-done exercise.
  const autoStart =
    onAutoStart ??
    (() => {
      if (ex.started_at == null && ex.ended_at == null)
        stamp({ started_at: new Date().toISOString() })
    })

  // Which rows have been filled in during this visit — the feedback strip and
  // the coach only follow a row you've typed in (or rated). Reopening the
  // workout clears this, so they stay quiet until the next set is logged
  // rather than re-asking about old ones. (Goal'd lifts used to arrive with
  // the suggestion saved into the rows; they now arrive blank with hints.)
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const markLogged = useCallback((id: string) => {
    setTouched((t) => (t.has(id) ? t : new Set(t).add(id)))
  }, [])

  // Post-set feedback asks on the most recently completed set; earlier rows keep
  // their chips only once an answer is saved.
  let lastDoneIdx = -1
  if (!hold)
    sets.forEach((s, i) => {
      if (s.weight_lb != null && s.reps != null && touched.has(s.id))
        lastDoneIdx = i
    })

  // The next-set coach reads that set (RPE + feel/pain) and says what to do on
  // the next one. Hidden on hold exercises and once the exercise is done.
  const { data: goalMap } = useStrengthGoalMap()
  const scale = useEffortScale()
  const openAsk = useContext(AskTrainerContext)
  const lastDone = lastDoneIdx >= 0 ? sets[lastDoneIdx] : null
  const goal = goalMap?.get(ex.exercise_key) ?? null
  const templateReps = routineTargets?.get(ex.exercise_key)
  const coachCtx = {
    goal,
    fallbackReps: templateReps ?? sets[0]?.reps ?? null,
    setsDone: lastDoneIdx + 1,
    scale,
  }
  const coach = lastDone && !done ? suggestNextSet(lastDone, coachCtx) : null
  // "Ask why" only where the advice changes course — a back-off, a stop, or a
  // form hold. Routine holds and load increases stay quiet.
  const askWhy =
    coach &&
    lastDone &&
    (coach.action === 'backoff' || coach.action === 'stop' || coach.caution)
      ? () =>
          openAsk(
            askWhyDraft(ex.exercise_name, lastDone, coach, scale),
            {
              note: askWhyNote(ex.exercise_name, lastDone, coach, scale, {
                reps: nextSetTarget(lastDone.reps ?? 0, coachCtx),
                goal,
                fromTemplate: templateReps != null,
              }),
              label: `Coach card: ${ex.exercise_name} → ${coach.headline}`,
            },
          )
      : undefined

  // Load the suggestion into the next row: the first empty one after the set it
  // read, or a fresh row when every row is filled.
  const applyCoach = () => {
    if (!coach) return
    const patch = { weight_lb: coach.weightLb, reps: coach.reps }
    const blank = sets.findIndex(
      (s, i) => i > lastDoneIdx && s.weight_lb == null && s.reps == null,
    )
    if (blank >= 0)
      updateSet.mutate({ id: sets[blank].id, workout_id: workoutId, ...patch })
    else
      addSet.mutate({
        workout_id: workoutId,
        workout_exercise_id: ex.id,
        exercise_key: ex.exercise_key,
        exercise_name: ex.exercise_name,
        set_number: sets.length + 1,
        ...patch,
      })
  }

  return (
    <Card className="overflow-hidden">
      <div
        data-drag-handle
        className="flex select-none items-center gap-2 border-b border-border p-3 [-webkit-touch-callout:none]"
      >
        <GripVertical className="hidden h-4 w-4 shrink-0 text-primary group-data-[dragging]/drag:block" />
        {label && (
          <span className="flex h-5 w-5 items-center justify-center rounded bg-primary/15 text-xs font-bold text-primary">
            {label}
          </span>
        )}
        <button
          className="flex-1 text-left font-semibold"
          onClick={() => nav(`/lift/exercise/${ex.exercise_key}`)}
        >
          {ex.exercise_name}
        </button>
        {best > 0 && (
          <span className="text-xs text-muted-foreground">
            e1RM {Math.round(best)}
          </span>
        )}
        <button
          data-no-drag
          onClick={() => {
            if (confirm(`Remove ${ex.exercise_name}?`))
              delEx.mutate({ id: ex.id, workoutId })
          }}
          className="text-muted-foreground active:text-destructive"
          aria-label="Remove exercise"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="p-2">
        {showTiming && (
          <TimingRow
            startedAt={ex.started_at}
            endedAt={ex.ended_at}
            onStart={() => stamp({ started_at: new Date().toISOString() })}
            onToggleDone={() =>
              stamp({ ended_at: done ? null : new Date().toISOString() })
            }
          />
        )}
        {!done && rehabWarn.length > 0 && (
          <div className="mb-1.5 flex items-start gap-1.5 rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>
              {rehabWarn
                .map(
                  (i) =>
                    `${injuryLabel(i)} is in rehab (day ${injuryDay(i, todayISO())})`,
                )
                .join('; ')}
              {' — you flagged this lift as aggravating.'}
            </span>
          </div>
        )}
        {swap && checkin && (
          <div className="mb-1.5 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
            <span>Swapped from {swap.fromName}</span>
            {!anyLogged && (
              <button
                className="ml-auto font-medium text-primary"
                disabled={undoSwap.isPending}
                onClick={() =>
                  undoSwap.mutate({ workoutId, exerciseId: ex.id, swap, checkin })
                }
              >
                Undo
              </button>
            )}
          </div>
        )}
        {!done && plan?.warning && (
          <div
            className={cn(
              'mb-1.5 flex items-start gap-1.5 rounded-md px-2 py-1.5 text-xs',
              plan.painSite
                ? 'bg-destructive/10 text-destructive'
                : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
            )}
          >
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>{plan.warning}</span>
          </div>
        )}
        {!done && plan?.sug && planLabel(plan.sug) && (
          <div className="mb-1.5 flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-primary">
            <Target className="h-3.5 w-3.5 shrink-0" />
            <span className="font-medium">Today: {planLabel(plan.sug)}</span>
            <span className="opacity-70">
              · {PROGRESSION_LABEL[plan.sug.method]}
            </span>
          </div>
        )}
        {warmupEligible && (
          <div className="mb-1.5 rounded-md bg-primary/10 px-2 py-1.5">
            <button
              onClick={() => setWarmupOpen((o) => !o)}
              className="flex w-full items-center gap-1.5 text-xs font-medium text-primary"
            >
              <Flame className="h-3.5 w-3.5" />
              <span className="flex-1 text-left">Ramp-up sets</span>
              {warmupOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {warmupOpen &&
              (workingLb == null ? (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Enter a weight for set 1 to get a ramp.
                </p>
              ) : ramp.length === 0 ? (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Light working weight — no ramp-up needed.
                </p>
              ) : (
                <>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {ramp.map((s) => (
                      <span
                        key={s.weightLb}
                        className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs text-primary"
                      >
                        {s.isBar ? 'Bar' : s.weightLb} × {s.reps}
                      </span>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    From set 1 · {workingLb} lb · not logged as sets
                  </p>
                </>
              ))}
          </div>
        )}
        <div
          className={cn(
            'grid gap-2 px-1 pb-1 text-xs text-muted-foreground',
            hold
              ? 'grid-cols-[2rem_1fr_3.5rem_1.5rem]'
              : 'grid-cols-[2rem_1fr_1fr_3.5rem_1.5rem]',
          )}
        >
          <span className="text-center">Set</span>
          {hold ? (
            <span>Hold (sec)</span>
          ) : (
            <>
              <span>lb</span>
              <span>Reps</span>
            </>
          )}
          <span className="text-center">{effortName(scale)}</span>
          <span />
        </div>
        {sets.map((s, i) => (
          <SetRow
            key={s.id}
            set={s}
            index={i + 1}
            workoutId={workoutId}
            hold={hold}
            onSetEntered={autoStart}
            onLogged={markLogged}
            feedback={i === lastDoneIdx}
            hint={done ? undefined : plan?.sug?.sets[i]}
            scale={scale}
          />
        ))}
        <button
          onClick={addSetRow}
          className="mt-1 w-full rounded-md py-2 text-sm font-medium text-primary active:bg-accent"
        >
          + Add set
        </button>
        {coach && (
          <CoachCard
            s={coach}
            onUse={applyCoach}
            onEnd={() => stamp({ ended_at: new Date().toISOString() })}
            onAsk={askWhy}
          />
        )}
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            if (notes !== (ex.notes ?? ''))
              updateEx.mutate({ id: ex.id, workoutId, notes: notes || null })
          }}
          placeholder={
            lastNote.data ? `Last time: ${lastNote.data}` : 'Notes for this session…'
          }
          rows={2}
          className="mt-2 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {label == null && (
          <button
            onClick={() =>
              nav(`/workout/${workoutId}/add-exercise?supersetWith=${ex.id}`)
            }
            className="mt-1 flex w-full items-center justify-center gap-1 rounded-md py-1.5 text-xs font-medium text-muted-foreground active:bg-accent"
          >
            <Link2 className="h-3.5 w-3.5" /> Superset
          </button>
        )}
      </div>
    </Card>
  )
}

// Today's prescription, condensed for the exercise header. 5/3/1's own headline
// is just "Week N of 4", so append its top (AMRAP) set to make it actionable.
function planLabel(sug: Suggestion): string {
  if (sug.action === 'start' || !sug.sets.length) return ''
  if (sug.method === '531') {
    const top = sug.sets[sug.sets.length - 1]
    return `${sug.headline} · ${top.weightLb} × ${top.reps}${top.amrap ? '+' : ''}`
  }
  return sug.headline
}

// The next-set coach: what to do on the next set, why, and one tap to load it
// into the row. A plain "you're in the pocket" hold stays neutral on purpose —
// only adding load, a corrective hold, a back-off or a stop earns a colour, so
// an ordinary set doesn't read as an event.
function CoachCard({
  s,
  onUse,
  onEnd,
  onAsk,
}: {
  s: NextSetSuggestion
  onUse: () => void
  onEnd: () => void
  // Opens the trainer with this suggestion's "why" typed in; absent = no link.
  onAsk?: () => void
}) {
  const alarm = s.action === 'stop'
  const warn = s.action === 'backoff' || s.caution
  const tone = alarm
    ? 'bg-destructive/10 text-destructive'
    : warn
      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
      : s.action === 'increase'
        ? 'bg-primary/10 text-primary'
        : 'bg-secondary text-foreground'
  const Icon = alarm
    ? AlertTriangle
    : s.action === 'increase'
      ? TrendingUp
      : s.action === 'backoff'
        ? TrendingDown
        : Minus
  const target = s.weightLb == null ? s.headline : `${s.weightLb} lb × ${s.reps}`
  return (
    <div className={cn('mt-1.5 rounded-md p-2.5', tone)}>
      <div className="flex items-center gap-1.5">
        <Icon className="h-4 w-4 shrink-0" />
        <span className="text-sm font-semibold">
          {alarm ? 'Stop for today' : `Next: ${s.headline}`}
        </span>
        {s.amrap && (
          <span className="rounded-full bg-background/60 px-1.5 py-0.5 text-[10px] font-medium">
            AMRAP
          </span>
        )}
      </div>
      <p className="mt-1 text-xs opacity-90">{s.rationale}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {alarm && (
          <button
            onClick={onEnd}
            className="rounded-md bg-destructive px-2.5 py-1 text-xs font-medium text-destructive-foreground active:opacity-80"
          >
            End exercise
          </button>
        )}
        <button
          onClick={onUse}
          className="rounded-md bg-background/70 px-2.5 py-1 text-xs font-medium active:opacity-80"
        >
          {alarm ? `Keep going light · ${target}` : `Use ${target}`}
        </button>
        {onAsk && (
          <button
            onClick={onAsk}
            className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium active:opacity-80"
          >
            <Brain className="h-3.5 w-3.5" />
            Ask why
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[10px] opacity-70">{s.source}</p>
    </div>
  )
}

// The question "Ask why" types into the trainer: the set just logged (in your
// effort scale) and the advice it led to. The trainer already sees today's
// sets — this says which one you mean.
function askWhyDraft(
  name: string,
  last: WorkoutSet,
  s: NextSetSuggestion,
  scale: EffortScale,
): string {
  const set = loggedSetText(last, scale)
  return s.action === 'stop'
    ? `Why should I stop ${name} for today after ${set}?`
    : `Why is my next ${name} set ${s.headline} after ${set}?`
}

// "195 × 13 at RPE 10 with form off" — a logged set, in your effort scale.
function loggedSetText(last: WorkoutSet, scale: EffortScale): string {
  let set = last.weight_lb ? `${last.weight_lb} × ${last.reps}` : `${last.reps} reps`
  if (last.effort != null) set += ` at ${effortText(last.effort, scale)}`
  const flags = [
    last.feel === 'off' ? 'form off' : '',
    last.pain ? `${last.pain} pain` : '',
  ].filter(Boolean)
  if (flags.length) set += ` with ${flags.join(' and ')}`
  return set
}

// What the trainer is told about the card behind an "Ask why": the advice, the
// reason the card showed, where its rep target came from, and the rules that
// produced it. Without this it saw only the question and guessed — it once
// called a back-off "a template error" and contradicted it.
function askWhyNote(
  name: string,
  last: WorkoutSet,
  s: NextSetSuggestion,
  scale: EffortScale,
  target: { reps: number; goal: StrengthGoal | null; fromTemplate: boolean },
): string {
  const { goal } = target
  const from = goal
    ? `their ${name} strength goal (${goal.rep_low}–${goal.rep_high} reps, ${
        goal.method === 'double' ? 'top' : 'bottom'
      } of the range)`
    : target.fromTemplate
      ? "today's template target"
      : 'their first set today (no goal or template target)'
  return [
    `COACH CARD they tapped "Ask why" on — the app's own next-set coach, applied as written:`,
    `- ${name}: they just logged ${loggedSetText(last, scale)}. The card says next: ${s.headline}.`,
    `- The reason it showed: "${s.rationale}"`,
    `- Rep target it measured the set against: ${target.reps}, from ${from}.`,
    `- Its rules: ${NEXT_SET_RULES}`,
  ].join('\n')
}

// Pain-site options for the post-set feedback strip (stored lowercase on
// workout_sets.pain; null = no pain).
function SetRow({
  set,
  index,
  workoutId,
  hold,
  onSetEntered,
  onLogged,
  feedback,
  hint,
  scale,
}: {
  set: WorkoutSet
  index: number
  // Goal-suggested weight/reps for this set, shown as grey placeholders in
  // blank boxes. Rating a blank row fills them in (accepting the suggestion).
  hint?: { weightLb: number | null; reps: number | null }
  workoutId: string
  // Hold exercises (stretches, planks) log seconds in place of lb × reps.
  hold: boolean
  // Auto-start the parent exercise's timer once a set has both weight and reps
  // (or, for a hold, its seconds).
  onSetEntered: () => void
  // This row was filled in by hand (vs. arriving prefilled) — tells the parent
  // which set the feedback strip and the coach should follow.
  onLogged: (id: string) => void
  // Show the "how was it?" strip (the exercise's most recently completed set).
  feedback: boolean
  // RPE or RIR for the effort picker; the stored value is RPE either way.
  scale: EffortScale
}) {
  const [weight, setWeight] = useState(
    set.weight_lb != null ? String(set.weight_lb) : '',
  )
  const [reps, setReps] = useState(set.reps != null ? String(set.reps) : '')
  const [secs, setSecs] = useState(
    set.duration_sec != null ? String(set.duration_sec) : '',
  )
  const update = useUpdateSet()
  const del = useDeleteSet()
  const save = (patch: Partial<WorkoutSet>) =>
    update.mutate({ id: set.id, workout_id: workoutId, ...patch })
  // A box's typed value as a number, or null when blank / not a number.
  const num = (v: string) => {
    const n = v ? parseFloat(v) : NaN
    return Number.isNaN(n) ? null : n
  }
  // The exercise's timer starts only once a set has BOTH a weight and reps —
  // entering the weight alone (e.g. before lifting) doesn't count.
  const startIfComplete = (w: number | null, r: number | null) => {
    if (w != null && r != null) onSetEntered()
  }
  // Pain chip tapped but no site picked yet — the site row is open.
  // null = closed, 'sites' = choosing a site, a site string = that paired
  // joint is chosen and we're asking which side.
  const [painPick, setPainPick] = useState<null | string>(null)

  // Weight/reps can now be written from outside the row (the coach's "Use"
  // fills the next set), so mirror prop changes into the inputs — but never
  // over a field currently being typed in, which would clobber the entry.
  const wFocus = useRef(false)
  const rFocus = useRef(false)
  useEffect(() => {
    if (!wFocus.current)
      setWeight(set.weight_lb != null ? String(set.weight_lb) : '')
  }, [set.weight_lb])
  useEffect(() => {
    if (!rFocus.current) setReps(set.reps != null ? String(set.reps) : '')
  }, [set.reps])

  return (
    <div className="py-1">
      <div
        className={cn(
          'grid items-center gap-2',
          hold
            ? 'grid-cols-[2rem_1fr_3.5rem_1.5rem]'
            : 'grid-cols-[2rem_1fr_1fr_3.5rem_1.5rem]',
        )}
      >
        <span className="text-center text-sm text-muted-foreground">{index}</span>
        {hold ? (
          <Input
            className="h-9"
            type="number"
            inputMode="numeric"
            aria-label={`Set ${index} seconds`}
            value={secs}
            onChange={(e) => setSecs(e.target.value)}
            onBlur={() => {
              const d = secs ? parseFloat(secs) : null
              save({ duration_sec: d })
              if (d != null && !Number.isNaN(d)) onSetEntered()
            }}
          />
        ) : (
          <>
            <Input
              className="h-9"
              type="number"
              inputMode="decimal"
              aria-label={`Set ${index} weight`}
              value={weight}
              placeholder={hint?.weightLb != null ? String(hint.weightLb) : undefined}
              onChange={(e) => setWeight(e.target.value)}
              onFocus={() => {
                wFocus.current = true
              }}
              onBlur={() => {
                wFocus.current = false
                const w = weight ? parseFloat(weight) : null
                save({ weight_lb: w })
                if (w != null && !Number.isNaN(w)) {
                  startIfComplete(w, num(reps))
                  onLogged(set.id)
                }
              }}
            />
            <Input
              className="h-9"
              type="number"
              inputMode="numeric"
              aria-label={`Set ${index} reps`}
              value={reps}
              placeholder={hint?.reps != null ? String(hint.reps) : undefined}
              onChange={(e) => setReps(e.target.value)}
              onFocus={() => {
                rFocus.current = true
              }}
              onBlur={() => {
                rFocus.current = false
                const r = reps ? parseFloat(reps) : null
                save({ reps: r })
                if (r != null && !Number.isNaN(r)) {
                  startIfComplete(num(weight), r)
                  onLogged(set.id)
                }
              }}
            />
          </>
        )}
        <Select
          className="h-9 px-1"
          aria-label={effortName(scale)}
          value={
            set.effort != null ? String(effortOptionValue(set.effort, scale)) : ''
          }
          onChange={(e) => {
            const effort = e.target.value ? parseInt(e.target.value) : null
            // Rating a blank row that has a goal hint accepts the hint — the
            // one-tap way to log a set done exactly as suggested. Boxes you've
            // typed into (even unsaved) are left alone.
            const fill: { weight_lb?: number; reps?: number } =
              effort != null && hint && !hold
                ? {
                    ...(!weight && hint.weightLb != null
                      ? { weight_lb: hint.weightLb }
                      : {}),
                    ...(!reps && hint.reps != null ? { reps: hint.reps } : {}),
                  }
                : {}
            save({ effort, ...fill })
            // Rating a set means it's done: start the timer if the row now
            // has both a weight and reps (typed or accepted from the hint).
            if (effort != null && !hold)
              startIfComplete(
                fill.weight_lb ?? num(weight),
                fill.reps ?? num(reps),
              )
            if (effort != null) onLogged(set.id)
          }}
        >
          <option value="">–</option>
          {effortOptions(scale).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <button
          onClick={() => del.mutate({ id: set.id, workout_id: workoutId })}
          className="text-muted-foreground active:text-destructive"
          aria-label="Delete set"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {!hold &&
        (feedback || set.feel != null || set.pain != null) && (
        <div className="mt-1 pl-10 pr-7">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-0.5 text-[11px] text-muted-foreground">
              Felt
            </span>
            <button
              onClick={() => save({ feel: set.feel === 'good' ? null : 'good' })}
              className={cn(
                'rounded-full px-2.5 py-0.5 text-xs',
                set.feel === 'good'
                  ? 'bg-primary/15 font-medium text-primary'
                  : 'bg-secondary text-muted-foreground',
              )}
            >
              Good
            </button>
            <button
              onClick={() => save({ feel: set.feel === 'off' ? null : 'off' })}
              className={cn(
                'rounded-full px-2.5 py-0.5 text-xs',
                set.feel === 'off'
                  ? 'bg-amber-500/15 font-medium text-amber-600 dark:text-amber-400'
                  : 'bg-secondary text-muted-foreground',
              )}
            >
              Off
            </button>
            <button
              onClick={() => {
                if (set.pain != null) {
                  save({ pain: null })
                  setPainPick(null)
                } else setPainPick((p) => (p ? null : 'sites'))
              }}
              className={cn(
                'rounded-full px-2.5 py-0.5 text-xs',
                set.pain != null
                  ? 'bg-destructive/15 font-medium text-destructive'
                  : 'bg-secondary text-muted-foreground',
              )}
            >
              {set.pain != null ? `Pain · ${painLabel(set.pain)}` : 'Pain'}
            </button>
          </div>
          {painPick === 'sites' && set.pain == null && (
            <div className="mt-1 flex flex-wrap gap-1">
              {PAIN_SITES.map((site) => (
                <button
                  key={site}
                  onClick={() => {
                    // Paired joints ask which side first — a side-less shoulder
                    // flag can't be told apart from the other shoulder later.
                    if (isPaired(site)) setPainPick(site)
                    else {
                      save({ pain: site })
                      setPainPick(null)
                    }
                  }}
                  className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs text-destructive"
                >
                  {painLabel(site)}
                </button>
              ))}
            </div>
          )}
          {painPick != null && painPick !== 'sites' && set.pain == null && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span className="mr-0.5 text-[11px] text-muted-foreground">
                {painLabel(painPick)}
              </span>
              {(['left', 'right', 'both'] as const).map((side) => (
                <button
                  key={side}
                  onClick={() => {
                    save({ pain: formatPain(painPick, side) })
                    setPainPick(null)
                  }}
                  className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs capitalize text-destructive"
                >
                  {side}
                </button>
              ))}
              <button
                onClick={() => setPainPick('sites')}
                className="px-1 text-[11px] text-muted-foreground"
              >
                Back
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const CONFETTI = ['#22c55e', '#eab308', '#38bdf8', '#f472b6', '#fb923c', '#a78bfa']

// Celebration banner: slides down from the top with a one-shot CSS confetti
// burst, auto-dismisses (parent timer) or on tap. Pure CSS — no dependency.
function PRBanner({ hit, onDismiss }: { hit: PRHit; onDismiss: () => void }) {
  // Randomized confetti, fixed for this banner instance (keyed on hit.id).
  const pieces = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => ({
        left: Math.round((i / 18) * 100 + Math.random() * 5),
        bg: CONFETTI[i % CONFETTI.length],
        delay: Math.round(Math.random() * 250),
        dur: 900 + Math.round(Math.random() * 700),
      })),
    [hit.id],
  )
  const lb = (n: number) => Math.round(n).toLocaleString()
  const title =
    hit.metric === 'weight'
      ? 'Heaviest set!'
      : hit.metric === 'volume'
        ? 'Best set volume!'
        : 'Best session volume!'
  const value =
    hit.metric === 'weight'
      ? `${hit.value} lb`
      : hit.metric === 'volume'
        ? `${hit.detail} = ${lb(hit.value)} lb`
        : `${lb(hit.value)} lb total`
  const prev = hit.metric === 'weight' ? `${hit.prev} lb` : `${lb(hit.prev)} lb`

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] mx-auto flex max-w-md justify-center px-4 pt-3">
      <style>{`
@keyframes pr-banner-in { from { transform: translateY(-130%); opacity: 0 } to { transform: translateY(0); opacity: 1 } }
@keyframes pr-confetti { 0% { transform: translateY(-8px) rotate(0deg); opacity: 1 } 100% { transform: translateY(72px) rotate(560deg); opacity: 0 } }
`}</style>
      <button
        onClick={onDismiss}
        style={{ animation: 'pr-banner-in 300ms ease-out' }}
        className="pointer-events-auto relative w-full overflow-hidden rounded-2xl bg-primary text-primary-foreground shadow-lg"
      >
        <div className="pointer-events-none absolute inset-0">
          {pieces.map((p, i) => (
            <span
              key={i}
              className="absolute top-0 h-2 w-1.5 rounded-sm"
              style={{
                left: `${p.left}%`,
                background: p.bg,
                animation: `pr-confetti ${p.dur}ms ease-in ${p.delay}ms both`,
              }}
            />
          ))}
        </div>
        <div className="relative flex items-center gap-3 px-4 py-3">
          <span className="text-2xl leading-none">🏆</span>
          <div className="min-w-0 flex-1 text-left">
            <div className="text-sm font-bold leading-tight">{title}</div>
            <div className="truncate text-xs opacity-90">
              {hit.name} · {value}{' '}
              <span className="opacity-75">(beat {prev})</span>
            </div>
          </div>
        </div>
      </button>
    </div>
  )
}
