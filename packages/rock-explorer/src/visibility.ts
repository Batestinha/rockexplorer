import type { Context } from '@rock/contract'

// The server grant applies in every workspace. Apply the catalogue predicate
// before pagination, without turning a normal viewport into a global search.
export function browsePath(endpoint: 'items' | 'map', query: URLSearchParams, access: Context['access']) {
  const request = new URLSearchParams(query)
  request.set('hideEmptyBoulders', String(!access.development))
  // Places made only to hold an unplaced climb say nothing about where it is. A record's own page still lists what it holds.
  if (endpoint === 'items' && !request.has('related')) request.set('browse', 'true')
  return '/v1/explorer/' + endpoint + '?' + request
}

export function matchesProblemFilter(row: {kind: string; hasProblems?: boolean; view?: {counts?: {problems: number}}}) {
  return row.kind !== 'BOULDER' || (row.hasProblems ?? (row.view?.counts?.problems ?? 0) > 0)
}
