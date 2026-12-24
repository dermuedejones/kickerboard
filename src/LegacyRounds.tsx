import { useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { legacyBlocks, validLegacyRange, type LegacyRange } from './legacy'
import type { Round, Tournament } from './types'
import { prettyDate, useApp } from './ui'

function describe(round: Round) {
  const game = round.matches[0]
  if (!game.score) return game.scoreRemoved ? 'Ergebnis entfernt' : game.cancelled ? 'Abgesagt' : game.skipped ? 'Übersprungen' : 'Ohne Ergebnis'
  const time = game.playedAt === undefined ? '' :
    ' · ' + new Date(game.playedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr'
  return game.score.join(' : ') + time
}

export function LegacyRounds({ t, range, onChange }: {
  t: Tournament, range: LegacyRange | null, onChange: (range: LegacyRange | null) => void
}) {
  const { session } = useApp()
  const blocks = useMemo(() => legacyBlocks(t.rounds), [t.rounds])
  const [bounds, setBounds] = useState(() => range ? range.map(index => String(index + 1)) : ['', ''])
  if (!session.admin || !blocks.length) return null

  function update(values: string[]) {
    setBounds(values)
    const selection: LegacyRange = [Number(values[0]) - 1, Number(values[1]) - 1]
    onChange(validLegacyRange(blocks, selection) ? selection : null)
  }

  return <details className="fold">
    <summary><ChevronRight size={16}/>Ältere Runden zusammenfassen{range && ' · ' + (range[0] + 1) + '–' + (range[1] + 1)}</summary>
    <p className="hint small">Frühere Versionen speicherten jedes Spiel der Warteschlange als eigene Runde. Wähle nur aufeinanderfolgende Runden, die zur selben Warteschlange am selben Tag gehörten.</p>
    <p className="hint small" style={{ maxHeight: '5em', overflowY: 'auto' }}>
      Mögliche Bereiche · {blocks.map(([start, end]) => (start + 1) + '–' + (end + 1)).join(', ')}
    </p>
    <div className="form-grid">
      {['Von Runde', 'Bis Runde'].map((label, i) => {
        const index = Number(bounds[i]) - 1
        const round = t.rounds[index]
        return <label key={label} className="field">{label}
          <input type="number" inputMode="numeric" min={1 + i} max={t.rounds.length - 1 + i}
            aria-label={label} value={bounds[i]} placeholder={String(blocks[0][i] + 1)}
            onChange={event => update(bounds.with(i, event.target.value))}/>
          {round && <small>{prettyDate(round.date)} · {describe(round)}</small>}
        </label>
      })}
    </div>
    <p className="hint small batch-hint" aria-live="polite">
      {range ? 'Beim Speichern wird Runde ' + (range[0] + 1) + ' zu einer Runde mit ' + (range[1] - range[0] + 1) +
        ' Spielen. Ergebnisse und Reihenfolge bleiben erhalten. Nachfolgende Runden werden neu nummeriert.'
        : bounds.every(Boolean) ? 'Wähle mindestens zwei Runden innerhalb eines der angezeigten Bereiche. Die Runden bleiben sonst getrennt.'
        : 'Ohne vollständige Auswahl bleiben die Runden getrennt.'}
    </p>
    {bounds.some(Boolean) && <button type="button" className="text-button" onClick={() => update(['', ''])}>Auswahl aufheben</button>}
  </details>
}
