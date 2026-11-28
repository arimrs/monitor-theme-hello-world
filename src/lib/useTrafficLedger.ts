import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { saveConfig } from './config'
import {
  mergeLedgers,
  parseTrafficLedger,
  readLocalTrafficLedger,
  writeLocalTrafficLedger,
  reconcileTrafficLedger,
  applyCalibratedTrafficToLedger,
  type TrafficLedger,
} from './trafficLedger'
import type { Node, Id } from './types'
import type { TrafficPatch } from './traffic'

function needsSync(book: TrafficLedger, previous: TrafficLedger) {
  let delta = 0
  for (const [id, entry] of Object.entries(book.nodes)) {
    const old = previous.nodes[id]
    if (Boolean(old?.retired) !== Boolean(entry.retired)) return true
    delta += Math.abs(entry.totalRx - (old?.totalRx ?? 0)) + Math.abs(entry.totalTx - (old?.totalTx ?? 0))
  }
  return delta >= 50 * 1024 ** 2
}

export function useTrafficLedger(siteJson: string, nodes: Node[], loaded: boolean, admin: boolean) {
  const [ledger, setLedger] = useState<TrafficLedger>(readLocalTrafficLedger)
  const current = useRef(ledger)
  const previousJson = useRef<string>(undefined)
  const synced = useRef<TrafficLedger>({ nodes: {} })
  const forced = useRef(0)
  const replace = useCallback((book: TrafficLedger) => {
    current.current = book
    writeLocalTrafficLedger(book)
    setLedger(book)
  }, [])

  useLayoutEffect(() => {
    let book = current.current
    if (previousJson.current !== siteJson) {
      previousJson.current = siteJson
      synced.current = parseTrafficLedger(siteJson)
      book = mergeLedgers(synced.current, book)
    }
    const result = reconcileTrafficLedger(book, nodes, loaded)
    if (result.ledger !== current.current) replace(result.ledger)
  }, [siteJson, nodes, loaded, replace])

  const [saving, setSaving] = useState(false)
  const dirty = !!forced.current || needsSync(ledger, synced.current)
  useEffect(() => {
    if (!admin || !loaded || !dirty || saving) return
    // Keep the deadline stable while telemetry packets continue arriving.
    const timer = setTimeout(async () => {
      const snapshot = current.current,
        calibration = forced.current
      if (!calibration && !needsSync(snapshot, synced.current)) return
      setSaving(true)
      try {
        await saveConfig({ trafficLedgerJson: JSON.stringify(snapshot) })
        synced.current = snapshot
        if (calibration === forced.current) forced.current = 0
      } catch {
        /* Keep the local ledger and retry after the debounce interval. */
      } finally {
        setSaving(false)
      }
    }, 15000)
    return () => clearTimeout(timer)
  }, [admin, loaded, dirty, saving])

  const calibrate = (id: Id, patch: TrafficPatch) => {
    forced.current++
    replace(applyCalibratedTrafficToLedger(current.current, id, patch))
  }
  const commit = (book: TrafficLedger) => {
    synced.current = book
    replace(book)
  }
  return { ledger, calibrate, commit }
}
