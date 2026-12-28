// An absolute window measured from authentication, never extended by reading or tapping.
export function authorization(clock = () => performance.now(), wall = () => Date.now()) {
  let verified: [number, number] | undefined
  let request = 0
  const recent = () => {
    if (!verified) return false
    const elapsed = [clock() - verified[0], wall() - verified[1]]
    return elapsed.every((ms) => ms >= 0 && ms < 300000)
  }
  return {
    recent,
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
