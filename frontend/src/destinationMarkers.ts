export const colors = [
  '#68c7f3', '#b59af6', '#efa580', '#75c5ac', '#ec99bc',
  '#f4d876', '#8da9ff', '#abe184', '#ff8c87', '#6fddd9',
]

export function destinationMarker(id: string, inputIndex: number, ranks?: ReadonlyMap<string, number>) {
  return {
    label: ranks ? String(ranks.get(id) ?? '–') : String(inputIndex + 1),
    color: colors[inputIndex],
  }
}
