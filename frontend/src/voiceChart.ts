import type { VoiceReading } from './protocol.ts'
import type { Cue } from './voiceCues.ts'

export interface ChartPoint {
  /** The utterance this reading came from. */
  id: number
  reading: VoiceReading
  /** Ringed, to show it was said while the speaker was lying. */
  lying?: boolean
}

const SVG = 'http://www.w3.org/2000/svg'
const WIDTH = 300
const HEIGHT = 92
const LEFT = 34
const RIGHT = 58
const TOP = 8
const BOTTOM = 8

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K, attributes: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value))
  return node
}

/** Whole numbers when the range is wide enough that decimals are noise. */
function round(value: number, span: number): string {
  return String(span >= 10 ? Math.round(value) : Math.round(value * 10) / 10)
}

/** The usual value and the edges of the normal range, where the server has a baseline. */
function baseline(cue: Cue, reading: VoiceReading) {
  if (reading.change === null) return null
  const usual = cue.usual(reading.value, reading.change)
  return {
    usual,
    low: cue.shift(usual, -cue.noticeable),
    high: cue.shift(usual, cue.noticeable),
  }
}

/**
 * One measurement of one player over time: what they measured on each thing
 * they said, against a dashed line for their usual voice and a band for the
 * range the server treats as normal. Points outside the band are drawn larger.
 *
 * Each point has `data-index` on a hit area, so the caller can show a tooltip.
 */
export function voiceChart(
  cue: Cue, points: ChartPoint[], color: string, selectedId: number | null,
  /** More points to mark like the selected one, e.g. everything said in one turn. */
  highlighted: ReadonlySet<number> = new Set(),
): SVGSVGElement {
  const chart = svg('svg', {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    class: 'voice-chart',
    role: 'img',
  })
  chart.style.setProperty('--series', color)
  const bases = points.map(({ reading }) => baseline(cue, reading))

  const values = points.flatMap(({ reading }, index) => {
    const base = bases[index]
    return base ? [reading.value, base.low, base.high] : [reading.value]
  })
  let min = Math.min(...values)
  let max = Math.max(...values)
  const span = max - min || Math.abs(max) * 0.1 || 1
  min -= span * 0.12
  max += span * 0.12

  const plotWidth = WIDTH - LEFT - RIGHT
  const step = points.length > 1 ? plotWidth / (points.length - 1) : 0
  const x = (index: number) => LEFT + (points.length > 1 ? index * step : plotWidth / 2)
  const y = (value: number) => TOP + (1 - (value - min) / (max - min)) * (HEIGHT - TOP - BOTTOM)

  // Recessive axis: the top and bottom of the range, and a baseline rule.
  for (const value of [max, min]) {
    const label = svg('text', { x: LEFT - 6, y: y(value) + 3, class: 'axis-label', 'text-anchor': 'end' })
    label.textContent = round(value, max - min)
    chart.append(label)
  }
  chart.append(svg('line', {
    x1: LEFT, x2: WIDTH - RIGHT, y1: HEIGHT - BOTTOM, y2: HEIGHT - BOTTOM, class: 'axis-rule',
  }))

  // The band and usual line, in runs of points that have a baseline.
  let run: number[] = []
  const runs: number[][] = []
  bases.forEach((base, index) => {
    if (base) run.push(index)
    else if (run.length) { runs.push(run); run = [] }
  })
  if (run.length) runs.push(run)
  for (const indexes of runs) {
    // Each point covers the x positions it stands for; a lone one gets a short
    // stretch of its own so that it is visible.
    const columns = indexes.length > 1
      ? indexes.map((i) => ({ i, at: x(i) }))
      : [{ i: indexes[0], at: x(indexes[0]) - 8 }, { i: indexes[0], at: x(indexes[0]) + 8 }]
    const upper = columns.map(({ i, at }) => `${at},${y(bases[i]!.high)}`)
    const lower = columns.map(({ i, at }) => `${at},${y(bases[i]!.low)}`).reverse()
    chart.append(svg('polygon', { points: [...upper, ...lower].join(' '), class: 'normal-band' }))
    const usual = columns.map(({ i, at }) => `${at},${y(bases[i]!.usual)}`)
    chart.append(svg('polyline', { points: usual.join(' '), class: 'usual-line' }))
  }

  const selectedIndex = points.findIndex((point) => point.id === selectedId)
  const marked = (index: number) => index === selectedIndex || highlighted.has(points[index].id)
  points.forEach((_, index) => {
    if (!marked(index)) return
    chart.append(svg('line', {
      x1: x(index), x2: x(index), y1: TOP - 4, y2: HEIGHT - BOTTOM,
      class: index === selectedIndex ? 'selected-guide' : 'selected-guide highlighted-guide',
    }))
  })

  if (points.length > 1) {
    chart.append(svg('polyline', {
      points: points.map(({ reading }, index) => `${x(index)},${y(reading.value)}`).join(' '),
      class: 'value-line',
    }))
  }

  points.forEach(({ reading, lying }, index) => {
    if (lying) {
      chart.append(svg('circle', { cx: x(index), cy: y(reading.value), r: 8, class: 'lie-ring' }))
    }
    const unusual = reading.trend === 'higher' || reading.trend === 'lower'
    const kind = reading.change === null ? 'calibrating' : unusual ? 'unusual' : 'usual'
    chart.append(svg('circle', {
      cx: x(index),
      cy: y(reading.value),
      r: unusual || marked(index) ? 5 : 3.5,
      class: `point point-${kind}${marked(index) ? ' point-selected' : ''}`,
    }))
  })

  // Only the latest value is labeled; hovering shows the rest.
  const last = points.at(-1)
  if (last) {
    const label = svg('text', {
      x: x(points.length - 1) + 8, y: y(last.reading.value) + 4, class: 'value-label',
    })
    label.textContent = `${last.reading.value}${cue.unit}`
    chart.append(label)
  }

  // Hit areas wider than the marks, one column per point.
  points.forEach((_, index) => {
    const width = Math.max(step, 16)
    chart.append(svg('rect', {
      x: x(index) - width / 2, y: 0, width, height: HEIGHT, class: 'hit', 'data-index': index,
    }))
  })

  return chart
}
