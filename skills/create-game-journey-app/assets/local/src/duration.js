export function duration(minutes) {
  if (Number.isInteger(minutes)) return minutes + ' min'
  if (minutes < 1 / 60) return '<1 sec'
  const seconds = Math.round(minutes * 60)
  if (seconds < 60) return seconds + ' sec'
  return Math.floor(seconds / 60) + ' min' + (seconds % 60 ? ' ' + (seconds % 60) + ' sec' : '')
}

export function durationRange({ low, high }) {
  const start = duration(low)
  const end = duration(high)
  if (start === end) return start
  if (Number.isInteger(low) && Number.isInteger(high)) return low + '–' + end
  if (Math.round(high * 60) < 60 && low >= 1 / 60) return Math.round(low * 60) + '–' + end
  return start + '–' + end
}
