/**
 * Computes the normalized phosphor brightness (0..1) of a single cell in a
 * center-symmetric dot-matrix waveform column.
 */
export function computeDotMatrixCellIntensity(
  level: number,
  rowIndex: number,
  rowCount: number,
  columnIndex: number,
  columnCount: number,
): number {
  "worklet";
  const clampedLevel = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
  const centerRow = (rowCount - 1) / 2;
  const distanceFromCenter = Math.abs(rowIndex - centerRow);
  const maxDistance = Math.max(1, centerRow);

  // Subtle horizontal edge taper so the dot ribbon fades cleanly into the sides.
  const normCol = columnCount > 1 ? columnIndex / (columnCount - 1) : 0.5;
  const edgeTaper = Math.sin(Math.PI * (0.08 + normCol * 0.84));
  const shapedLevel = clampedLevel * (0.35 + 0.65 * edgeTaper);

  // Center row carries a quiet idle baseline; outer rows illuminate as energy crosses their band.
  const activeReach = shapedLevel * (maxDistance + 0.45);
  const bandFill = Math.max(0, Math.min(1, activeReach - distanceFromCenter + 0.55));
  if (distanceFromCenter === 0) {
    return 0.16 + bandFill * 0.84;
  }
  return bandFill > 0.04 ? 0.08 + bandFill * 0.92 : 0.04;
}
