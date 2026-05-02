function pad(n) {
  return n < 10 ? `0${n}` : `${n}`
}

function formatTime(input) {
  if (!input) return ''
  let d
  if (input instanceof Date) {
    d = input
  } else if (typeof input === 'object' && input._seconds != null) {
    d = new Date(input._seconds * 1000)
  } else {
    d = new Date(input)
  }
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`
}

module.exports = { formatTime }
