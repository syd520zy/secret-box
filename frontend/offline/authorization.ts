// An absolute window measured from authentication, never extended by reading or tapping.
export function authorization(clock = () => performance.now(), wall = () => Date.now()) {
  let verified: [number, number] | undefined
  let request = 0
  const remaining = () => {
    if (!verified) return 0
    const elapsed = [clock() - verified[0], wall() - verified[1]]
    if (elapsed.every((ms) => ms >= 0 && ms < 300000)) return 300000 - Math.max(...elapsed)
    verified = undefined
    return 0
  }
  return {
    remaining,
    recent: () => remaining() > 0,
    verified() {
      verified = [clock(), wall()]
      request++
    },
    reset() {
      verified = undefined
      request++
    },
    begin() {
      return ++request
    },
    cancel() {
      request++
    },
    consume(id: number) {
      if (id !== request) return false
      request++
      return true
    },
  }
}
