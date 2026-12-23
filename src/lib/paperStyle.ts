import type { CSSProperties } from 'react'
import type { ReportSettings } from './restock'

const densities = {
  microcompact: ['0','0.04rem','0.03rem','1.05rem','0.82rem'],
  subcompact: ['0.06rem','0.12rem','0.08rem','1.35rem','0.95rem'],
  compact: ['0.15rem','0.2rem','0.13rem','1.65rem','1.03rem'],
  standard: ['0.23rem','0.34rem','0.2rem','1.95rem','1.1rem'],
  roomy: ['0.4rem','0.55rem','0.28rem','2.25rem','1.18rem'],
}

export function paperStyle(settings: ReportSettings): CSSProperties {
  const [row, category, verify, height, mark] = densities[settings.rowDensity] ?? densities.compact
  return {
    '--print-font-size': `${settings.printFontSize}pt`, '--report-row-padding': row,
    '--category-row-padding': category, '--verify-category-row-padding': verify,
    '--report-row-min-height': height, '--pull-checkbox-size': mark,
  } as CSSProperties
}

// Size long IDs in points so the smaller table header shares the same column width.
export function paperLineStyle(settings: ReportSettings, rowCount: number): CSSProperties | undefined {
  const digits = String(rowCount).length
  return digits > 3 ? { '--paper-line-width': `${digits * .67 * settings.printFontSize}pt` } as CSSProperties : undefined
}
