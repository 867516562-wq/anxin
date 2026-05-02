function empty() {
  return {
    active: false,
    index: 0,
    chargeUserId: '',
    nickname: ''
  }
}

let s = empty()

function getSession() {
  return { ...s }
}

function isActive() {
  return Boolean(s.active)
}

function start(payload) {
  s = {
    active: true,
    index: 0,
    chargeUserId: (payload && payload.chargeUserId) || '',
    nickname: (payload && payload.nickname) || ''
  }
}

function clear() {
  s = empty()
}

function setIndex(i) {
  const n = Number(i)
  s.index = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

function bumpIndex() {
  s.index += 1
}

module.exports = {
  getSession,
  isActive,
  start,
  clear,
  setIndex,
  bumpIndex
}
